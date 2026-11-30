// Each Google integration depends on exactly one Google Cloud API. Naming it
// here keeps the validators honest (Sheets used to probe Drive) and lets a
// disabled API produce a message the admin can act on.

const GOOGLE_APIS = Object.freeze({
  calendar: Object.freeze({
    key: "calendar",
    name: "Google Calendar API",
    service: "calendar-json.googleapis.com",
    consoleUrl:
      "https://console.cloud.google.com/apis/library/calendar-json.googleapis.com",
  }),
  sheets: Object.freeze({
    key: "sheets",
    name: "Google Sheets API",
    service: "sheets.googleapis.com",
    consoleUrl:
      "https://console.cloud.google.com/apis/library/sheets.googleapis.com",
  }),
});

// A read against the Sheets API. Any sheet id works: a disabled API rejects
// every request with SERVICE_DISABLED before permissions are considered, while
// an enabled API answers 403/404 for a sheet this project cannot see. That
// difference is what separates "API disabled" from "no access to this file".
const SHEETS_PROBE_URL =
  "https://sheets.googleapis.com/v4/spreadsheets/edtsp-validation-probe?fields=spreadsheetId";

const DISABLED_PATTERN =
  /accessNotConfigured|SERVICE_DISABLED|API has not been used|has not been used in project|is disabled/i;
const SCOPE_PATTERN =
  /insufficient authentication scopes|insufficient permission|insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i;

function bodyText(body) {
  if (!body || typeof body !== "object") return String(body || "");

  const error = body.error;

  if (!error || typeof error !== "object") return String(error || "");

  return [
    error.status,
    error.message,
    ...(Array.isArray(error.details) ? error.details.map((entry) => entry?.reason) : []),
    ...(Array.isArray(error.errors)
      ? error.errors.map((entry) => entry && entry.reason)
      : []),
  ]
    .filter(Boolean)
    .join(" ");
}

function isApiDisabledBody(body) {
  return DISABLED_PATTERN.test(bodyText(body));
}

function apiDisabledMessage(api) {
  return `The ${api.name} is not enabled for this Google Cloud project. Enable ${api.service} in the Google Cloud console, then validate again.`;
}

function apiDisabledCheck(api) {
  return {
    step: "api",
    ok: false,
    code: "api_disabled",
    api: api.service,
  };
}

// Maps a Google JSON error to the portal's validation vocabulary. The API
// descriptor decides which API name and which 404 meaning apply.
function classifyApiError(status, body, api) {
  const detail = bodyText(body);

  if (status === 401) return { code: "needs_reconnect" };

  if (isApiDisabledBody(body)) {
    return { code: "api_disabled", message: apiDisabledMessage(api) };
  }

  if (SCOPE_PATTERN.test(detail)) return { code: "missing_scope" };

  if (status === 404 && api.key === "calendar") {
    return { code: "invalid_calendar_id" };
  }

  if (status === 403 && api.key === "sheets") return {
    code: "provider_error",
    message: "Google denied Sheets access. Check the connected account and Google Workspace API access policies, then retry.",
  };
  if (status === 403) return { code: "missing_scope" };

  return { code: "provider_error" };
}

module.exports = {
  GOOGLE_APIS,
  SHEETS_PROBE_URL,
  bodyText,
  isApiDisabledBody,
  apiDisabledMessage,
  apiDisabledCheck,
  classifyApiError,
};
