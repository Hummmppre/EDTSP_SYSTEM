const { UTApi } = require("uploadthing/server");
const { DEFAULT_TIMEOUT_MS } = require("../http");
const { validResult, invalidResult } = require("../result");

async function withTimeout(operation, timeoutMs = DEFAULT_TIMEOUT_MS) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error("UploadThing validation timed out.");
      error.name = "TimeoutError";
      reject(error);
    }, timeoutMs);
  });

  try {
    return await Promise.race([Promise.resolve().then(operation), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function decodeToken(token) {
  if (typeof token !== "string" || !token.trim() || token.length > 512) {
    return null;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(token.trim(), "base64").toString("utf8"),
    );
    if (
      !payload ||
      typeof payload !== "object" ||
      typeof payload.apiKey !== "string" ||
      !payload.apiKey ||
      typeof payload.appId !== "string" ||
      !payload.appId ||
      !Array.isArray(payload.regions) ||
      !payload.regions.length ||
      payload.regions.some((region) => typeof region !== "string" || !region)
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

async function validate({ values, context = {} }) {
  const now = context.now ? context.now() : new Date();
  const token = decodeToken(values.token);

  if (!token || !["public-read", "private"].includes(values.fileAcl)) {
    return invalidResult({
      code: "format_invalid",
      message:
        "Enter a valid UploadThing token and choose Public or Private visibility.",
      now,
    });
  }

  try {
    const listFiles =
      context.listFiles ||
      (async () => {
        const api = new UTApi({ token: values.token });
        return api.listFiles({ limit: 1 });
      });
    const files = await withTimeout(
      () => listFiles(values.token),
      context.timeoutMs,
    );

    if (!files || !Array.isArray(files.files)) {
      return invalidResult({ code: "invalid_credentials", now });
    }

    return validResult({
      message: `UploadThing accepted the token. New uploads will be ${values.fileAcl === "private" ? "Private" : "Public"}.`,
      checks: [{ step: "credentials", ok: true, code: "ok" }],
      now,
    });
  } catch (error) {
    // Some provider SDK errors contain request detail. Only return a safe code;
    // the integration controller deliberately logs no provider error body.
    // Effect HttpClient errors keep the HTTP response on `error.response`,
    // while other UploadThing SDK errors expose `status` directly.
    const status = Number(error?.status ?? error?.response?.status);
    const rejected =
      status === 401 || status === 403 || error?.code === "UNAUTHORIZED";
    const timedOut =
      error?.name === "TimeoutError" || error?.name === "AbortError";
    const code = rejected
      ? "invalid_credentials"
      : timedOut
        ? "timeout"
        : "provider_error";
    return invalidResult({ code, now });
  }
}

module.exports = { decodeToken, validate };
