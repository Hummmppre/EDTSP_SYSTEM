const { test } = require('node:test');
const assert = require('node:assert/strict');
const Settings = require('../models/SystemSettings');
const Credential = require('../models/IntegrationCredential');
const Google = require('../models/GoogleCalendarCredential');
const { advanceSettings } = require('../lib/settingsVersion');
const { updateSystemSettings } = require('../controllers/systemSettingsController');
const { requestVerification, clearIntegration } = require('../controllers/integrationCredentialController');
const { getConnectUrl, disconnectCalendar } = require('../controllers/googleCalendarController');
const { clearOverride } = require('../lib/integrationCredentials');
const { disconnect, exchangeCode, signState, verifyState } = require('../lib/googleConnection');
const env = { INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64') };
const { encryptFields } = require('../lib/credentialCrypto');

test('all five configuration endpoints reject missing and malformed tokens before IO', async () => {
  for (const handler of [updateSystemSettings, requestVerification, clearIntegration, getConnectUrl, disconnectCalendar]) {
    for (const version of [undefined, -1, false]) {
      const res = { status(code) { this.code = code; return this; }, json() {} };
      await handler({ params: { integration: 'brevo' }, body: { version }, query: { version } }, res);
      assert.equal(res.code, 400, handler.name);
    }
  }
});

test('settings compare and increment are the same non-upserting write', async t => {
  t.mock.method(Settings, 'findOneAndUpdate', async (filter, update, options) => {
    assert.deepEqual(filter, { _id: 'settings', __v: 4 });
    assert.deepEqual(update, { $inc: { __v: 1 }, $set: { emailEnabled: false } });
    assert.ok(!options.upsert);
    return null;
  });
  t.mock.method(Settings, 'findById', () => ({ select: () => ({ lean: () => ({ __v: 5 }) }) }));
  await assert.rejects(advanceSettings('settings', 4, { emailEnabled: false }), { code: 'VERSION_CONFLICT', currentVersion: 5 });
});

test('shared Google clear compares the durable generation before deleting, in the same session', async t => {
  const session = {}, record = { _id: 'fixed', credentialGeneration: 3 };
  t.mock.method(Settings, 'findOne', () => ({ sort: () => record }));
  t.mock.method(Settings.db, 'transaction', fn => fn(session));
  t.mock.method(Settings, 'updateOne', async (filter, update, options) => {
    assert.equal(options.session, session);
    assert.equal(filter._id, record._id);
    assert.equal(update.$inc.credentialGeneration, 1);
    if (filter.credentialGeneration !== record.credentialGeneration) return { matchedCount: 0 };
    record.credentialGeneration++;
    return { matchedCount: 1 };
  });
  const del = t.mock.method(Credential, 'deleteMany', async (filter, options) => {
    assert.ok(filter.integration.$in.includes('google-oauth'));
    assert.equal(options.session, session);
  });
  await clearOverride('google-calendar', { version: 3, env });
  await assert.rejects(clearOverride('google-sheets', { version: 3, env }), { code: 'VERSION_CONFLICT', currentVersion: 4 });
  assert.equal(del.mock.callCount(), 1);
});

test('a signed callback from before disconnect/reconnect is rejected before provider exchange', async t => {
  process.env.JWT_SECRET = 'offline-test-key';
  const state = signState({ adminId: 'test-admin', version: 1 });
  const payload = verifyState(state);
  assert.equal(payload.version, 1);
  t.mock.method(Google, 'findOne', () => ({ select: () => ({ lean: () => ({ __v: 3 }) }) }));
  await assert.rejects(exchangeCode('synthetic-code', payload.version), { code: 'VERSION_CONFLICT', currentVersion: 3 });
});

test('Google disconnect erases token conditionally without deleting generation or returning secrets', async t => {
  // No provider client, DB connection or deployment environment is used.
  process.env.GOOGLE_CALENDAR_REFRESH_TOKEN = '';
  // The token is stored encrypted; the plaintext field must never be read or
  // returned once the connection is migrated.
  process.env.INTEGRATION_ENCRYPTION_KEY = env.INTEGRATION_ENCRYPTION_KEY;
  const token = 'synthetic-private';
  const sealed = encryptFields(
    'google-account',
    { refreshToken: token },
    Buffer.alloc(32, 7),
  );
  const row = {
    _id: 'google',
    __v: 8,
    accountEmail: 'admin@example.com',
    refreshTokenCiphertext: sealed.ciphertext,
    refreshTokenIv: sealed.iv,
    refreshTokenAuthTag: sealed.authTag,
    tokenKeyVersion: sealed.keyVersion,
  };
  t.mock.method(Google, 'findOne', () => ({ lean: () => row }));
  const write = t.mock.method(Google, 'updateOne', async (filter, update) => {
    assert.deepEqual(filter, { _id: 'google', __v: 8 });
    assert.equal(update.$unset.refreshToken, 1);
    assert.equal(update.$unset.refreshTokenCiphertext, 1);
    assert.equal(update.$unset.refreshTokenIv, 1);
    assert.equal(update.$unset.refreshTokenAuthTag, 1);
    assert.equal(update.$inc.__v, 1);
    return { modifiedCount: 1 };
  });
  await assert.rejects(disconnect(7), { code: 'VERSION_CONFLICT' });
  const result = await disconnect(8);
  assert.equal(result.disconnected, true);
  const serialized = JSON.stringify(result);

  assert.ok(!serialized.includes(token));
  assert.ok(!serialized.includes(sealed.ciphertext));
  assert.equal(write.mock.callCount(), 1);
});
