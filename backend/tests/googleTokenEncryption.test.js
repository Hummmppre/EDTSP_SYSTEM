const { test } = require("node:test");
const assert = require("node:assert/strict");
const { google } = require("googleapis");

const Google = require("../models/GoogleCalendarCredential");
const IntegrationCredential = require("../models/IntegrationCredential");
const { encryptFields, decryptFields } = require("../lib/credentialCrypto");
const {
  readConnection,
  getConnectionStatus,
  getAuthorizedClient,
  disconnect,
  exchangeCode,
} = require("../lib/googleConnection");

const KEY = Buffer.alloc(32, 3);
const KEY_BASE64 = KEY.toString("base64");
const OTHER_KEY_BASE64 = Buffer.alloc(32, 9).toString("base64");

process.env.GOOGLE_CALENDAR_CLIENT_ID = "test-client";
process.env.GOOGLE_CALENDAR_CLIENT_SECRET = "test-secret";
process.env.GOOGLE_CALENDAR_REDIRECT_URI =
  "http://localhost:5000/api/integrations/google-calendar/callback";
process.env.GOOGLE_CALENDAR_REFRESH_TOKEN = "";

function sealedToken(token, key = KEY) {
  const sealed = encryptFields("google-account", { refreshToken: token }, key);

  return {
    refreshTokenCiphertext: sealed.ciphertext,
    refreshTokenIv: sealed.iv,
    refreshTokenAuthTag: sealed.authTag,
    tokenKeyVersion: sealed.keyVersion,
  };
}

function stubRow(t, row) {
  t.mock.method(Google, "findOne", () => ({ lean: () => row }));
}

function stubCredentials(t) {
  t.mock.method(IntegrationCredential, "findOne", () => ({ lean: () => null }));
}

test("the token envelope round-trips under the google-account namespace", () => {
  const sealed = sealedToken("stored-token");
  const opened = decryptFields(
    "google-account",
    {
      ciphertext: sealed.refreshTokenCiphertext,
      iv: sealed.refreshTokenIv,
      authTag: sealed.refreshTokenAuthTag,
      keyVersion: sealed.tokenKeyVersion,
    },
    KEY,
  );

  assert.equal(opened.refreshToken, "stored-token");

  // A different namespace produces a different AAD, so the envelope must not open.
  assert.throws(() =>
    decryptFields(
      "google-oauth",
      {
        ciphertext: sealed.refreshTokenCiphertext,
        iv: sealed.refreshTokenIv,
        authTag: sealed.refreshTokenAuthTag,
        keyVersion: sealed.tokenKeyVersion,
      },
      KEY,
    ),
  );
});

test("readConnection decrypts the stored token and reports the database source", async t => {
  process.env.INTEGRATION_ENCRYPTION_KEY = KEY_BASE64;
  stubRow(t, {
    _id: "google",
    __v: 2,
    accountEmail: "trainer@example.com",
    scopes: ["https://www.googleapis.com/auth/drive.file"],
    ...sealedToken("stored-token"),
  });

  const connection = await readConnection();

  assert.equal(connection.refreshToken, "stored-token");
  assert.equal(connection.source, "database");
  assert.equal(connection.unreadable, false);
  assert.equal(connection.legacyMigrationRequired, false);
});

test("a legacy plaintext token is never read, even with an env fallback present", async t => {
  process.env.INTEGRATION_ENCRYPTION_KEY = KEY_BASE64;
  process.env.GOOGLE_CALENDAR_REFRESH_TOKEN = "env-token";
  stubRow(t, { _id: "google", __v: 1, refreshToken: "plaintext-token" });

  try {
    const connection = await readConnection();

    assert.equal(connection.refreshToken, "");
    assert.equal(connection.source, "");
    assert.equal(connection.legacyMigrationRequired, true);
  } finally {
    process.env.GOOGLE_CALENDAR_REFRESH_TOKEN = "";
  }
});

test("an unreadable token is reported as needing a reconnect, not as connected", async t => {
  process.env.INTEGRATION_ENCRYPTION_KEY = OTHER_KEY_BASE64;
  stubCredentials(t);
  stubRow(t, {
    _id: "google",
    __v: 3,
    accountEmail: "trainer@example.com",
    ...sealedToken("stored-token", KEY),
  });

  try {
    const status = await getConnectionStatus();

    assert.equal(status.connected, false);
    assert.equal(status.needsReconnect, true);
    assert.match(status.reconnectReason, /could not be read/i);
  } finally {
    process.env.INTEGRATION_ENCRYPTION_KEY = KEY_BASE64;
  }
});

