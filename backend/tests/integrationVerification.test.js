const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

process.env.INTEGRATION_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString("base64");
process.env.SU_PIN = "731946";
process.env.SU_EMAIL = "security@edtsp.test";
process.env.BREVO_API_KEY = "env-brevo-key";
process.env.MAIL_FROM = "EDTSP Test <noreply@edtsp.test>";

const SystemSettings = require("../models/SystemSettings");
const IntegrationCredential = require("../models/IntegrationCredential");
const IntegrationValidationStatus = require("../models/IntegrationValidationStatus");
const IntegrationAudit = require("../models/IntegrationAudit");
const User = require("../models/User");
const mailer = require("../lib/mailer");
const verification = require("../lib/integrationVerification");
const {
  requestVerification,
  confirmVerification,
} = require("../controllers/integrationCredentialController");

const ADMIN_ID = new mongoose.Types.ObjectId().toString();

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    set(name, value) {
      this.headers[name] = value;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function requestFor(body) {
  return {
    params: { integration: "brevo" },
    body,
    user: { id: ADMIN_ID },
    ip: "127.0.0.1",
  };
}

// Stubs the reads the controller performs before any credential write, so
// these tests never need a database connection.
function stubReads(t) {
  t.mock.method(IntegrationCredential, "findOne", () => ({
    lean: async () => null,
  }));
  t.mock.method(IntegrationCredential, "find", () => ({
    select: () => ({ lean: async () => [] }),
  }));
  t.mock.method(IntegrationValidationStatus, "findOne", () => ({
    lean: async () => null,
  }));
  t.mock.method(IntegrationValidationStatus, "findOneAndUpdate", () => ({
    lean: async () => ({}),
  }));
  t.mock.method(IntegrationAudit, "create", async () => ({}));
  t.mock.method(User, "findById", () => ({
    select: () => ({
      lean: async () => ({ email: "admin@example.com" }),
    }),
  }));
}

function stubBrevoValidation(t) {
  t.mock.method(global, "fetch", async (url) => {
    if (String(url).includes("api.brevo.com")) {
      return new Response(JSON.stringify({ email: "account@brevo.test" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    throw new Error(`Unexpected fetch in test: ${url}`);
  });
}

async function requestCode(t, fields = { apiKey: "replacement-key" }) {
  let delivered = null;

  stubReads(t);
  stubBrevoValidation(t);
  t.mock.method(mailer, "sendIntegrationVerificationCode", async (args) => {
    delivered = args;
    return { sent: true };
  });

  const res = mockRes();

  await requestVerification(
    requestFor({ version: 0, pin: process.env.SU_PIN, fields }),
    res,
  );

  return { res, delivered };
}

beforeEach(() => {
  verification.resetVerificationState();
  process.env.SU_PIN = "731946";
  process.env.SU_EMAIL = "security@edtsp.test";
});

test("PIN verification accepts only the configured SU_PIN", () => {
  assert.equal(verification.pinConfigured(), true);
  assert.equal(verification.verifyPin("731946"), true);
  assert.equal(verification.verifyPin("731947"), false);
  assert.equal(verification.verifyPin(""), false);
  assert.equal(verification.verifyPin(undefined), false);

  const original = process.env.SU_PIN;

  delete process.env.SU_PIN;
  assert.equal(verification.pinConfigured(), false);
  assert.equal(verification.verifyPin("731946"), false);
  process.env.SU_PIN = original;
});

test("PIN failures lock further attempts for the administrator", () => {
  for (let i = 0; i < verification.MAX_PIN_ATTEMPTS; i += 1) {
    verification.recordPinFailure(ADMIN_ID, 1000);
  }

  const locked = verification.pinLockStatus(ADMIN_ID, 1000);

  assert.equal(locked.locked, true);
  assert.ok(locked.retryAfterMs > 0);

  const later = verification.pinLockStatus(
    ADMIN_ID,
    1000 + verification.PIN_LOCK_MS + 1,
  );

  assert.equal(later.locked, false);

  verification.recordPinFailure(ADMIN_ID, 2000);
  verification.clearPinFailures(ADMIN_ID);
  assert.equal(verification.pinLockStatus(ADMIN_ID, 2000).locked, false);
});

test("challenges issue a six-digit single-use code bound to card and admin", () => {
  const challenge = verification.createChallenge({
    card: "brevo",
    adminId: ADMIN_ID,
    version: 0,
    fields: { apiKey: "secret-value" },
  });

  assert.match(challenge.code, /^\d{6}$/);

  const otherAdmin = verification.verifyCode({
    id: challenge.id,
    adminId: "someone-else",
    card: "brevo",
    code: challenge.code,
  });

  assert.equal(otherAdmin.code, "verification_not_found");

  const otherCard = verification.verifyCode({
    id: challenge.id,
    adminId: ADMIN_ID,
    card: "recaptcha",
    code: challenge.code,
  });

  assert.equal(otherCard.code, "verification_not_found");

  const accepted = verification.verifyCode({
    id: challenge.id,
    adminId: ADMIN_ID,
    card: "brevo",
    code: challenge.code,
  });

  assert.equal(accepted.ok, true);
  assert.deepEqual(accepted.challenge.fields, { apiKey: "secret-value" });

  const replay = verification.verifyCode({
    id: challenge.id,
    adminId: ADMIN_ID,
    card: "brevo",
    code: challenge.code,
  });

  assert.equal(replay.ok, false);
  assert.equal(replay.code, "verification_not_found");
});

test("codes expire and cannot be used after expiry", () => {
  const challenge = verification.createChallenge({
    card: "brevo",
    adminId: ADMIN_ID,
    version: 0,
    fields: { apiKey: "secret-value" },
    now: 1000,
    ttlMs: 5000,
  });

  const expired = verification.verifyCode({
    id: challenge.id,
    adminId: ADMIN_ID,
    card: "brevo",
    code: challenge.code,
    now: 6001,
  });

  assert.equal(expired.ok, false);
  assert.equal(expired.code, "verification_expired");
});

test("wrong codes are limited and exhaust the challenge", () => {
  const challenge = verification.createChallenge({
    card: "brevo",
    adminId: ADMIN_ID,
    version: 0,
    fields: { apiKey: "secret-value" },
  });

  for (let i = 1; i < verification.MAX_CODE_ATTEMPTS; i += 1) {
    const attempt = verification.verifyCode({
      id: challenge.id,
      adminId: ADMIN_ID,
      card: "brevo",
      code: "000000",
    });

    assert.equal(attempt.code, "code_invalid");
    assert.equal(
      attempt.attemptsRemaining,
      verification.MAX_CODE_ATTEMPTS - i,
    );
  }

  const exhausted = verification.verifyCode({
    id: challenge.id,
    adminId: ADMIN_ID,
    card: "brevo",
    code: "000000",
  });

  assert.equal(exhausted.code, "verification_exhausted");
  assert.equal(exhausted.attemptsRemaining, 0);

  // Even the right code cannot revive an exhausted challenge.
  const after = verification.verifyCode({
    id: challenge.id,
    adminId: ADMIN_ID,
    card: "brevo",
    code: challenge.code,
  });

  assert.equal(after.code, "verification_not_found");
});

test("requesting verification requires the PIN and emails the code without saving", async (t) => {
  const write = t.mock.method(
    IntegrationCredential,
    "updateOne",
    async () => ({}),
  );
  const { res, delivered } = await requestCode(t);

  assert.equal(res.statusCode, 200);
  assert.equal(delivered.to, "security@edtsp.test");
  assert.match(delivered.code, /^\d{6}$/);
  assert.match(delivered.integrationLabel, /Brevo/);

  // Nothing was persisted before the code was confirmed.
  assert.equal(write.mock.callCount(), 0);
  assert.ok(res.body.challengeId);
  assert.match(res.body.sentTo, /^s.*@edtsp\.test$/);
  assert.equal(res.body.sentTo.includes("security"), false);
});

test("a wrong PIN is rejected before any code is emailed", async (t) => {
  stubReads(t);
  const send = t.mock.method(
    mailer,
    "sendIntegrationVerificationCode",
    async () => ({ sent: true }),
  );
  const res = mockRes();

  await requestVerification(
    requestFor({
      version: 0,
      pin: "000000",
      fields: { apiKey: "replacement-key" },
    }),
    res,
  );

  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, "pin_invalid");
  assert.equal(send.mock.callCount(), 0);
});

test("missing verification configuration fails clearly", async (t) => {
  stubReads(t);
  delete process.env.SU_PIN;

  const missingPin = mockRes();

  await requestVerification(
    requestFor({
      version: 0,
      pin: "731946",
      fields: { apiKey: "replacement-key" },
    }),
    missingPin,
  );

  assert.equal(missingPin.statusCode, 503);
  assert.equal(missingPin.body.code, "verification_not_configured");

  process.env.SU_PIN = "731946";
  delete process.env.SU_EMAIL;

  const missingEmail = mockRes();

  await requestVerification(
    requestFor({
      version: 0,
      pin: "731946",
      fields: { apiKey: "replacement-key" },
    }),
    missingEmail,
  );

  assert.equal(missingEmail.statusCode, 503);
  assert.equal(missingEmail.body.code, "verification_email_not_configured");

  process.env.SU_EMAIL = "security@edtsp.test";
});

test("credentials are written only after the emailed code is confirmed", async (t) => {
  const { res, delivered } = await requestCode(t);
  let writes = 0;

  assert.equal(res.statusCode, 200);

  const wrongCode = mockRes();

  await confirmVerification(
    requestFor({
      challengeId: res.body.challengeId,
      code: "000000",
    }),
    wrongCode,
  );

  assert.equal(wrongCode.statusCode, 400);
  assert.equal(wrongCode.body.code, "code_invalid");
  assert.equal(writes, 0);

  // Persistence is stubbed so the successful confirmation can be asserted
  // without a database. The write must only happen here, after the code.
  const settingsRecord = { _id: "settings", credentialGeneration: 0 };

  t.mock.method(SystemSettings, "findOne", () => ({
    sort: () => settingsRecord,
    select: () => ({ lean: async () => null }),
  }));
  t.mock.method(SystemSettings.db, "transaction", (fn) => fn({}));
  t.mock.method(SystemSettings, "updateOne", async () => ({ matchedCount: 1 }));
  const write = t.mock.method(
    IntegrationCredential,
    "updateOne",
    async (filter, update, options) => {
      writes += 1;
      assert.equal(filter.integration, "brevo");
      assert.ok(update.$set.ciphertext);
      assert.ok(!JSON.stringify(update).includes("replacement-key"));
      assert.equal(options.upsert, true);
      return {};
    },
  );

  const confirmed = mockRes();

  await confirmVerification(
    requestFor({
      challengeId: res.body.challengeId,
      code: delivered.code,
    }),
    confirmed,
  );

  assert.equal(confirmed.statusCode, 200);
  assert.equal(confirmed.body.success, true);
  assert.equal(write.mock.callCount(), 1);

  const replay = mockRes();

  await confirmVerification(
    requestFor({
      challengeId: res.body.challengeId,
      code: delivered.code,
    }),
    replay,
  );

  assert.equal(replay.statusCode, 400);
  assert.equal(replay.body.code, "verification_not_found");
  assert.equal(write.mock.callCount(), 1);
});

test("an expired confirmation leaves the active credentials untouched", async (t) => {
  stubReads(t);
  const challenge = verification.createChallenge({
    card: "brevo",
    adminId: ADMIN_ID,
    version: 0,
    fields: { apiKey: "replacement-key" },
    now: 1000,
    ttlMs: 1000,
  });
  const write = t.mock.method(
    IntegrationCredential,
    "updateOne",
    async () => ({}),
  );
  const res = mockRes();

  await confirmVerification(
    requestFor({ challengeId: challenge.id, code: challenge.code }),
    res,
  );

  assert.equal(res.statusCode, 410);
  assert.equal(res.body.code, "verification_expired");
  assert.equal(write.mock.callCount(), 0);
});
