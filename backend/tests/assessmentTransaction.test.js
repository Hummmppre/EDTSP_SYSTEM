const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Assessment = require('../models/Assessment');
const { updateAssessmentDetails, deleteAssessmentAssignment } = require('../controllers/assessmentAdminController');

// Explicit opt-in: run against a test replica set (or Atlas), never application data.
test('real transaction rolls back a partial cohort update; concurrent editors have one winner', { skip: !process.env.TEST_ASSESSMENT_REPLICA_URI }, async t => {
    const assignmentId = new mongoose.Types.ObjectId();
    await mongoose.connect(process.env.TEST_ASSESSMENT_REPLICA_URI, { dbName: `assessment_mvcc_test_${assignmentId}` });
    t.after(async () => { try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); } });
    await Assessment.init();
    const rows = await Assessment.insertMany([1, 2].map(() => ({ assignmentId, user: new mongoose.Types.ObjectId(), assessmentTitle: 'Course', totalScore: 10 })));
    const cohort = rows.map(r => ({ id: String(r._id), version: r.__v }));
    const request = (fn, body) => fn({ params: { id: cohort[0].id }, body }, {
        status(status) { this.code = status; return this; }, json(body) { return { status: this.code, ...body }; }
    });
    // Force a real write to the first member only, inside the controller's session.
    const update = Assessment.updateMany.bind(Assessment);
    const partial = t.mock.method(Assessment, 'updateMany', (filter, changes, options) => update(filter.$or[0], changes, options));
    assert.equal((await request(updateAssessmentDetails, { cohort, subject: 'Rollback' })).code, 'VERSION_CONFLICT');
    assert.equal(await Assessment.countDocuments({ assignmentId, __v: 0, subject: '' }), 2);
    partial.mock.restore();
    const results = await Promise.all(['Left', 'Right'].map(subject => request(updateAssessmentDetails, { cohort, subject })));
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    const committed = await Assessment.find({ assignmentId }).lean();
    assert.equal(new Set(committed.map(r => r.subject)).size, 1);
    assert.ok(committed.every(r => r.__v === 1));
    assert.equal((await request(deleteAssessmentAssignment, { cohort })).status, 409);
    assert.equal((await request(deleteAssessmentAssignment, { cohort: committed.map(r => ({ id: String(r._id), version: r.__v })) })).count, 2);
});
