const jwt = require("jsonwebtoken");
const { google } = require("googleapis");

// The model keeps its historical name so existing connections stay readable,
// but the stored credential is the single Google account used by every
// integration.
const GoogleCredential = require("../models/GoogleCalendarCredential");
const SystemSettings = require("../models/SystemSettings");
const {
  SERVICE_SCOPES,
  SCOPES,
  parseScopes,
  hasServiceAccess,
} = require("./integrations/googleScopes");
const { resolveField } = require("./integrationCredentials");
const {
  parseMasterKey,
  encryptFields,
  decryptFields,
} = require("./credentialCrypto");

const { versionFilter, currentVersionOf, readExpectedVersion } = require('./versioning');
const { conflict } = require('./settingsVersion');
const clientSnapshots = new WeakMap();
const PROVIDER = "google";
const STATE_PURPOSE = "google-integration-oauth";
const TOKEN_STORAGE = "google-account";
const UNREADABLE_REASON =
  "The saved Google connection could not be read. Reconnect the Google account.";

// The master key is cached because parsing it on every request is wasteful and
// the value only changes when the server restarts.
let cachedRawKey = null;
let cachedMasterKey = null;
let legacyTokenWarned = false;

function tokenMasterKey(env = process.env) {
  const raw = String(env.INTEGRATION_ENCRYPTION_KEY || "");

  if (raw !== cachedRawKey) {
    cachedMasterKey = parseMasterKey(raw);
    cachedRawKey = raw;
  }

  return cachedMasterKey;
}

function hasEncryptedToken(credential) {
  return Boolean(
    credential &&
      credential.refreshTokenCiphertext &&
      credential.refreshTokenIv &&
      credential.refreshTokenAuthTag,
  );
}

function openRefreshToken(credential) {
  const fields = decryptFields(
    TOKEN_STORAGE,
    {
      ciphertext: credential.refreshTokenCiphertext,
      iv: credential.refreshTokenIv,
      authTag: credential.refreshTokenAuthTag,
      keyVersion: credential.tokenKeyVersion,
    },
    tokenMasterKey(),
  );

  return fields.refreshToken || "";
}

const SERVICE_LABELS = {
  calendar: "Google Calendar",
  sheets: "Google Sheets",
};

function integrationError(message, code) {
  const error = new Error(message);

  error.code = code;

  return error;
}

function isDeadCredentialError(error) {
  const data = error && error.response ? error.response.data : null;
  const reason =
    data && typeof data === "object"
      ? data.error || data.error_description || ""
      : "";
  const detail = String(reason || (error && error.message) || "");

  return (
    reason === "invalid_grant" ||
    (error && error.code === "invalid_grant") ||
    /invalid_grant/i.test(detail)
  );
}

function isMissingScopeError(error) {
  const data = error && error.response ? error.response.data : null;
  const detail = [
    data && data.error && data.error.message,
    data && data.error_description,
    error && error.message,
  ]
    .filter(Boolean)
    .join(" ");

  return /insufficient authentication scopes|insufficient permission|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(
    detail,
  );
}

async function getOAuthClient() {
  const [clientId, clientSecret] = await Promise.all([
    resolveField("google-calendar", "clientId"),
    resolveField("google-calendar", "clientSecret"),
  ]);
  const redirectUri = process.env.GOOGLE_CALENDAR_REDIRECT_URI;

  if (!clientId.value || !clientSecret.value || !redirectUri) return null;

  return new google.auth.OAuth2(
    clientId.value,
    clientSecret.value,
    redirectUri,
  );
}

async function isConfigured() {
  return Boolean(await getOAuthClient());
}

// Administrators can switch each integration off independently. A disabled
// integration is blocked without deleting the saved connection or its data.
async function isServiceEnabled(service) {
  const field =
    service === "sheets" ? "googleSheetsEnabled" : "googleCalendarEnabled";

  try {
    const settings = await SystemSettings.findOne().lean();

    return !settings || settings[field] !== false;
  } catch (error) {
    // A settings lookup failure must not silently stop a working integration.
    console.error(
      `[google-${service}] Could not read the integration setting: ${error.message}`,
    );

    return true;
  }
}

