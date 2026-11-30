const User = require("../models/User");
const IntegrationAudit = require("../models/IntegrationAudit");
const {
  CARD_INTEGRATIONS,
  getDefinition,
} = require("../lib/integrations/catalog");
const { validateIntegration } = require("../lib/integrations");
const { recordAudit } = require("../lib/integrationAudit");
const {
  upsertValidationStatus,
  resetValidationStatus,
  credentialUpdatedAtFor,
} = require("../lib/integrationStatus");
const {
  CredentialWriteError,
  resolveForValidation,
  resolveIntegration,
  getMetadata,
  saveOverride,
  clearOverride,
  encryptionConfigured,
} = require("../lib/integrationCredentials");
const { IntegrationCryptoError } = require("../lib/credentialCrypto");
const { readConnection } = require("../lib/googleConnection");
const verification = require("../lib/integrationVerification");
const mailer = require("../lib/mailer");

const { requireVersion, sendVersionConflict } = require('../lib/settingsVersion');
const GOOGLE_CARDS = new Set(["google-calendar", "google-sheets"]);

function sendError(res, status, code, message, extra = {}) {
  return res.status(status).json({
    success: false,
    code,
    message,
    ...extra,
  });
}

function parseFieldsBody(body) {
  if (body === undefined || body === null) {
    return { ok: true, fields: {} };
  }

  if (typeof body !== "object" || Array.isArray(body)) {
    return {
      ok: false,
      code: "invalid_field",
      message: "The request body must be an object.",
    };
  }

  const raw = body.fields === undefined ? {} : body.fields;

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      code: "invalid_field",
      message: "The fields value must be an object.",
    };
  }

  const fields = Object.create(null);

  for (const [name, value] of Object.entries(raw)) {
    if (typeof value !== "string") {
      return {
        ok: false,
        code: "invalid_field",
        message: "Credential values must be strings.",

      };
    }

    const trimmed = value.trim();


    if (trimmed.length > 512) {
      return {
        ok: false,
        code: "invalid_field",
        message: "A credential value is too long.",

      };
    }

    fields[name] = trimmed;
  }

  return { ok: true, fields };
}

function serializeValidation(result) {
  return {
    valid: Boolean(result.valid),
    state: result.state,
    code: result.code,
    message: result.message,
    checkedAt: result.checkedAt,
    checks: Array.isArray(result.checks) ? result.checks : [],
  };
}

function assertCard(req, res) {
  const card = req.params.integration;

  if (!CARD_INTEGRATIONS.includes(card)) {
    sendError(res, 400, "unknown_integration", "This integration is not available.");
    return null;
  }

  return card;
}

async function adminFor(req) {
  if (!req.user || !req.user.id) return { id: null, email: "unknown" };

  try {
    const user = await User.findById(req.user.id).select("email").lean();

    return { id: req.user.id, email: user ? user.email : "unknown" };
  } catch (error) {
    return { id: req.user.id, email: "unknown" };
  }
}

async function validationContext(card) {
  const context = {
    redirectUri: process.env.GOOGLE_CALENDAR_REDIRECT_URI || "http://localhost",
  };

  if (GOOGLE_CARDS.has(card)) {
    const connection = await readConnection();
    context.refreshToken = connection.refreshToken || "";
  }

  return context;
}

function fieldErrors(errors) {
  const first = errors[0];

  return {
    code: first ? first.code : "invalid_field",
    field: first && first.code !== "unknown_field" ? first.field : undefined,
    message:
      first && first.code === "unknown_field"
        ? "The request contains an unknown credential field."
        : "A credential value is invalid.",
  };
}

