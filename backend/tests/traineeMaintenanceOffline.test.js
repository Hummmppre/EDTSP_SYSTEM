const { test } = require('node:test');
const assert = require('node:assert/strict');
const Cow = require('../models/Cow');
const Activity = require('../models/MaintenanceActivity');
const { getMyCowMaintenance } = require('../controllers/cowController');
const { updateActivity } = require('../controllers/cowAdminController');
const { adminCowRoutes, traineeCowRoutes } = require('../routes/cowRoutes');
const { protect, adminOnly, traineeOnly } = require('../middleware/authMiddleware');
const { requireEnrolledTrainee } = require('../middleware/enrollmentMiddleware');

function query(value) {
    return { sort() { return this; }, populate() { return this; }, lean() { return value; },
        then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } };
}
function response() {
    return { set() {}, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
}

test('read and completion retain separate permission boundaries', () => {
    function handlers(router, path, method) {
        return router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack.map(l => l.handle);
    }
    assert.deepEqual(handlers(traineeCowRoutes, '/', 'get'), [protect, traineeOnly, requireEnrolledTrainee, getMyCowMaintenance]);
    assert.deepEqual(handlers(adminCowRoutes, '/activities/:activityId', 'put').slice(-3), [protect, adminOnly, updateActivity]);
    const denied = response();
    adminOnly({ user: { role: 'trainee' } }, denied, () => assert.fail('trainee may not complete'));
    assert.equal(denied.code, 403);
});

test('admin completes exactly one versioned activity; fresh trainee read includes it but not its shared-cow sibling', async t => {
    const cow = { _id: 'cow', name: 'Daisy', cowId: 'C-1' };
    const records = ['me', 'other'].map((owner, i) => ({ _id: String(i+1).padStart(24, '0'), cow,
        assignedTrainee: { _id: owner, firstName: owner }, scheduledFor: new Date('2035-01-02'),
        type: 'Feeding', description: 'Morning feed', __v: 1, status: 'Pending' }));
    t.mock.method(Cow, 'find', filter => { assert.deepEqual(filter, { assignedTrainee: 'me' }); return query([cow]); });
    t.mock.method(Activity, 'find', filter => {
        assert.deepEqual(filter, { assignedTrainee: 'me' });
        return query(records.filter(r => r.assignedTrainee._id === filter.assignedTrainee));
    });
    t.mock.method(Activity, 'findById', id => query(records.find(r => r._id === id)));
    t.mock.method(Activity, 'findOneAndUpdate', (filter, change) => {
        const record = records.find(r => r._id === filter._id && r.__v === filter.__v);
        if (record) { Object.assign(record, change.$set); record.__v += change.$inc.__v; }
        return query(record);
    });
    const read = async () => (await getMyCowMaintenance({ user: { id: 'me' }, query: { assignedTrainee: 'other' } }, response())).body;
    const update = body => updateActivity({ params: { activityId: records[0]._id }, user: { id: 'admin' }, body }, response());
    assert.equal((await read()).activities[0].status, 'Pending');
    assert.equal((await update({ status: 'Completed' })).code, 400);
    assert.equal((await update({ status: 'Completed', version: 1 })).code, 200);
    assert.equal((await update({ status: 'Pending', version: 1 })).code, 409);
    const fresh = await read();
    assert.deepEqual(fresh.activities.map(r => [r.id, r.version, r.status]), [[records[0]._id, 2, 'Completed']]);
    assert.equal(fresh.activities[0].cowLabel, 'Daisy (C-1)');
    assert.ok(fresh.activities[0].completedAt);
    assert.equal(records[0].completedBy, 'admin');
    assert.equal(records[1].status, 'Pending');
    assert.equal(fresh.summary.completedActivities, 1);
});