async function readConnection() {
  const credential = await GoogleCredential.findOne({
    provider: PROVIDER,
  }).lean();
  const envRefreshToken = process.env.GOOGLE_CALENDAR_REFRESH_TOKEN || "";
  const encrypted = hasEncryptedToken(credential);
  // The plaintext field is not selected, so an unmigrated record is identified
  // by its connection metadata instead of by the token itself.
  const storedCredential = Boolean(
    credential && (credential.accountEmail || credential.connectedAt),
  );
  const legacyToken =
    Boolean(credential && credential.refreshToken) && !encrypted;
  let refreshToken = "";
  let source = "";
  let unreadable = false;
  let keyMissing = false;

  if (encrypted) {
    try {
      refreshToken = openRefreshToken(credential);
      source = "database";
    } catch (error) {
      if (error && error.code === "encryption_not_configured") {
        // The account still exists; without the key it just cannot be used.
        keyMissing = true;
      } else {
        unreadable = true;
        console.warn(
          "[google] The saved Google connection could not be decrypted.",
        );
      }
    }
  } else if ((legacyToken || storedCredential) && !legacyTokenWarned) {
    // A token saved before encryption is never used again. The migration
    // script is the only reader of the legacy field.
    legacyTokenWarned = true;
    console.warn(
      "[google] The saved Google connection is not encrypted. Run backend/scripts/migrateGoogleTokenEncryption.js to encrypt it.",
    );
  }

  // A stored record always wins over the environment, including records that
  // still need migration or cannot be read.
  if (!encrypted && !legacyToken && !storedCredential && envRefreshToken) {
    refreshToken = envRefreshToken;
    source = "environment";
  }

  return {
    credential,
    envRefreshToken,
    refreshToken,
    source,
    unreadable,
    keyMissing,
    legacyMigrationRequired: Boolean(!encrypted && (legacyToken || storedCredential)),
  };
}

function buildConnectionStatus({
  credential,
  refreshToken,
  source,
  configured,
  unreadable,
  keyMissing,
}) {
  const scopes = credential ? credential.scopes || [] : [];
  // A saved account is still an account when the server key is missing; it
  // simply cannot be used until the key is configured.
  const storedToken = hasEncryptedToken(credential);
  const connected =
    Boolean(refreshToken) || Boolean(keyMissing && storedToken);

  return {
    version: currentVersionOf(credential),
    configured: Boolean(configured),
    connected,
    accountEmail: connected && credential ? credential.accountEmail || "" : "",
    scopes,
    source,
    needsReconnect: Boolean(unreadable),
    reconnectReason: unreadable ? UNREADABLE_REASON : "",
    calendarAuthorized: hasServiceAccess("calendar", scopes),
    sheetsAuthorized: hasServiceAccess("sheets", scopes),
  };
}

async function readAccountEmail(client) {
  try {
    const userInfo = await google
      .oauth2({ version: "v2", auth: client })
      .userinfo.get();

    return userInfo.data.email || "";
  } catch (error) {
    console.warn(
      '[google] Connected account email unavailable.',
    );

    return "";
  }
}

async function forgetInvalidCredential({ credential, envRefreshToken }) {
  // Environment tokens are managed on the server, not by the admin portal.
  if (!credential || envRefreshToken) return false;
  if (!hasEncryptedToken(credential) && !credential.refreshToken) return false;
  const result = await GoogleCredential.updateOne({ _id: credential._id, ...versionFilter(currentVersionOf(credential)) },
    {
      $unset: {
        refreshToken: 1,
        refreshTokenCiphertext: 1,
        refreshTokenIv: 1,
        refreshTokenAuthTag: 1,
        tokenKeyVersion: 1,
        accountEmail: 1,
        scopes: 1,
        connectedAt: 1,
      },
      $inc: { __v: 1 },
    });
  return Boolean(result.modifiedCount);
}