async function testIntegration(req, res) {
  const card = assertCard(req, res);

  if (!card) return;

  try {
    const parsed = parseFieldsBody(req.body);

    if (!parsed.ok) {
      return sendError(res, 400, parsed.code, parsed.message, {
        field: parsed.field,
      });
    }

    const resolved = await resolveForValidation(card, parsed.fields);

    if (resolved.errors.length) {
      const error = fieldErrors(resolved.errors);

      return sendError(res, 400, error.code, error.message, {
        field: error.field,
      });
    }

    if (resolved.unreadable && resolved.missing.length) {
      return sendError(
        res,
        409,
        "unreadable_credential",
        "A saved credential could not be read. Enter all required values to replace it, or clear it.",
      );
    }

    if (resolved.missing.length) {
      return sendError(
        res,
        400,
        "missing_field",
        `Missing required fields: ${resolved.missing.join(", ")}.`,
        { field: resolved.missing[0] },
      );
    }

    const testingDraft = Object.values(resolved.sources).includes("candidate");
    const credentialUpdatedAt = testingDraft ? null : await credentialUpdatedAtFor(card);
    const result = await validateIntegration(card, {
      values: resolved.values,
      context: await validationContext(card),
    });

    // A draft test must not mark the currently active credentials as validated.
    if (!testingDraft) {
      try {
        await upsertValidationStatus({ card, ...result, credentialUpdatedAt });
      } catch (error) {
        console.error("Integration test status update error.");
      }
    }

    const admin = await adminFor(req);

    await recordAudit({
      card,
      action: "test",
      outcome: result.valid ? "success" : "failure",
      code: result.code,
      admin,
      ip: req.ip,
    });

    return res.status(200).json({
      success: true,
      ...serializeValidation(result),
    });
  } catch (error) {
    console.error("Integration test error.");

    return sendError(
      res,
      500,
      "internal_error",
      "The integration could not be tested.",
    );
  }
}

function verificationMessage(code, attemptsRemaining) {
  switch (code) {
    case "verification_not_found":
      return "This confirmation is no longer valid. Start the save again.";
    case "verification_expired":
      return "The confirmation code expired. The credentials were not saved. Start the save again.";
    case "code_invalid":
      return `The confirmation code is incorrect. ${attemptsRemaining} attempt${attemptsRemaining === 1 ? "" : "s"} remaining.`;
    case "verification_exhausted":
      return "Too many incorrect confirmation codes. The credentials were not saved. Start the save again.";
    default:
      return "The confirmation code could not be verified.";
  }
}

function verificationStatus(code) {
  return code === "verification_expired" ? 410 : 400;
}

function sendRetryAfter(res, retryAfterMs) {
  res.set("Retry-After", String(Math.max(1, Math.ceil(retryAfterMs / 1000))));
}

async function requestVerification(req, res) {
  const card = assertCard(req, res);

  if (!card) return;

  try {
    const version = requireVersion(req.body, res);
    if (version === null) return;

    if (!encryptionConfigured()) {
      return sendError(
        res,
        503,
        "encryption_not_configured",
        "Integration credential encryption is not configured on the server.",
      );
    }

    const parsed = parseFieldsBody(req.body);

    if (!parsed.ok) {
      return sendError(res, 400, parsed.code, parsed.message, {
        field: parsed.field,
      });
    }

    const resolved = await resolveForValidation(card, parsed.fields);

    if (resolved.errors.length) {
      const error = fieldErrors(resolved.errors);

      return sendError(res, 400, error.code, error.message, {
        field: error.field,
      });
    }

    if (resolved.missing.length) {
      if (resolved.unreadable) {
        return sendError(
          res,
          409,
          "unreadable_credential",
          "A saved credential could not be read. Enter all required values to replace it, or clear it.",
        );
      }

      return sendError(
        res,
        400,
        "missing_field",
        `Missing required fields: ${resolved.missing.join(", ")}.`,
        { field: resolved.missing[0] },
      );
    }

    const pin = typeof req.body.pin === "string" ? req.body.pin.trim() : "";

    if (!pin) {
      return sendError(
        res,
        400,
        "pin_required",
        "Enter the administrator PIN to continue.",
      );
    }

    if (!verification.pinConfigured()) {
      return sendError(
        res,
        503,
        "verification_not_configured",
        "Two-step verification is not configured on the server. Add SU_PIN to the server environment.",
      );
    }

    const admin = await adminFor(req);
    const lock = verification.pinLockStatus(admin.id);

    if (lock.locked) {
      sendRetryAfter(res, lock.retryAfterMs);

      return sendError(
        res,
        429,
        "pin_locked",
        "Too many incorrect PIN attempts. Try again later.",
      );
    }

    if (!verification.verifyPin(pin)) {
      verification.recordPinFailure(admin.id);

      await recordAudit({
        card,
        action: "verify",
        outcome: "failure",
        code: "pin_invalid",
        admin,
        ip: req.ip,
      });

      return sendError(
        res,
        403,
        "pin_invalid",
        "The administrator PIN is incorrect.",
      );
    }

    verification.clearPinFailures(admin.id);

    const recipient = verification.verificationEmail();

    if (!recipient) {
      return sendError(
        res,
        503,
        "verification_email_not_configured",
        "Two-step verification has no destination email. Add SU_EMAIL to the server environment.",
      );
    }

    const result = await validateIntegration(card, {
      values: resolved.values,
      context: await validationContext(card),
    });

    if (result.state === "awaiting_connection" && !GOOGLE_CARDS.has(card)) {
      return sendError(
        res,
        422,
        "provider_error",
        "The provider could not complete validation.",
      );
    }

    if (!result.valid) {
      await recordAudit({
        card,
        action: "save",
        outcome: "failure",
        code: result.code,
        admin,
        ip: req.ip,
      });

      return sendError(res, 422, result.code, result.message, {
        state: result.state,
      });
    }

    const challenge = verification.createChallenge({
      card,
      adminId: req.user.id,
      version,
      fields: resolved.values,
    });
    const label =
      (getDefinition(card) && getDefinition(card).label) || card;
    const delivery = await mailer.sendIntegrationVerificationCode({
      to: recipient,
      code: challenge.code,
      integrationLabel: label,
      expiresMinutes: Math.round(verification.CODE_TTL_MS / 60000),
      requestedBy: admin.email,
    });

    if (!delivery || !delivery.sent) {
      verification.destroyChallenge(challenge.id);

      return sendError(
        res,
        502,
        "verification_email_failed",
        "The confirmation code could not be emailed, so nothing was saved. Check the Brevo and email settings on the server.",
      );
    }

    await recordAudit({
      card,
      action: "verify",
      outcome: "success",
      code: "code_sent",
      admin,
      ip: req.ip,
    });

    return res.status(200).json({
      success: true,
      challengeId: challenge.id,
      expiresAt: new Date(challenge.expiresAt).toISOString(),
      expiresInMinutes: Math.round(verification.CODE_TTL_MS / 60000),
      sentTo: verification.maskEmail(recipient),
    });
  } catch (error) {
    console.error("Integration verification request error.");

    return sendError(
      res,
      500,
      "internal_error",
      "The confirmation code could not be sent.",
    );
  }
}