test("an unreadable token makes the authorized client request a reconnect", async t => {
  process.env.INTEGRATION_ENCRYPTION_KEY = OTHER_KEY_BASE64;
  stubCredentials(t);
  stubRow(t, {
    _id: "google",
    __v: 1,
    ...sealedToken("stored-token", KEY),
  });

  try {
    await assert.rejects(getAuthorizedClient({ service: "calendar" }), {
      code: "needs_reconnect",
    });
  } finally {
    process.env.INTEGRATION_ENCRYPTION_KEY = KEY_BASE64;
  }
});

test("disconnect unsets every encrypted token field and returns no secrets", async t => {
  process.env.INTEGRATION_ENCRYPTION_KEY = KEY_BASE64;
  const sealed = sealedToken("stored-token");
  const row = {
    _id: "google",
    __v: 8,
    accountEmail: "trainer@example.com",
    ...sealed,
  };

  stubRow(t, row);

  const write = t.mock.method(Google, "updateOne", async (filter, update) => {
    assert.deepEqual(filter, { _id: "google", __v: 8 });
    assert.equal(update.$unset.refreshToken, 1);
    assert.equal(update.$unset.refreshTokenCiphertext, 1);
    assert.equal(update.$unset.refreshTokenIv, 1);
    assert.equal(update.$unset.refreshTokenAuthTag, 1);
    assert.equal(update.$unset.tokenKeyVersion, 1);
    assert.equal(update.$inc.__v, 1);

    return { modifiedCount: 1 };
  });

  const result = await disconnect(8);
  const serialized = JSON.stringify(result);

  assert.equal(result.disconnected, true);
  assert.ok(!serialized.includes(sealed.refreshTokenCiphertext));
  assert.ok(!serialized.includes("stored-token"));
  assert.equal(write.mock.callCount(), 1);

  // The stored document no longer exposes a plaintext token anywhere.
  assert.equal(row.refreshToken, undefined);
});

test("exchangeCode stores ciphertext and never writes the plaintext token", async t => {
  process.env.INTEGRATION_ENCRYPTION_KEY = KEY_BASE64;
  stubCredentials(t);
  t.mock.method(Google, "findOne", () => ({
    select: () => ({ lean: () => ({ __v: 1 }) }),
  }));
  t.mock.method(google.auth.OAuth2.prototype, "getToken", async () => ({
    tokens: {
      refresh_token: "new-refresh-token",
      scope: "https://www.googleapis.com/auth/calendar.events",
    },
  }));
  // userinfo is optional in exchangeCode; failing offline keeps the test local.
  t.mock.method(google, "oauth2", () => {
    throw new Error("offline");
  });

  let update = null;
  t.mock.method(Google, "findOneAndUpdate", async (filter, payload) => {
    update = payload;
    return { _id: "google" };
  });

  await exchangeCode("synthetic-code", 1);

  assert.ok(update.$set.refreshTokenCiphertext);
  assert.equal(update.$set.refreshToken, undefined);
  assert.equal(update.$unset.refreshToken, 1);
  assert.equal(update.$inc.__v, 1);

  const opened = decryptFields(
    "google-account",
    {
      ciphertext: update.$set.refreshTokenCiphertext,
      iv: update.$set.refreshTokenIv,
      authTag: update.$set.refreshTokenAuthTag,
      keyVersion: update.$set.tokenKeyVersion,
    },
    KEY,
  );

  assert.equal(opened.refreshToken, "new-refresh-token");
});

test("exchangeCode refuses to burn a code when server encryption is missing", async t => {
  delete process.env.INTEGRATION_ENCRYPTION_KEY;
  stubCredentials(t);
  t.mock.method(Google, "findOne", () => ({
    select: () => ({ lean: () => ({ __v: 0 }) }),
  }));

  const getToken = t.mock.method(
    google.auth.OAuth2.prototype,
    "getToken",
    async () => {
      throw new Error("should not be called");
    },
  );

  try {
    await assert.rejects(exchangeCode("synthetic-code", 0), {
      code: "encryption_not_configured",
    });
    assert.equal(getToken.mock.callCount(), 0);
  } finally {
    process.env.INTEGRATION_ENCRYPTION_KEY = KEY_BASE64;
  }
});
