const assert = require('node:assert/strict');
const { test } = require('node:test');
const Assessment = require('../models/Assessment');
const { deleteAssessmentAssignment } = require('../controllers/assessmentAdminController');

const id = '507f191e810c19729de860ea', other = '507f191e810c19729de860eb';
const query = value => ({ select: () => ({ lean: async () => value }) });
test('assignment deletion validates the exact snapshot and aborts on a short write', async t => {
    const session = {};
    let aborted = 0;
    t.mock.method(Assessment.db, 'transaction', async fn => {
        try { return await fn(session); } catch (error) { aborted++; throw error; }
    });
    let record = { _id: id, assignmentId: 'assignment', __v: 4 };
    const members = [record, { _id: other, __v: 1 }];
    t.mock.method(Assessment, 'findById', (_id, _, opts) => { assert.equal(opts.session, session); return query(record); });
    t.mock.method(Assessment, 'find', (scope, _, opts) => { assert.deepEqual(scope, { assignmentId: 'assignment' }); assert.equal(opts.session, session); return query(members); });
    let deletedCount = 1;
    const remove = t.mock.method(Assessment, 'deleteMany', async () => ({ deletedCount }));
    const snapshot = [{ id, version: 4 }, { id: other, version: 1 }];
    async function request(cohort, target = id) {
        const res = { status(code) { this.code = code; return this; }, json() {} };
        await deleteAssessmentAssignment({ params: { id: target }, body: { cohort } }, res);
        return res.code;
    }
    assert.equal(await request(snapshot, 'invalid'), 404);
    for (const bad of [undefined, [], [snapshot[0], snapshot[0]], 'not JSON', [{ id, version: false }]]) assert.equal(await request(bad), 400);
    assert.equal(await request(snapshot.slice(0, 1)), 409);
    assert.equal(await request([snapshot[0], { id: other, version: 0 }]), 409);
    assert.equal(remove.mock.callCount(), 0);
    assert.equal(await request(snapshot), 409);
    assert.equal(aborted, 3);
    deletedCount = 2;
    assert.equal(await request(snapshot), 200);
    assert.deepEqual(remove.mock.calls[1].arguments, [{ $or: [{ _id: id, __v: 4 }, { _id: other, __v: 1 }] }, { session }]);
    record = { _id: id, __v: 4 }; deletedCount = 1;
    assert.equal(await request(snapshot), 409);
    assert.equal(await request(snapshot.slice(0, 1)), 200);
    record = null;
    assert.equal(await request(snapshot), 404);
});
