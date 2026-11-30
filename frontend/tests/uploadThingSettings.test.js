const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "../admin/settings.html"), "utf8");
const script = fs.readFileSync(path.join(__dirname, "../js/admin-settings.js"), "utf8");

test("UploadThing settings use the existing card controls and a masked server token", () => {
  assert.match(html, /data-integration="uploadthing"/);
  assert.match(html, /id="integration-uploadthing-token"[\s\S]*?type="password"[\s\S]*?data-secret-input/);
  assert.match(html, /id="integration-uploadthing-fileAcl"[\s\S]*?data-setting-input/);
  assert.match(html, /<option value="private">Private<\/option>/);
  assert.match(html, /<option value="public-read">Public<\/option>/);
  assert.match(html, /data-card-trigger/);
  assert.match(html, /data-action="test"/);
  assert.match(html, /data-action="save"/);
  assert.match(html, /data-action="clear"/);
  assert.match(html, /only to new uploads/);
});

test("configuration status is metadata-only and no secret value is sent to the frontend", () => {
  assert.match(script, /Configured · \$\{visibility\} files/);
  assert.match(script, /field\.name === "fileAcl"/);
  assert.ok(!script.includes("resolved.values.token"));
  assert.ok(!script.includes("decrypted.token"));
  assert.ok(!script.includes("UPLOADTHING_TOKEN="));
  assert.ok(!script.includes("localStorage.setItem(\"uploadThingToken"));
});