async function confirmVerification(req, res) {
  const card = assertCard(req, res);

  if (!card) return;

  try {
    const challengeId =
      typeof req.body.challengeId === "string" ? req.body.challengeId : "";
    const code = typeof req.body.code === "string" ? req.body.code.trim() : "";
    const admin = await adminFor(req);

    if (!challengeId) {
      return sendError(
        res,
        400,
        "verification_not_found",
        verificationMessage("verification_not_found"),
      );
    }

    if (!encryptionConfigured()) {
      return sendError(
        res,
        503,
        "encryption_not_configured",
        "Integration credential encryption is not configured on the server.",
      );
    }

    const checked = verification.verifyCode({
      id: challengeId,
      adminId: req.user.id,
      card,
      code,
    });

    if (!checked.ok) {
      if (checked.code === "code_invalid" || checked.code === "verification_exhausted") {
        await recordAudit({
          card,
          action: "verify",
          outcome: "failure",
          code: checked.code,
          admin,
          ip: req.ip,
        });
      }

      return sendError(
        res,
        verificationStatus(checked.code),
        checked.code,
        verificationMessage(checked.code, checked.attemptsRemaining),
        Number.isInteger(checked.attemptsRemaining)
          ? { attemptsRemaining: checked.attemptsRemaining }
          : {},
      );
    }

    const challenge = checked.challenge;

    let metadata = await saveOverride({
      card,
      fields: challenge.fields,
      version: challenge.version,
      adminId: req.user.id,
    });

    // The credential write is the commit point. Status and audit failures must
    // not turn a successful save into an error response.
    try {
      const credentialUpdatedAt = await credentialUpdatedAtFor(card);

      await upsertValidationStatus({
        card,
        valid: true,
        state: "valid",
        code: "ok",
        message: "Credentials saved after two-step verification.",
        checkedAt: new Date(),
        credentialUpdatedAt,
      });
      metadata = (await getMetadata(card)) || metadata;
    } catch (statusError) {
      console.error("Integration status update error.");
    }

    await recordAudit({
      card,
      action: "save",
      outcome: "success",
      code: "verified_save",
      admin,
      ip: req.ip,
    });

    return res.status(200).json({
      success: true,
      integration: metadata,
    });
  } catch (error) {
    if (error.code === "VERSION_CONFLICT") {
      return sendVersionConflict(res, {
        currentVersion: error.currentVersion,
      });
    }

    if (error instanceof IntegrationCryptoError) {
      return sendError(res, error.httpStatus, error.code, error.message);
    }

    if (error instanceof CredentialWriteError) {
      const admin = await adminFor(req);

      await recordAudit({
        card,
        action: "save",
        outcome: "failure",
        code: error.code,
        admin,
        ip: req.ip,
      });

      return sendError(res, 500, error.code, error.message);
    }

    if (
      error &&
      (error.code === "unknown_field" ||
        error.code === "invalid_field" ||
        error.code === "missing_field")
    ) {
      return sendError(res, 400, error.code, "A credential value is invalid.", {
        field: error.field,
      });
    }

    console.error("Integration verification confirm error.");

    return sendError(
      res,
      500,
      "internal_error",
      "The integration credential could not be saved.",
    );
  }
}

