const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const {
    createStorage,
    isLegacyFileId,
    sameFileId,
    normalizeFileId,
    SIGNED_URL_SECONDS,
    TOKEN_ENV
} = require("../lib/uploadThing");

const previousToken = () => process.env[TOKEN_ENV];

let savedToken;
beforeEach(() => {
    savedToken = previousToken();
    process.env[TOKEN_ENV] = "test-token";
});
afterEach(() => {
    if (savedToken === undefined) delete process.env[TOKEN_ENV];
    else process.env[TOKEN_ENV] = savedToken;
});

function fakeApi(overrides = {}) {
    return {
        uploadFiles: async () => ({
            data: { key: "key_1", url: "https://example.test/key_1", name: "cv.pdf", size: 8 },
            error: null
        }),
        deleteFiles: async () => ({ success: true }),
        generateSignedURL: async () => ({ ufsUrl: "https://example.test/signed" }),
        ...overrides
    };
}

test("uploads through UploadThing with a public ACL, URL and cleaned metadata", async () => {
    const calls = [];
    const storage = createStorage(fakeApi({
        uploadFiles: async (file, options) => {
            calls.push({ file, options });
            return {
                data: { key: "key_1", ufsUrl: "https://example.test/key_1" },
                error: null
            };
        }
    }));

    const result = await storage.upload({
        buffer: Buffer.from("%PDF-1.7"),
        filename: "cv.pdf",
        contentType: "application/pdf",
        metadata: {
            userId: "user-1",
            applicationId: undefined,
            documentType: "cv"
        }
    });

    assert.equal(result.key, "key_1");
    assert.equal(result.url, "https://example.test/key_1");
    assert.equal(result.size, 8);

    const [{ file, options }] = calls;
    assert.equal(file.name, "cv.pdf");
    assert.equal(file.type, "application/pdf");
    assert.equal(await file.text(), "%PDF-1.7");
    assert.equal(options.acl, "public-read");
    assert.equal(options.contentDisposition, "inline");
    assert.deepEqual(options.metadata, { userId: "user-1", documentType: "cv" });
});

test("private uploads use the selected ACL and omit the public URL", async () => {
    const attempts = [];
    const storage = createStorage(fakeApi({
        uploadFiles: async (file, options) => {
            attempts.push(options.acl);
            return { data: { key: "private-key", ufsUrl: "https://example.test/private-key" }, error: null };
        }
    }), async () => ({ token: "saved-token", acl: "private" }));

    const privateFile = await storage.upload({
        buffer: Buffer.from("%PDF-1.7"),
        filename: "cv.pdf",
        contentType: "application/pdf"
    });
    assert.equal(privateFile.url, null);
    assert.deepEqual(attempts, ["private"]);

    assert.deepEqual(attempts, ["private"]);
});

test("a private upload rejection is never retried with public access", async () => {
    const attempts = [];
    const storage = createStorage(fakeApi({
        uploadFiles: async (file, options) => {
            attempts.push(options.acl);
            return { data: null, error: { code: "FORBIDDEN", message: "This plan requires private files." } };
        }
    }), async () => ({ token: "saved-token", acl: "private" }));

    await assert.rejects(storage.upload({
        buffer: Buffer.from("%PDF-1.7"),
        filename: "cv.pdf",
        contentType: "application/pdf"
    }), /This plan requires private files/);
    assert.deepEqual(attempts, ["private"]);
});

test("a failed upload surfaces the UploadThing error instead of a key", async () => {
    const storage = createStorage(fakeApi({
        uploadFiles: async () => ({
            data: null,
            error: { code: "TOO_LARGE", message: "File is too large." }
        })
    }));

    await assert.rejects(
        storage.upload({
            buffer: Buffer.from("x"),
            filename: "x.pdf",
            contentType: "application/pdf"
        }),
        /File is too large/
    );
});

test("API clients are resolved from the effective server-side token", async () => {
    const tokens = [];
    const storage = createStorage(token => {
        tokens.push(token);
        return fakeApi();
    }, async () => ({ token: "saved-token", acl: "private" }));

    await storage.upload({
        buffer: Buffer.from("%PDF-1.7"),
        filename: "cv.pdf",
        contentType: "application/pdf"
    });
    await storage.remove("key_1");
    assert.deepEqual(tokens, ["saved-token", "saved-token"]);
});

test("uploads reject an unreadable ACL instead of defaulting to public", async () => {
    let uploadCalls = 0;
    const storage = createStorage(fakeApi({
        uploadFiles: async () => {
            uploadCalls++;
            return { data: { key: "should-not-upload" }, error: null };
        }
    }), async () => ({ token: "saved-token", acl: undefined }));

    await assert.rejects(storage.upload({
        buffer: Buffer.from("%PDF-1.7"),
        filename: "cv.pdf",
        contentType: "application/pdf"
    }), /visibility is not configured/);
    assert.equal(uploadCalls, 0);
});

test("uploads fail clearly when the token is missing", async () => {
    delete process.env[TOKEN_ENV];
    const storage = createStorage(fakeApi());

    await assert.rejects(
        storage.upload({
            buffer: Buffer.from("x"),
            filename: "x.pdf",
            contentType: "application/pdf"
        }),
        new RegExp(TOKEN_ENV)
    );
});

test("signed URLs are short-lived and fetchFile follows them on the server", async t => {
    const signed = t.mock.method(globalThis, "fetch", async url => new Response("ok"));
    const api = fakeApi({
        generateSignedURL: async (key, options) => {
            assert.equal(key, "key_1");
            assert.equal(options.expiresIn, SIGNED_URL_SECONDS);
            return { ufsUrl: "https://example.test/signed" };
        }
    });
    const storage = createStorage(api);

    assert.equal(await storage.signedUrl("key_1"), "https://example.test/signed");

    const response = await storage.fetchFile("key_1");
    assert.equal(response.status, 200);
    assert.equal(signed.mock.calls[0].arguments[0], "https://example.test/signed");
});

test("legacy GridFS ids and UploadThing keys are distinguished safely", () => {
    const legacy = "507f191e810c19729de860ea";
    const key = "2e0fdb64-9957-4262-8e45-f372ba903ac8_cv.pdf";

    assert.equal(isLegacyFileId(legacy), true);
    assert.equal(isLegacyFileId(legacy.toUpperCase()), true);
    assert.equal(isLegacyFileId(key), false);
    assert.equal(isLegacyFileId(undefined), false);

    assert.equal(sameFileId(legacy.toUpperCase(), legacy), true);
    assert.equal(sameFileId(key, key), true);
    assert.equal(sameFileId(key, key.toUpperCase()), false);
    assert.equal(sameFileId(null, key), false);

    assert.equal(normalizeFileId(legacy.toUpperCase()), legacy);
    assert.equal(normalizeFileId(key), key);
});
