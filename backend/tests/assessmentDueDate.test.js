const { test } = require("node:test");
const assert = require("node:assert/strict");
const User = require("../models/User");
const { createAssessment } = require("../controllers/assessmentAdminController");

const id = "507f191e810c19729de860ea";

function create(dueDateFields) {
    const req = {
        body: {
            programId: id,
            batchId: id,
            traineeIds: id,
            assessmentTitle: "Assessment",
            subject: "Training",
            totalScore: 10,
            ...dueDateFields
        }
    };
    const res = {
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(body) {
            return { status: this.statusCode, body };
        }
    };
    return createAssessment(req, res);
}

test("invalid assessment due dates return 400 before trainee lookup", async t => {
    const find = t.mock.method(User, "find", () => ({ select: async () => [] }));
    for (const dueDate of ["not-a-date", "2025-02-29", "2025-04-31T12:00:00Z", "02/30/2025", ["2025-03-01"]]) {
        assert.deepEqual(await create({ dueDate }), {
            status: 400,
            body: { success: false, message: "Please provide a valid due date." }
        });
    }
    assert.equal(find.mock.callCount(), 0);
});

test("blank and valid legacy due dates pass assessment date validation", async t => {
    const find = t.mock.method(User, "find", () => ({ select: async () => [] }));
    const cases = [{}, ...[null, "", "   ", "2024-02-29", "02/29/2024", "2024-02-29T23:30:00-08:00", 1709164800000].map(dueDate => ({ dueDate }))];
    for (const fields of cases) {
        const result = await create(fields);
        assert.equal(result.body.message, "Some trainee accounts do not exist or are inactive.");
    }
    assert.equal(find.mock.callCount(), cases.length);
});
