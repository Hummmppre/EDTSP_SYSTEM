const { test } = require("node:test");
const assert = require("node:assert/strict");
const Assessment = require("../models/Assessment");
const { updateAssessmentDetails, getAssessmentAttachment } = require("../controllers/assessmentAdminController");
const { receiveAssessmentAttachment, MAX_FILE_BYTES } = require("../lib/documentUpload");
const mongoose = require("mongoose");
const { storage } = require("../lib/uploadThing");
const { protect, adminOnly } = require("../middleware/authMiddleware");
const router = require("../routes/assessmentRoutes");

const id = "507f191e810c19729de860ea";
const first = { _id: id, user: "trainee-a", assignmentId: "cohort" };
const second = { _id: "507f191e810c19729de860ed", user: "trainee-b", __v: 7 };
const cohort = [{ id, version: 0 }, { id: second._id, version: 7 }];
const zero = { _id: id, $or: [{ __v: 0 }, { __v: { $exists: false } }] };
const filter = { $or: [zero, { _id: second._id, __v: 7 }] };
const session = {};
test.beforeEach(t => { t.mock.method(Assessment.db, "transaction", fn => fn(session)); });
const query = value => ({ select: () => ({ lean: async () => value }) });

const response = () => ({
    status(code) { this.code = code; return this; },
    json(payload) { return { status: this.code, ...payload }; },
    setHeader() {}
});

function patch(body, recordId = id, file, snapshot = cohort) {
    if (body && !Array.isArray(body)) body = { ...body, cohort: file ? JSON.stringify(snapshot) : snapshot };
    return updateAssessmentDetails({ params: { id: recordId }, body, file }, response());
}

test("details PATCH requires authentication and admin authorization", () => {
    const layer = router.stack.find(({ route }) => route?.path === "/:id/details" && route.methods.patch);
    const handlers = layer.route.stack.map(entry => entry.handle);
    assert.deepEqual(handlers.slice(1), [protect, adminOnly, receiveAssessmentAttachment, updateAssessmentDetails]);
});

test("rejects malformed details and protected fields before lookup", async t => {
    const lookup = t.mock.method(Assessment, "findById", () => query(null));
    for (const body of [undefined, [], {}, { subject: " " }, { assessmentTitle: 1 },
        { assessmentType: "Invalid" }, { assessmentType: null }, { dueDate: "2025-02-29" },
        { dueDate: {} }, ...["score", "totalScore", "status", "submittedAt", "submissionNotes",
            "remarks", "attachment", "additionalAttachments", "submissionAttachment", "assignmentId", "$set"].map(field => ({
            subject: "Valid", [field]: "forbidden"
        }))]) {
        assert.equal((await patch(body)).status, 400);
    }
    assert.equal((await patch({ subject: "Valid" }, "invalid")).status, 404);
    assert.equal(lookup.mock.callCount(), 0);
    assert.equal((await patch({ subject: "Valid" })).status, 404);
});

test("updates only allowed details on all persisted cohort members", async t => {
    t.mock.method(Assessment, "findById", recordId => {
        assert.equal(recordId, id);
        return query(first);
    });
    t.mock.method(Assessment, "find", filter => {
        assert.deepEqual(filter, { assignmentId: "cohort" });
        return query([first, second]);
    });
    t.mock.method(Assessment, "exists", filter => {
        assert.deepEqual(filter, { user: { $in: [first.user, second.user] }, assessmentTitle: "New", _id: { $nin: [id, second._id] } });
        return { session: async s => { assert.equal(s, session); return null; } };
    });
    const update = t.mock.method(Assessment, "updateMany", async () => ({ matchedCount: 2 }));
    assert.deepEqual(await patch({ assessmentTitle: " New ", subject: " Safety ", assessmentType: "Oral", dueDate: "2028-02-29" }), { status: 200, success: true, count: 2 });
    assert.deepEqual(update.mock.calls[0].arguments, [
        filter,
        { $set: { assessmentTitle: "New", subject: "Safety", assessmentType: "Oral", dueDate: new Date("2028-02-29") }, $inc: { __v: 1 } },
        { runValidators: true, session }
    ]);
});

test("legacy records are edited by ID only and can clear dueDate", async t => {
    t.mock.method(Assessment, "findById", () => query({ _id: id, user: first.user }));
    const find = t.mock.method(Assessment, "find");
    const exists = t.mock.method(Assessment, "exists");
    const update = t.mock.method(Assessment, "updateMany", async () => ({ matchedCount: 1 }));
    assert.equal((await patch({ dueDate: null, instructions: "  Read the brief.\nAnswer both questions.  " }, id, null, cohort.slice(0, 1))).count, 1);
    assert.equal(find.mock.callCount(), 0);
    assert.equal(exists.mock.callCount(), 0);
    assert.deepEqual(update.mock.calls[0].arguments.slice(0, 2), [
        { $or: [zero] }, { $set: { dueDate: null, instructions: "Read the brief.\nAnswer both questions." }, $inc: { __v: 1 } }
    ]);
});

test("duplicate preflight prevents any cohort write; write-time duplicates return 409", async t => {
    t.mock.method(Assessment, "findById", () => query(first));
    t.mock.method(Assessment, "find", () => query([first, second]));
    let duplicate = true;
    t.mock.method(Assessment, "exists", () => ({ session: async () => duplicate ? { _id: "conflict" } : null }));
    const update = t.mock.method(Assessment, "updateMany", async () => { throw Object.assign(new Error("duplicate"), { code: 11000 }); });
    assert.equal((await patch({ assessmentTitle: "New" })).status, 409);
    assert.equal(update.mock.callCount(), 0);
    duplicate = false;
    assert.equal((await patch({ assessmentTitle: "New" })).status, 409);
    assert.equal(update.mock.callCount(), 1);
});

