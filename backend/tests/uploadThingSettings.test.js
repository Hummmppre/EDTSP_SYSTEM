const { test } = require("node:test");
const assert = require("node:assert/strict");
const settingsRouter = require("../routes/systemSettingsRoutes");
const { getDefinition } = require("../lib/integrations/catalog");
const {
  getMetadata,
  resolveField,
  clearOverride,
} = require("../lib/integrationCredentials");
const { credentialUpdatedAtFor } = require("../lib/integrationStatus");
const { encryptFields, parseMasterKey } = require("../lib/credentialCrypto");
const IntegrationCredential = require("../models/IntegrationCredential");
const IntegrationValidationStatus = require("../models/IntegrationValidationStatus");
const SystemSettings = require("../models/SystemSettings");
const IntegrationAudit = require("../models/IntegrationAudit");
const uploadThing = require("../lib/integrations/validators/uploadThing");

const TOKEN = Buffer.from(
  JSON.stringify({
    apiKey: "sk_test_fixture_only",
    appId: "fixture-app",
    regions: ["sea1"],
  }),
).toString("base64");

function middlewareNames(route) {
  return route.stack.map((layer) => layer.name);
}

test("UploadThing integration routes stay protected and admin-only", () => {
  const protectedRoutes = settingsRouter.stack.filter(
    (layer) =>
      layer.route &&
      (layer.route.path === "/" ||
        layer.route.path.startsWith("/integrations/")),
  );

  assert.ok(protectedRoutes.length >= 5);
  protectedRoutes.forEach((layer) => {
    const names = middlewareNames(layer.route);
    assert.ok(
      names.includes("protect"),
      `${layer.route.path} must require authentication`,
    );
    assert.ok(
      names.includes("adminOnly"),
      `${layer.route.path} must require an administrator`,
    );
  });

  const publicRoute = settingsRouter.stack.find(
    (layer) => layer.route?.path === "/public",
  );
  assert.ok(publicRoute);
  assert.ok(!middlewareNames(publicRoute.route).includes("protect"));
  assert.ok(
    !settingsRouter.stack.some((layer) =>
      /uploadthing/i.test(layer.route?.path || ""),
    ),
  );
});

test("UploadThing credential and visibility fields have separate storage", () => {
  const definition = getDefinition("uploadthing");
  assert.equal(definition.fields.token.storage, "uploadthing");
  assert.equal(definition.fields.fileAcl.setting, "uploadThingAcl");
  assert.equal(definition.fields.fileAcl.default, "public-read");
  assert.equal(definition.fields.fileAcl.storage, undefined);
  assert.deepEqual(definition.required, ["token", "fileAcl"]);
});

test("UploadThing validation uses a read-only provider check and exposes no token", async () => {
  const calls = [];
  const result = await uploadThing.validate({
    values: { token: TOKEN, fileAcl: "private" },
    context: {
      now: () => new Date("2026-01-01T00:00:00.000Z"),
      listFiles: async (token) => {
        calls.push(token);
        return { files: [] };
      },
    },
  });

  assert.equal(result.valid, true);
  assert.match(result.message, /Private/);
  assert.deepEqual(calls, [TOKEN]);
  assert.ok(!JSON.stringify(result).includes(TOKEN));
  assert.ok(!JSON.stringify(result).includes("sk_test_fixture_only"));
});

test("UploadThing rejects malformed tokens and unsupported visibility before contacting the provider", async () => {
  for (const values of [
    { token: "not-a-token", fileAcl: "private" },
    { token: TOKEN, fileAcl: "public" },
    { token: TOKEN, fileAcl: "public-read-write" },
  ]) {
    let providerCalled = false;
    const result = await uploadThing.validate({
      values,
      context: {
        listFiles: async () => {
          providerCalled = true;
        },
      },
    });
    assert.equal(result.code, "format_invalid");
    assert.equal(providerCalled, false);
  }
});

test("UploadThing maps unauthorized validation to a safe error without SDK details", async () => {
  const result = await uploadThing.validate({
    values: { token: TOKEN, fileAcl: "private" },
    context: {
      listFiles: async () => {
        throw Object.assign(new Error(`Rejected ${TOKEN}`), { status: 401 });
      },
    },
  });
  assert.equal(result.valid, false);
  assert.equal(result.code, "invalid_credentials");
  assert.ok(!JSON.stringify(result).includes(TOKEN));
});

test("UploadThing maps nested SDK response rejections to invalid credentials", async () => {
  for (const status of [401, 403]) {
    const result = await uploadThing.validate({
      values: { token: TOKEN, fileAcl: "private" },
      context: {
        listFiles: async () => {
          throw Object.assign(new Error("UploadThing request failed"), {
            response: { status },
          });
        },
      },
    });

    assert.equal(result.valid, false);
    assert.equal(result.code, "invalid_credentials");
    assert.equal(result.message, "The provider rejected these credentials.");
  }
});

