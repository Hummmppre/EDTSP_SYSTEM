// One-off migration: encrypt the stored Google refresh token in place.
// Safe to re-run, refuses to run without a valid key, and never logs the token.
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const mongoose = require("mongoose");
const GoogleCredential = require("../models/GoogleCalendarCredential");
const {
  parseMasterKey,
  encryptFields,
  decryptFields,
} = require("../lib/credentialCrypto");
const { versionFilter, currentVersionOf } = require("../lib/versioning");

const TOKEN_STORAGE = "google-account";

async function migrate({ dryRun }) {
  const credential = await GoogleCredential.findOne({ provider: "google" })
    .select("+refreshToken")
    .lean();

  if (!credential) {
    console.log("No Google connection found. Nothing to migrate.");
    return 0;
  }

  if (credential.refreshTokenCiphertext) {
    console.log("The Google token is already encrypted. Nothing to migrate.");
    return 0;
  }

  if (!credential.refreshToken) {
    console.log("The Google connection has no plaintext token. Nothing to migrate.");
    return 0;
  }

  const key = parseMasterKey(process.env.INTEGRATION_ENCRYPTION_KEY);
  const sealed = encryptFields(
    TOKEN_STORAGE,
    { refreshToken: credential.refreshToken },
    key,
  );
  const roundTrip = decryptFields(
    TOKEN_STORAGE,
    {
      ciphertext: sealed.ciphertext,
      iv: sealed.iv,
      authTag: sealed.authTag,
      keyVersion: sealed.keyVersion,
    },
    key,
  );

  if (roundTrip.refreshToken !== credential.refreshToken) {
    throw new Error("Round-trip verification failed; nothing was written.");
  }

  if (dryRun) {
    console.log("Dry run: the Google token would be encrypted.");
    return 0;
  }

  // No $inc on __v: this is a schema-only migration and must not invalidate
  // the version an open settings tab is holding.
  const result = await GoogleCredential.updateOne(
    { _id: credential._id, ...versionFilter(currentVersionOf(credential)) },
    {
      $set: {
        refreshTokenCiphertext: sealed.ciphertext,
        refreshTokenIv: sealed.iv,
        refreshTokenAuthTag: sealed.authTag,
        tokenKeyVersion: sealed.keyVersion,
      },
      $unset: { refreshToken: 1 },
    },
  );

  if (!result.modifiedCount) {
    throw new Error(
      "The Google connection changed during migration; nothing was written. Re-run the script.",
    );
  }

  console.log("Encrypted the stored Google refresh token.");
  return 1;
}

async function run() {
  const dryRun = process.argv.includes("--dry-run");

  try {
    parseMasterKey(process.env.INTEGRATION_ENCRYPTION_KEY);
  } catch (error) {
    console.error(`Google token migration failed: ${error.message}`);
    process.exitCode = 1;
    return;
  }

  await mongoose.connect(process.env.MONGODB_URI);

  try {
    const migrated = await migrate({ dryRun });
    console.log(`Done. ${migrated} connection(s) migrated.`);
  } finally {
    await mongoose.disconnect();
  }
}

run().catch(async error => {
  console.error("Google token migration failed:", error.message);
  await mongoose.disconnect();
  process.exitCode = 1;
});