const blobId = "507f191e810c19729de860eb";
const utKey = "2e0fdb64-9957-4262-8e45-f372ba903ac8_extra.pdf";
const buffer = Buffer.from("%PDF-1.7");
const file = { originalname: "../extra.pdf", mimetype: "image/png", buffer, size: buffer.length };
const fileUrl = "https://example.test/extra.pdf";
const entry = { fileId: utKey, url: fileUrl, filename: "extra.pdf", contentType: "application/pdf", size: buffer.length };

function mockBucket(t) {
    const dbDescriptor = Object.getOwnPropertyDescriptor(mongoose.connection, "db");
    mongoose.connection.db = { collection: () => ({}) };
    t.after(() => {
        if (dbDescriptor) Object.defineProperty(mongoose.connection, "db", dbDescriptor);
        else delete mongoose.connection.db;
    });
    return mongoose.mongo.GridFSBucket.prototype;
}

function mockStorage(t) {
    const upload = t.mock.method(storage, "upload", async ({ filename, contentType }) => ({
        key: utKey, url: fileUrl, filename, contentType, size: buffer.length
    }));
    const remove = t.mock.method(storage, "remove", async () => ({ success: true }));
    return { upload, remove };
}

test("file-only PATCH stores once and appends the same reference to persisted members", async t => {
    const { upload, remove } = mockStorage(t);
    t.mock.method(Assessment, "findById", () => query(first));
    t.mock.method(Assessment, "find", () => query([first, second]));
    const update = t.mock.method(Assessment, "updateMany", async () => ({ matchedCount: 2 }));
    assert.deepEqual(await patch({}, id, file), { status: 200, success: true, count: 2 });
    assert.deepEqual(update.mock.calls[0].arguments, [
        filter,
        { $inc: { __v: 1 }, $push: { additionalAttachments: entry } },
        { runValidators: true, session }
    ]);
    assert.equal(upload.mock.callCount(), 1);
    assert.equal(upload.mock.calls[0].arguments[0].metadata.documentType, "assessment");
    assert.equal(remove.mock.callCount(), 0);
});

test("invalid uploads are rejected before lookup or storage", async t => {
    const lookup = t.mock.method(Assessment, "findById", () => query(null));
    for (const invalid of [{ ...file, size: 0, buffer: Buffer.alloc(0) },
        { ...file, size: MAX_FILE_BYTES + 1 }, { ...file, buffer: Buffer.from("fake") }]) {
        assert.equal((await patch({}, id, invalid)).status, 400);
    }
    assert.equal((await patch({ attachment: blobId }, id, file)).status, 400);
    assert.equal(lookup.mock.callCount(), 0);
});

test("cleanup deletes only newly stored, unreferenced files after failed writes", async t => {
    const { remove } = mockStorage(t);
    t.mock.method(Assessment, "findById", () => query(first));
    t.mock.method(Assessment, "find", () => query([first, second]));
    let matchedCount = 0;
    t.mock.method(Assessment, "updateMany", async () => {
        if (matchedCount === 0) return { matchedCount };
        throw Object.assign(new Error("duplicate during update"), { code: 11000 });
    });
    let referenced = false;
    t.mock.method(Assessment, "exists", filter => {
        assert.deepEqual(filter, { "additionalAttachments.fileId": utKey });
        return { read: async preference => {
            assert.equal(preference, "primary");
            return referenced ? first : null;
        } };
    });
    assert.equal((await patch({}, id, file)).status, 409);
    assert.equal(remove.mock.callCount(), 1);
    matchedCount = 1;
    referenced = true;
    assert.equal((await patch({ subject: "New" }, id, file)).status, 409);
    assert.equal(remove.mock.callCount(), 1);
    referenced = false;
    assert.equal((await patch({}, id, file)).status, 409);
    assert.deepEqual(remove.mock.calls.map(call => String(call.arguments[0])), [utKey, utKey]);
});

test("attachment download selects only files on the authorized record and preserves default routes", async t => {
    const proto = mockBucket(t);
    const original = { ...entry, fileId: "507f191e810c19729de860ec" };
    const submission = { ...entry, fileId: "507f191e810c19729de860ed" };
    t.mock.method(Assessment, "findById", () => query({
        ...first, attachment: original, additionalAttachments: [{ ...entry, fileId: blobId }], submissionAttachment: submission
    }));
    const find = t.mock.method(proto, "find", () => ({ next: async () => ({}) }));
    const download = t.mock.method(proto, "openDownloadStream", () => ({ on() {}, pipe() {} }));
    const get = (query, user = { id: first.user, role: "trainee" }) =>
        getAssessmentAttachment({ params: { id }, user, query }, response());
    await get({});
    await get({ kind: "submission" });
    await get({ fileId: blobId });
    await get({ fileId: blobId }, { role: "admin" });
    assert.deepEqual(download.mock.calls.map(call => String(call.arguments[0])),
        [original.fileId, submission.fileId, blobId, blobId]);
    assert.equal((await get({ fileId: id })).status, 404);
    assert.equal((await get({ fileId: submission.fileId })).status, 404);
    assert.equal((await get({ kind: "submission", fileId: blobId })).status, 404);
    assert.equal((await get({ fileId: [blobId] })).status, 400);
    assert.equal((await get({ fileId: blobId }, { id: second.user })).status, 403);
    assert.equal(find.mock.callCount(), 4);
});