async function getConnectionStatus({ verify = false } = {}) {
  const {
    credential,
    envRefreshToken,
    refreshToken,
    source,
    unreadable,
    keyMissing,
  } = await readConnection();
  const configured = await isConfigured();
  const status = buildConnectionStatus({
    credential,
    refreshToken,
    source,
    configured,
    unreadable,
    keyMissing,
  });

  // keyMissing has no usable token even though the account reads as connected.
  if (!status.configured || !status.connected || !refreshToken || !verify) {
    return status;
  }

  const client = await getOAuthClient();

  client.setCredentials({ refresh_token: refreshToken });

  try {
    await client.refreshAccessToken();

    // Environment-managed connections have no database record, so read the
    // account email from Google for display when it is missing.
    if (!status.accountEmail) {
      status.accountEmail = await readAccountEmail(client);
    }

    return status;
  } catch (error) {
    // A network blip or quota error must not look like a revoked connection.
    if (!isDeadCredentialError(error)) {
      console.warn(
        '[google] Connection could not be verified.',
      );

      return status;
    }

    console.warn('[google] Stored connection was revoked.');

    if (await forgetInvalidCredential({ credential, envRefreshToken })) status.version += 1;

    return {
      ...status,
      connected: false,
      accountEmail: "",
      needsReconnect: true,
      reconnectReason:
        "The saved Google connection expired or was revoked. Reconnect the Google account to resume.",
    };
  }
}

// Deletes a stored credential that Google has rejected. Environment tokens are
// left alone because the server owns them.
async function markConnectionInvalid(client) {
  const snapshot = clientSnapshots.get(client);
  return snapshot ? forgetInvalidCredential(snapshot) : false;
}

async function getAuthorizedClient({ service } = {}) {
  const client = await getOAuthClient();

  if (!client) {
    throw integrationError(
      "Google integrations are not configured on the server.",
      "not_configured",
    );
  }

  const snapshot = await readConnection();
  const { credential, refreshToken, unreadable, keyMissing } = snapshot;
  clientSnapshots.set(client, snapshot);

  if (unreadable) {
    throw integrationError(UNREADABLE_REASON, "needs_reconnect");
  }

  if (keyMissing) {
    throw integrationError(
      "Server encryption is not configured, so the saved Google account cannot be used.",
      "encryption_not_configured",
    );
  }

  if (!refreshToken) {
    throw integrationError(
      `${SERVICE_LABELS[service] || "Google"} is not connected. Connect a Google account in System settings.`,
      "not_connected",
    );
  }

  if (service && hasEncryptedToken(credential) && !hasServiceAccess(service, credential.scopes)) {
    throw integrationError(
      `The saved Google connection does not include ${SERVICE_LABELS[service]} access. Reconnect the Google account and approve the requested permissions.`,
      "missing_scope",
    );
  }

  client.setCredentials({ refresh_token: refreshToken });

  return client;
}

async function buildAuthUrl(state) {
  const client = await getOAuthClient();

  if (!client) {
    throw integrationError(
      "Google integrations are not configured on the server.",
      "not_configured",
    );
  }

  // prompt: "consent" and access_type: "offline" keep Google's consent screen
  // in the flow and guarantee a refresh token for background use.
  return client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: true,
    scope: SCOPES,
    state,
  });
}