test("UploadThing validation honors the provider timeout", async () => {
  const outcome = await Promise.race([
    uploadThing.validate({
      values: { token: TOKEN, fileAcl: "private" },
      context: {
        timeoutMs: 10,
        listFiles: () => new Promise(() => {}),
      },
    }),
    new Promise((resolve) =>
      setTimeout(() => resolve("validator still pending"), 75),
    ),
  ]);

  assert.notEqual(outcome, "validator still pending");
  assert.equal(outcome.valid, false);
  assert.equal(outcome.code, "timeout");
});

test("UploadThing metadata never returns the token, even when stored encrypted", async (t) => {
  const masterKey = Buffer.alloc(32, 19).toString("base64");
  const previousKey = process.env.INTEGRATION_ENCRYPTION_KEY;
  process.env.INTEGRATION_ENCRYPTION_KEY = masterKey;
  t.after(() => {
    if (previousKey === undefined)
      delete process.env.INTEGRATION_ENCRYPTION_KEY;
    else process.env.INTEGRATION_ENCRYPTION_KEY = previousKey;
  });

  const updatedAt = new Date("2026-01-01T00:00:00.000Z");
  const encrypted = encryptFields(
    "uploadthing",
    { token: TOKEN },
    parseMasterKey(masterKey),
  );
  t.mock.method(SystemSettings, "findOne", () => ({
    sort: async () => ({ credentialGeneration: 0 }),
    lean: async () => ({ uploadThingAcl: "private" }),
  }));
  t.mock.method(IntegrationCredential, "findOne", () => ({
    lean: async () => ({ ...encrypted, updatedAt }),
  }));
  t.mock.method(IntegrationCredential, "find", () => ({
    select: () => ({ lean: async () => [{ updatedAt }] }),
  }));
  t.mock.method(IntegrationValidationStatus, "findOne", () => ({
    lean: async () => null,
  }));

  const metadata = await getMetadata("uploadthing");
  const tokenField = metadata.fields.find((field) => field.name === "token");
  const aclField = metadata.fields.find((field) => field.name === "fileAcl");

  assert.equal(metadata.configured, true);
  assert.equal(tokenField.source, "database");
  assert.equal(Object.hasOwn(tokenField, "value"), false);
  assert.equal(aclField.value, "private");
  assert.equal(aclField.source, "database");
  assert.ok(!JSON.stringify(metadata).includes(TOKEN));
  assert.ok(!JSON.stringify(metadata).includes("sk_test_fixture_only"));
  assert.ok(!JSON.stringify(metadata).includes("ciphertext"));
});

test("UploadThing ACL reads fail closed when the settings database is unavailable", async (t) => {
  t.mock.method(SystemSettings, "findOne", () => ({
    lean: async () => {
      throw new Error("simulated database outage");
    },
  }));
  const field = await resolveField("uploadthing", "fileAcl");
  assert.equal(field.value, null);
  assert.equal(field.readable, false);
  assert.notEqual(field.value, "public-read");
});

test("clearing UploadThing unsets its ACL and stamps its own validation date", async (t) => {
  const record = { _id: "fixed-settings", credentialGeneration: 4 };
  const session = {};
  let settingsUpdate;
  const env = {
    INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 11).toString("base64"),
  };
  t.mock.method(SystemSettings, "findOne", () => ({
    sort: async () => record,
  }));
  t.mock.method(SystemSettings.db, "transaction", async (callback) =>
    callback(session),
  );
  t.mock.method(
    SystemSettings,
    "updateOne",
    async (filter, update, options) => {
      settingsUpdate = update;
      assert.equal(options.runValidators, true);
      assert.equal(options.session, session);
      return { matchedCount: 1 };
    },
  );
  const deleted = t.mock.method(
    IntegrationCredential,
    "deleteMany",
    async () => ({}),
  );
  await clearOverride("uploadthing", { version: 4, env });
  assert.deepEqual(settingsUpdate.$unset, { uploadThingAcl: 1 });
  assert.equal(Object.hasOwn(settingsUpdate.$set, "uploadThingAcl"), false);
  assert.ok(settingsUpdate.$set.uploadThingAclUpdatedAt instanceof Date);
  assert.equal(deleted.mock.callCount(), 1);
});

test("unrelated settings updates do not stale UploadThing validation", async (t) => {
  const aclUpdatedAt = new Date("2026-01-01T00:00:00.000Z");
  t.mock.method(SystemSettings, "findOne", () => ({
    select: (field) => {
      assert.equal(field, "uploadThingAclUpdatedAt");
      return { lean: async () => ({ uploadThingAclUpdatedAt: aclUpdatedAt }) };
    },
  }));
  t.mock.method(IntegrationCredential, "find", () => ({
    select: () => ({ lean: async () => [] }),
  }));
  assert.deepEqual(await credentialUpdatedAtFor("uploadthing"), aclUpdatedAt);
});

test("UploadThing activity records and visibility schema support its settings", async () => {
  assert.ok(
    IntegrationAudit.schema
      .path("integration")
      .enumValues.includes("uploadthing"),
  );
  for (const fileAcl of ["private", "public-read"]) {
    await new SystemSettings({ uploadThingAcl: fileAcl }).validate();
  }
  await assert.rejects(
    new SystemSettings({ uploadThingAcl: "public-read-write" }).validate(),
  );
});
