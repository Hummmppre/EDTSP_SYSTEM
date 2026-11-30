const { fetchProvider, ProviderTransportError } = require("../http");
const { validResult, invalidResult, awaitingConnectionResult } = require("../result");
const { verifyClientPair, refreshAccessToken } = require("../googleToken");
const { hasServiceAccess } = require("../googleScopes");
const { GOOGLE_APIS, SHEETS_PROBE_URL, classifyApiError } = require("../googleApis");

async function validate({ values, context = {} }) {
  const now = context.now ? context.now() : new Date();
  const checks = [];

  if (!context.refreshToken) {
    const pair = await verifyClientPair({
      clientId: values.clientId,
      clientSecret: values.clientSecret,
      redirectUri: context.redirectUri,
      dummyCode: context.dummyCode,
      fetchImpl: context.fetchImpl,
      timeoutMs: context.timeoutMs,
    });

    if (!pair.ok) {
      checks.push({ step: "credentials", ok: false, code: pair.code });

      return invalidResult({
        code: pair.code,
        message:
          pair.code === "invalid_credentials"
            ? "Google rejected this client ID or secret."
            : undefined,
        checks,
        now,
      });
    }

    checks.push({ step: "credentials", ok: true, code: "ok" });

    return awaitingConnectionResult({ checks, now });
  }

  const token = await refreshAccessToken({
    clientId: values.clientId,
    clientSecret: values.clientSecret,
    refreshToken: context.refreshToken,
    fetchImpl: context.fetchImpl,
    timeoutMs: context.timeoutMs,
  });

  if (!token.ok) {
    checks.push({ step: "token", ok: false, code: token.code });

    return invalidResult({ code: token.code, checks, now });
  }

  checks.push({ step: "token", ok: true, code: "ok" });

  if (!token.scopes.length || !hasServiceAccess("sheets", token.scopes)) {
    checks.push({ step: "scope", ok: false, code: "missing_scope" });

    return invalidResult({ code: "missing_scope", checks, now });
  }

  try {
    const response = await fetchProvider(
      SHEETS_PROBE_URL,
      {
        method: "GET",
        headers: {
          authorization: `Bearer ${token.accessToken}`,
          accept: "application/json",
        },
        fetchImpl: context.fetchImpl,
        timeoutMs: context.timeoutMs,
      },
    );

    // The probe deliberately names a nonexistent sheet. Only a canonical
    // resource miss (not an arbitrary 403/404) demonstrates API reachability.
    const errorBody = response.body?.error;
    const failure = classifyApiError(response.status, response.body, GOOGLE_APIS.sheets);
    if ((response.status === 404 && errorBody?.code === 404 &&
         errorBody.status === "NOT_FOUND" && failure.code === "provider_error") ||
        (response.status === 200 && response.body?.spreadsheetId === "edtsp-validation-probe")) {
      checks.push({ step: "read", ok: true, code: "ok" });

      return validResult({
        checks,
        message:
          "Google Sheets API is reachable and the token has export permission. No spreadsheet was created.",
        now,
      });
    }

    return readFailure(failure.code, checks, now, failure.message);
  } catch (error) {
    const code =
      error instanceof ProviderTransportError ? error.code : "provider_error";

    return readFailure(code, checks, now);
  }
}

function readFailure(code, checks, now, message) {
  checks.push({ step: "read", ok: false, code });

  return invalidResult({ code, message, checks, now });
}

module.exports = { validate };