async function clearIntegration(req, res) {
  const card = assertCard(req, res);

  if (!card) return;

  try {
    const version = requireVersion(req.body, res);
    if (version === null) return;
    if (!encryptionConfigured()) {
      return sendError(
        res,
        503,
        "encryption_not_configured",
        "Integration credential encryption is not configured on the server.",
      );
    }

    const { clearedKeys } = await clearOverride(card, { version });
    const affected = card === "google-calendar" || card === "google-sheets"
      ? ["google-calendar", "google-sheets"]
      : [card];

    for (const affectedCard of affected) {
      try {
        const resolved = await resolveIntegration(affectedCard);

        await resetValidationStatus(
          affectedCard,
          resolved.complete ? "unverified" : "not_configured",
        );
      } catch (statusError) {
        console.error("Integration status reset error.");
      }
    }

    const admin = await adminFor(req);

    await recordAudit({
      card,
      action: "clear",
      outcome: "success",
      code: "ok",
      admin,
      ip: req.ip,
    });

    const integrations = {};

    for (const affectedCard of affected) {
      try {
        integrations[affectedCard] = await getMetadata(affectedCard);
      } catch (metadataError) {
        console.error("Integration metadata error.");
      }
    }

    return res.status(200).json({
      success: true,
      clearedKeys,
      integrations,
    });
  } catch (error) {
    if (error.code === 'VERSION_CONFLICT') return sendVersionConflict(res, { currentVersion: error.currentVersion });
    if (error instanceof IntegrationCryptoError) {
      return sendError(res, error.httpStatus, error.code, error.message);
    }

    console.error("Integration clear error.");

    return sendError(
      res,
      500,
      "internal_error",
      "The integration credential could not be cleared.",
    );
  }
}

async function listAudit(req, res) {
  try {
    const limitRaw = req.query.limit === undefined ? "20" : String(req.query.limit);
    const limit = Number(limitRaw);

    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      return sendError(res, 400, "invalid_field", "Limit must be between 1 and 100.");
    }

    const beforeRaw = req.query.before;

    if (beforeRaw !== undefined && beforeRaw !== "") {
      const before = new Date(String(beforeRaw));

      if (Number.isNaN(before.getTime())) {
        return sendError(res, 400, "invalid_field", "The before value is not a valid date.");
      }
    }

    const query = {};

    if (beforeRaw) query.createdAt = { $lt: new Date(String(beforeRaw)) };

    const rows = await IntegrationAudit.find(query)
      .sort({ createdAt: -1 })
      .limit(limit + 1)
      .select(
        "integration action outcome code adminId adminEmail ip createdAt",
      )
      .lean();
    const hasMore = rows.length > limit;
    const entries = hasMore ? rows.slice(0, limit) : rows;

    return res.status(200).json({
      success: true,
      entries,
      nextBefore: hasMore
        ? entries[entries.length - 1].createdAt
        : null,
    });
  } catch (error) {
    console.error("Integration audit list error.");

    return sendError(res, 500, "internal_error", "Activity could not be loaded.");
  }
}

async function buildIntegrationMetadata() {
  const entries = await Promise.all(
    CARD_INTEGRATIONS.map(async (card) => [card, await getMetadata(card)]),
  );

  return Object.fromEntries(entries);
}

module.exports = {
  buildIntegrationMetadata,
  testIntegration,
  requestVerification,
  confirmVerification,
  clearIntegration,
  listAudit,
  parseFieldsBody,
  serializeValidation,
};
