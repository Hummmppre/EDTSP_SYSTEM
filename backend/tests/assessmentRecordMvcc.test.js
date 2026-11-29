const { test } = require('node:test');
const assert = require('node:assert/strict');
const Assessment = require('../models/Assessment');
const { submitAssessment } = require('../controllers/assessmentController');
const { deleteAssessment, gradeAssessment } = require('../controllers/assessmentAdminController');
const id = '507f191e810c19729de860ea', user = { id: '507f191e810c19729de860eb' };
const request = (fn, body) => fn({ params: { id }, user, body }, { status(status) { this.statusCode = status; return this; }, json(data) { return { ...data, status: this.statusCode }; } });
test('record writers reject missing versions before database access', async () => {
    for (const writer of [submitAssessment, deleteAssessment, gradeAssessment]) assert.equal((await request(writer, {})).status, 400);
});
test('stale record delete never falls back to unconditional deletion', async t => {
    t.mock.method(Assessment, 'findOneAndDelete', async filter => { assert.deepEqual(filter, { _id: id, __v: 2 }); return null; });
    t.mock.method(Assessment, 'findById', async () => ({ __v: 3 }));
    const result = await request(deleteAssessment, { version: 2 });
    assert.equal(result.code, 'VERSION_CONFLICT'); assert.equal(result.currentVersion, 3);
});
test('submit racing a grade checks owner, status and version in the write', async t => {
    let version = 2;
    t.mock.method(Assessment, 'findOne', async filter => { assert.deepEqual(filter, { _id: id, user: user.id }); return { __v: version, status: 'Pending' }; });
    t.mock.method(Assessment, 'findOneAndUpdate', async (filter, update) => {
        assert.deepEqual(filter, { _id: id, user: user.id, status: 'Pending', __v: 2 });
        assert.equal(update.$inc.__v, 1); assert.equal(update.$set.status, 'Completed'); version++; return null;
    });
    const result = await request(submitAssessment, { version: '2', submissionNotes: 'Done' });
    assert.equal(result.status, 409); assert.equal(result.currentVersion, 3);
});
