const { test } = require('node:test');
const assert = require('node:assert/strict');
const App = require('../models/TrainingApplication');
const Batch = require('../models/Batch');
const Profile = require('../models/TraineeProfile');
const admin = require('../controllers/applicationAdminController');
const trainee = require('../controllers/applicationController');
const id = '507f191e810c19729de860ea';
const owner = { _id: id, user: id };
const handlers = [admin.decideApplication, admin.deleteApplication, trainee.withdrawApplication, trainee.uploadApplicationDocument, trainee.deleteApplicationDocument];
async function request(handler, body) {
    const res = { code: 200, status(code) { this.code = code; return this; }, json(payload) { this.payload = payload; return this; } };
    await handler({ params: { id, type: 'cv', fileId: id }, user: { id }, body }, res);
    return res;
}

test('all application mutations reject absent and malformed versions before writing', async () => {
    for (const handler of handlers) for (const version of [undefined, -1, false, '1.1']) {
        assert.equal((await request(handler, { version, decision: 'Approved' })).code, 400);
    }
});

test('stale trainee document and withdrawal requests stop before side effects', async t => {
    t.mock.method(App, 'findOne', filter => { assert.deepEqual(filter, owner); return { ...owner, __v: 4, status: 'Submitted' }; });
    const write = t.mock.method(App, 'findOneAndUpdate', () => assert.fail('unexpected write'));
    for (const handler of handlers.slice(2)) {
        const res = await request(handler, { version: 3 });
        assert.equal(res.code, 409); assert.equal(res.payload.code, 'VERSION_CONFLICT');
    }
    assert.equal(write.mock.callCount(), 0);
});

test('withdrawal CAS includes the owner, open state, and legacy version-zero guard', async t => {
    t.mock.method(App, 'findOne', () => ({ ...owner, status: 'Submitted' }));
    t.mock.method(App, 'findOneAndUpdate', (filter, update) => {
        assert.deepEqual(filter, { ...owner, status: { $in: ['Submitted', 'Under review'] }, $or: [{ __v: 0 }, { __v: { $exists: false } }] });
        assert.deepEqual(update.$inc, { __v: 1 }); assert.equal(update.$set.openApplication, false);
        return new App({ ...owner, ...update.$set, __v: 1 });
    });
    const result = await request(trainee.withdrawApplication, { version: '0' });
    assert.equal(result.code, 200); assert.equal(result.payload.application.toJSON().version, 1);
});

test('losing decisions and deletes cannot touch slots or enrollment', async t => {
    const session = {};
    t.mock.method(App.db, 'transaction', fn => fn(session));
    t.mock.method(App, 'findOneAndUpdate', (filter, update, opts) => {
        assert.equal(filter.__v, 7); assert.equal(opts.session, session); assert.equal(update.$inc.__v, 1);
        return { populate() { return { populate: () => null }; } };
    });
    t.mock.method(App, 'findOneAndDelete', (filter, opts) => { assert.deepEqual(filter, { _id: id, __v: 7 }); assert.equal(opts.session, session); return null; });
    t.mock.method(App, 'findOne', () => ({ select: () => ({ __v: 8 }) }));
    t.mock.method(Batch, 'findOneAndUpdate', () => assert.fail('unexpected slot claim'));
    t.mock.method(Profile, 'findOneAndUpdate', () => assert.fail('unexpected enrollment change'));
    for (const handler of handlers.slice(0, 2)) {
        const res = await request(handler, { version: 7, decision: 'Approved' });
        assert.equal(res.code, 409); assert.equal(res.payload.currentVersion, 8);
    }
});
