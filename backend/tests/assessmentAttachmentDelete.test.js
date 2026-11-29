const assert = require('node:assert/strict');
const { test } = require('node:test');
const Assessment = require('../models/Assessment');
const { deleteAssessmentAttachment } = require('../controllers/assessmentAdminController');
const { protect, adminOnly } = require('../middleware/authMiddleware');
const { apiWriteLimiter } = require('../middleware/rateLimiters');
const router = require('../routes/assessmentRoutes');
const id = '507f191e810c19729de860ea', other = '507f191e810c19729de860eb', fileId = '507f191e810c19729de860ec';
const query = value => ({ select: () => ({ lean: async () => value }) });
const snapshot = [{ id, version: 5 }, { id: other, version: 2 }];
function request(params = {}, cohort = snapshot) {
    return deleteAssessmentAttachment({ params: { id, fileId, ...params }, body: { cohort } }, {
        status(code) { this.code = code; return this; }, json(body) { return { status: this.code, ...body }; }
    });
}
test('brief DELETE is rate-limited and admin-only', () => {
    const layer = router.stack.find(({ route }) => route?.path === '/:id/attachment/:fileId' && route.methods.delete);
    assert.deepEqual(layer.route.stack.map(entry => entry.handle), [apiWriteLimiter, protect, adminOnly, deleteAssessmentAttachment]);
});
test('original and appended references are removed with one guarded increment per member', async t => {
    const session = {};
    t.mock.method(Assessment.db, 'transaction', fn => fn(session));
    let record = { _id: id, __v: 5, assignmentId: other, attachment: { fileId }, additionalAttachments: [{ fileId }] };
    t.mock.method(Assessment, 'findById', () => query(record));
    t.mock.method(Assessment, 'find', () => query([record, { _id: other, __v: 2, submissionAttachment: { fileId } }]));
    let matchedCount = 2;
    const update = t.mock.method(Assessment, 'bulkWrite', async () => ({ matchedCount }));
    assert.equal((await request({ id: 'bad' })).status, 404);
    assert.equal((await request({ fileId: 'bad' })).status, 400);
    assert.equal((await request({}, snapshot.slice(0, 1))).status, 409);
    assert.equal(update.mock.callCount(), 0);
    const result = await request({ fileId: fileId.toUpperCase() });
    assert.equal(result.status, 200);
    assert.deepEqual(result.cohort, [{ id, version: 6 }, { id: other, version: 3 }]);
    assert.deepEqual(update.mock.calls[0].arguments, [[
        { updateOne: { filter: { _id: id, __v: 5 }, update: { $inc: { __v: 1 }, $unset: { attachment: '' }, $pull: { additionalAttachments: { fileId } } } } },
        { updateOne: { filter: { _id: other, __v: 2 }, update: { $inc: { __v: 1 } } } }
    ], { session }]);
    matchedCount = 1;
    assert.equal((await request()).status, 409);
    record = { _id: id, __v: 5, additionalAttachments: [{ fileId }] };
    assert.equal((await request({}, snapshot.slice(0, 1))).status, 200);
    record = { _id: id, __v: 5, submissionAttachment: { fileId } };
    assert.equal((await request({}, snapshot.slice(0, 1))).status, 404);
    record = null;
    assert.equal((await request()).status, 404);
});