async function exchangeCode(code, version) {
  const predicate = versionFilter(version);
  const existing = await GoogleCredential.findOne({ provider: PROVIDER }).select('__v').lean();
  if (currentVersionOf(existing) !== version) throw conflict(currentVersionOf(existing));
  const client = await getOAuthClient();

  if (!client) {
    throw integrationError(
      "Google integrations are not configured on the server.",
      "not_configured",
    );
  }

  // Require the key before exchanging the code so a missing key never burns
  // an authorization code or writes a plaintext token.
  const key = tokenMasterKey();

  const { tokens } = await client.getToken(code);

  if (!tokens || !tokens.refresh_token) {
    throw integrationError(
      "Google did not return a refresh token. Reconnect and allow offline access.",
      "no_refresh_token",
    );
  }

  client.setCredentials(tokens);

  let accountEmail = "";

  try {
    const userInfo = await google
      .oauth2({ version: "v2", auth: client })
      .userinfo.get();

    accountEmail = userInfo.data.email || "";
  } catch (error) {
    // The integration still works without the email; it is display-only.
    console.warn('[google] Connected account email unavailable.');
  }

  const grantedScopes = parseScopes(tokens.scope);
  const sealed = encryptFields(
    TOKEN_STORAGE,
    { refreshToken: tokens.refresh_token },
    key,
  );

  try {
    const saved = await GoogleCredential.findOneAndUpdate(
      { provider: PROVIDER, ...predicate },
      { $inc: { __v: 1 }, $set: {
        refreshTokenCiphertext: sealed.ciphertext,
        refreshTokenIv: sealed.iv,
        refreshTokenAuthTag: sealed.authTag,
        tokenKeyVersion: sealed.keyVersion,
        scopes: grantedScopes, accountEmail, connectedAt: new Date(),
      }, $unset: { refreshToken: 1 } },
      { upsert: !existing && version === 0, new: true, setDefaultsOnInsert: true },
    );
    if (!saved) throw conflict(currentVersionOf(await GoogleCredential.findOne({ provider: PROVIDER }).select('__v').lean()));
  } catch (error) {
    if (error.code === 11000) throw conflict(currentVersionOf(await GoogleCredential.findOne({ provider: PROVIDER }).select('__v').lean()));
    throw error;
  }
}

async function disconnect(version) {
  const predicate = versionFilter(version);
  const { credential, envRefreshToken } = await readConnection();
  if (version !== currentVersionOf(credential)) throw conflict(currentVersionOf(credential));

  const hasToken = Boolean(
    credential && (hasEncryptedToken(credential) || credential.refreshToken),
  );

  if (!hasToken) {
    if (envRefreshToken) {
      throw integrationError(
        "This connection comes from the server's GOOGLE_CALENDAR_REFRESH_TOKEN variable. Remove it on the server to disconnect.",
        "env_locked",
      );
    }

    return { disconnected: false, accountEmail: "" };
  }

  // Local unlink only. Remote grant revocation could invalidate a concurrent reconnect.
  const changed = await GoogleCredential.updateOne({ _id: credential._id, ...predicate },
    {
      $unset: {
        refreshToken: 1,
        refreshTokenCiphertext: 1,
        refreshTokenIv: 1,
        refreshTokenAuthTag: 1,
        tokenKeyVersion: 1,
        accountEmail: 1,
        scopes: 1,
        connectedAt: 1,
      },
      $inc: { __v: 1 },
    });
  if (!changed.modifiedCount) throw conflict(currentVersionOf((await readConnection()).credential));

  return {
    disconnected: true,
    accountEmail: credential.accountEmail || "",
  };
}

function signState({ adminId, returnTo, version }) {
  versionFilter(version);
  return jwt.sign(
    {
      purpose: STATE_PURPOSE,
      adminId: String(adminId),
      version,
      returnTo: returnTo || "",
    },
    process.env.JWT_SECRET,
    { expiresIn: "10m" },
  );
}

function verifyState(state) {
  const payload = jwt.verify(state, process.env.JWT_SECRET);

  if (!payload || payload.purpose !== STATE_PURPOSE || readExpectedVersion(payload).invalid) {
    throw new Error("Invalid Google authorization state.");
  }

  return payload;
}

module.exports = {
  SCOPES,
  SERVICE_LABELS,
  SERVICE_SCOPES,
  parseScopes,
  hasServiceAccess,
  integrationError,
  isDeadCredentialError,
  isMissingScopeError,
  isConfigured,
  isServiceEnabled,
  readConnection,
  getConnectionStatus,
  markConnectionInvalid,
  getAuthorizedClient,
  buildAuthUrl,
  exchangeCode,
  disconnect,
  signState,
  verifyState,
};
