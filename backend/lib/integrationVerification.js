const crypto = require("crypto");

// Pending credential writes are held in memory only. They are never stored in
// the database, so a server restart invalidates every unfinished confirmation
// and the currently active credentials stay untouched.
const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_LENGTH = 6;
const MAX_CODE_ATTEMPTS = 5;
const MAX_PIN_ATTEMPTS = 5;
const PIN_LOCK_MS = 15 * 60 * 1000;

const challenges = new Map();
const pinFailures = new Map();

function sha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest();
}

function safeEqual(left, right) {
  return crypto.timingSafeEqual(sha256(left), sha256(right));
}

function pinConfigured(env = process.env) {
  return String(env.SU_PIN || "").trim() !== "";
}

function verificationEmail(env = process.env) {
  return String(env.SU_EMAIL || "").trim();
}

function verifyPin(pin, env = process.env) {
  const expected = String(env.SU_PIN || "").trim();

  if (!expected || typeof pin !== "string" || pin === "") return false;

  return safeEqual(pin, expected);
}

function maskEmail(email) {
  const value = String(email || "").trim();

  if (!value) return "";

  const at = value.lastIndexOf("@");

  if (at <= 0) return "•••";

  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  const visible = local.slice(0, 1);

  return `${visible}${"•".repeat(Math.max(local.length - 1, 2))}@${domain}`;
}

function randomCode() {
  // Uniform six-digit code, including leading zeroes.
  return String(crypto.randomInt(0, 10 ** CODE_LENGTH)).padStart(
    CODE_LENGTH,
    "0",
  );
}

function pinLockStatus(adminId, now = Date.now()) {
  const entry = pinFailures.get(String(adminId));

  if (!entry) return { locked: false, retryAfterMs: 0 };

  if (entry.lockedUntil > now) {
    return { locked: true, retryAfterMs: entry.lockedUntil - now };
  }

  return { locked: false, retryAfterMs: 0 };
}

function recordPinFailure(adminId, now = Date.now()) {
  const key = String(adminId);
  const entry = pinFailures.get(key) || { count: 0, lockedUntil: 0 };
  const count = entry.count + 1;

  pinFailures.set(key, {
    count,
    lockedUntil:
      count >= MAX_PIN_ATTEMPTS ? now + PIN_LOCK_MS : entry.lockedUntil,
  });
}

function clearPinFailures(adminId) {
  pinFailures.delete(String(adminId));
}

function pruneExpired(now = Date.now()) {
  for (const [id, challenge] of challenges) {
    if (challenge.expiresAt <= now) challenges.delete(id);
  }
}

function createChallenge({
  card,
  adminId,
  version,
  fields,
  now = Date.now(),
  ttlMs = CODE_TTL_MS,
}) {
  pruneExpired(now);

  // A new request supersedes any code still outstanding for this card, so an
  // admin can never have two live confirmations for the same credentials.
  for (const [id, challenge] of challenges) {
    if (challenge.card === card && challenge.adminId === String(adminId)) {
      challenges.delete(id);
    }
  }

  const id = crypto.randomBytes(24).toString("hex");
  const code = randomCode();
  const expiresAt = now + ttlMs;

  challenges.set(id, {
    id,
    card,
    adminId: String(adminId),
    version,
    fields: { ...fields },
    codeHash: sha256(`${id}:${code}`).toString("hex"),
    attemptsRemaining: MAX_CODE_ATTEMPTS,
    expiresAt,
    createdAt: now,
  });

  return { id, code, expiresAt, attemptsRemaining: MAX_CODE_ATTEMPTS };
}

function readChallenge({ id, adminId, card, now = Date.now() }) {
  const challenge = challenges.get(String(id));

  if (
    !challenge ||
    challenge.adminId !== String(adminId) ||
    challenge.card !== card
  ) {
    return { ok: false, code: "verification_not_found" };
  }

  if (challenge.expiresAt <= now) {
    challenges.delete(challenge.id);
    return { ok: false, code: "verification_expired" };
  }

  return { ok: true, challenge };
}

function verifyCode({ id, adminId, card, code, now = Date.now() }) {
  const found = readChallenge({ id, adminId, card, now });

  if (!found.ok) return found;

  const challenge = found.challenge;
  const submitted = typeof code === "string" ? code.trim() : "";
  const matches =
    submitted !== "" &&
    safeEqual(challenge.codeHash, sha256(`${challenge.id}:${submitted}`).toString("hex"));

  if (!matches) {
    challenge.attemptsRemaining -= 1;

    if (challenge.attemptsRemaining <= 0) {
      challenges.delete(challenge.id);
      return { ok: false, code: "verification_exhausted", attemptsRemaining: 0 };
    }

    return {
      ok: false,
      code: "code_invalid",
      attemptsRemaining: challenge.attemptsRemaining,
    };
  }

  // Invalidate before the caller writes anything: a code is single use even if
  // the save that follows fails.
  challenges.delete(challenge.id);

  return { ok: true, challenge };
}

function destroyChallenge(id) {
  challenges.delete(String(id));
}

function resetVerificationState() {
  challenges.clear();
  pinFailures.clear();
}

module.exports = {
  CODE_TTL_MS,
  MAX_CODE_ATTEMPTS,
  MAX_PIN_ATTEMPTS,
  PIN_LOCK_MS,
  pinConfigured,
  verificationEmail,
  verifyPin,
  maskEmail,
  pinLockStatus,
  recordPinFailure,
  clearPinFailures,
  createChallenge,
  readChallenge,
  verifyCode,
  destroyChallenge,
  resetVerificationState,
};
