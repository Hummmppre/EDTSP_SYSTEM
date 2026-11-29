const { test } = require('node:test');
const assert = require('node:assert/strict');
const Batch = require('../models/Batch');
const TrainingApplication = require('../models/TrainingApplication');
const realtime = require('../lib/realtime');
const { deleteBatch } = require('../controllers/programController');

const id = '507f191e810c19729de860ea';

test('batch deletion protects linked applications and occupied batches', async t => {
    const session = {};
    t.mock.method(Batch.db, 'transaction', fn => fn(session));
    let application = true;
    let deletedCount = 0;
    let present = true;
    t.mock.method(TrainingApplication, 'exists', query => ({ session(s) {
        assert.equal(s, session);
        assert.deepEqual(query, { batch: id });
        return application;
    } }));
    t.mock.method(Batch, 'findById', () => ({ session: () => present ? { __v: 2, filledCount: deletedCount ? 0 : 1 } : null }));
    const remove = t.mock.method(Batch, 'deleteOne', async filter => {
        assert.deepEqual(filter, { _id: id, filledCount: 0, __v: 2 });
        return { deletedCount };
    });
    const notify = t.mock.method(realtime, 'notifyBatchDeleted', () => {});
    async function request(target = id, version = 2) {
        const res = { code: 200, status(code) { this.code = code; return this; }, json() {} };
        await deleteBatch({ params: { id: target }, body: { version } }, res);
        return res.code;
    }
    assert.equal(await request('invalid'), 400);
    assert.equal(await request(id, null), 400);
    assert.equal(await request(id, 1), 409);
    deletedCount = 1;
    assert.equal(await request(), 409);
    assert.equal(remove.mock.callCount(), 0);
    application = false;
    deletedCount = 0;
    assert.equal(await request(), 409);
    present = false;
    assert.equal(await request(), 404);
    assert.equal(notify.mock.callCount(), 0);
    present = true;
    deletedCount = 1;
    assert.equal(await request(), 200);
    assert.equal(notify.mock.callCount(), 1);
});
