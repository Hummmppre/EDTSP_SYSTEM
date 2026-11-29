const { test } = require("node:test");
const assert = require("node:assert/strict");
const Program = require("../models/Program");
const { createProgram, updateProgram } = require("../controllers/programController");

const id = "507f191e810c19729de860ea";

async function request(handler, body) {
    const res = {
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; }
    };
    return handler({ body, params: { id }, user: { id } }, res);
}

test("program creation allows an omitted, blank or null start date", async t => {
    t.mock.method(Program, "exists", async () => false);
    t.mock.method(Program, "create", async data => data);

    for (const dateFields of [{}, { startDate: "" }, { startDate: null }]) {
        const res = await request(createProgram, {
            name: "Dairy training", description: "Introductory training", fee: 0,
            eligibility: "  Adults only  ", ...dateFields
        });
        assert.equal(res.statusCode, 201);
        assert.equal(res.body.program.startDate, null);
        assert.equal(res.body.program.eligibility, "Adults only");
    }
});

test("program creation still rejects invalid and past start dates", async () => {
    const body = { name: "Dairy training", description: "Introductory training", fee: 0 };
    for (const [startDate, message] of [
        ["2030-02-30", "Enter a valid scheduled start date."],
        ["2000-01-01", "Scheduled start date cannot be in the past."]
    ]) {
        const res = await request(createProgram, { ...body, startDate });
        assert.equal(res.statusCode, 400);
        assert.equal(res.body.message, message);
    }
});

test("program update preserves omitted dates, clears blank dates and permits unchanged past dates", async t => {
    const stored = { _id: id, status: "Open", startDate: new Date(2000, 0, 2), eligibility: "Adults only" };
    t.mock.method(Program, "findById", async () => stored);
    const write = t.mock.method(Program, "findOneAndUpdate", async (_, update) => ({ ...stored, ...update.$set }));

    const missing = await request(updateProgram, { description: "Updated description" });
    assert.equal(missing.statusCode, 400);
    const omitted = await request(updateProgram, { version: 0, description: "Updated description" });
    assert.equal(omitted.statusCode, 200);
    assert.equal(omitted.body.program.startDate, stored.startDate);
    assert.equal(omitted.body.program.eligibility, stored.eligibility);
    assert.equal(Object.hasOwn(write.mock.calls[0].arguments[1].$set, "startDate"), false);

    for (const startDate of ["", null, "2000-01-02"]) {
        const res = await request(updateProgram, { startDate, version: 0 });
        assert.equal(res.statusCode, 200);
        assert.deepEqual(res.body.program.startDate, startDate ? stored.startDate : null);
    }

    const changedPast = await request(updateProgram, { version: 0, startDate: "2000-01-01" });
    assert.equal(changedPast.statusCode, 400);
    assert.equal(changedPast.body.message, "Scheduled start date cannot be in the past.");
    assert.equal(write.mock.callCount(), 4);
});
