const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Writable } = require("node:stream");
const mongoose = require("mongoose");
const TrainingApplication = require("../models/TrainingApplication");
const { storage } = require("../lib/uploadThing");
const documentUpload = require("../lib/documentUpload");
const avatarUpload = require("../lib/avatarUpload");

const key = "2e0fdb64-9957-4262-8e45-f372ba903ac8_cv.pdf";
const legacyId = "507f191e810c19729de860ea";

function writableResponse() {
    const chunks = [];
    const response = new Writable({
        write(chunk, encoding, callback) {
            chunks.push(Buffer.from(chunk));
            callback();
        }
    });

    response.headers = {};
    response.setHeader = (name, value) => { response.headers[name] = value; };
    response.status = code => { response.code = code; return response; };
    response.json = payload => { response.payload = payload; return response; };
    response.body = () => Buffer.concat(chunks).toString();

    return response;
}

test("application documents upload with their owner and type metadata", async t => {
    let captured;
    t.mock.method(storage, "upload", async args => {
        captured = args;
        return {
            key,
            url: `https://example.test/${key}`,
            filename: args.filename,
            contentType: args.contentType,
            size: args.buffer.length
        };
    });

    const stored = await documentUpload.storeUploadedFile({
        buffer: Buffer.from("%PDF-1.7"),
        filename: "cv.pdf",
        contentType: "application/pdf",
        userId: "user-1",
        applicationId: "application-1",
        documentType: "cv"
    });

    assert.deepEqual(stored, {
        key,
        url: `https://example.test/${key}`,
        filename: "cv.pdf",
        contentType: "application/pdf",
        size: 8
    });
    assert.equal(captured.filename, "cv.pdf");
    assert.equal(captured.metadata.source, "application-document");
    assert.equal(captured.metadata.userId, "user-1");
    assert.equal(captured.metadata.applicationId, "application-1");
    assert.equal(captured.metadata.documentType, "cv");
});

test("avatars upload with a generated name and kind metadata", async t => {
    let captured;
    t.mock.method(storage, "upload", async args => {
        captured = args;
        return {
            key: "avatar_key",
            url: "https://example.test/avatar_key",
            filename: args.filename,
            contentType: args.contentType,
            size: args.buffer.length
        };
    });

    const stored = await avatarUpload.storeAvatar({
        buffer: Buffer.from([0xff, 0xd8, 0xff, 0x00]),
        contentType: "image/jpeg",
        userId: "user-1",
        kind: "admin-avatar"
    });

    assert.equal(stored.key, "avatar_key");
    assert.equal(stored.url, "https://example.test/avatar_key");
    assert.match(captured.filename, /^avatar-user-1-\d+$/);
    assert.equal(captured.metadata.source, "avatar");
    assert.equal(captured.metadata.kind, "admin-avatar");
});

test("deletes route between UploadThing keys and legacy GridFS ids", async t => {
    const remove = t.mock.method(storage, "remove", async () => ({ success: true }));
    const bucketDelete = t.mock.method(mongoose.mongo.GridFSBucket.prototype, "delete", async () => {});
    const descriptor = Object.getOwnPropertyDescriptor(mongoose.connection, "db");

    mongoose.connection.db = { collection: () => ({}) };
    t.after(() => {
        if (descriptor) Object.defineProperty(mongoose.connection, "db", descriptor);
        else delete mongoose.connection.db;
    });

    await documentUpload.deleteUploadedFile(key);
    await avatarUpload.deleteAvatarFile(legacyId);

    assert.equal(remove.mock.callCount(), 1);
    assert.equal(remove.mock.calls[0].arguments[0], key);
    assert.equal(bucketDelete.mock.callCount(), 1);
    assert.equal(String(bucketDelete.mock.calls[0].arguments[0]), legacyId);
});

test("application documents stream from UploadThing through the private download headers", async t => {
    t.mock.method(storage, "fetchFile", async fileKey => {
        assert.equal(fileKey, key);
        return new Response(Buffer.from("%PDF-1.7"), {
            status: 200,
            headers: { "content-type": "application/pdf" }
        });
    });

    const res = writableResponse();
    const finished = new Promise(resolve => res.on("finish", resolve));

    await documentUpload.streamDocumentFile(res, {
        fileId: key,
        filename: "CV final.pdf",
        contentType: "application/pdf",
        size: 8
    });
    await finished;

    assert.equal(res.body(), "%PDF-1.7");
    assert.equal(res.headers["Content-Type"], "application/pdf");
    assert.equal(res.headers["Content-Length"], "8");
    assert.equal(res.headers["X-Content-Type-Options"], "nosniff");
    assert.equal(res.headers["Cache-Control"], "private, no-store");
    assert.match(res.headers["Content-Disposition"], /^attachment; filename="CV final.pdf"/);
});

test("a missing UploadThing file returns the standard unavailable response", async t => {
    t.mock.method(storage, "fetchFile", async () => new Response(null, { status: 404 }));

    const res = writableResponse();
    await documentUpload.streamDocumentFile(res, { fileId: key, filename: "cv.pdf", size: 1 });

    assert.equal(res.code, 404);
    assert.equal(res.payload.message, documentUpload.MESSAGES.unavailable);
});

test("application document keys are stored as strings, not ObjectIds", () => {
    const application = new TrainingApplication({
        documents: [{
            type: "cv",
            files: [{ fileId: key, filename: "cv.pdf", contentType: "application/pdf", size: 8 }]
        }]
    });

    assert.equal(application.documents[0].files[0].fileId, key);
});
