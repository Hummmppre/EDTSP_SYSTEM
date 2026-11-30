const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const User = require('../models/User');
const Payment = require('../models/Payment');
const Profile = require('../models/TraineeProfile');
const uploads = require('../lib/avatarUpload');
const admin = require('../controllers/adminProfileController');
const trainee = require('../controllers/traineeController');
const roster = require('../controllers/traineeAdminController');
const payments = require('../controllers/paymentAdminController');
const cows = require('../controllers/cowAdminController');
const id = '507f191e810c19729de860ea';
function req(body = {}) { return { body, user: { id }, params: { userId: id, paymentId: id, cowId: id } }; }
function res() { return { code: 200, status(n) { this.code = n; return this; }, json(payload) { this.payload = payload; } }; }
const selected = value => ({ select: () => ({ lean: async () => value }) });

test('editable endpoints reject missing versions', async t => {
    t.mock.method(User, 'findById', async () => ({ role: 'trainee', _id: id }));
    for (const handler of [admin.updateAdminProfile, admin.changeAdminPassword, admin.uploadAdminAvatar,
        trainee.uploadMyAvatar, trainee.updateMyProfile, roster.deleteTrainee, roster.updateTrainee,
        payments.deletePayment, payments.updatePayment, cows.updateCow]) {
        const response = res();
        await handler(req(), response);
        assert.equal(response.code, 400, handler.name);
        assert.match(response.payload.message, /version/i);
    }
});

for (const [handler, model, identity] of [[admin.uploadAdminAvatar, User, { _id: id, role: 'admin' }],
    [trainee.uploadMyAvatar, Profile, { user: id }]]) {
    test(handler.name + ' removes only the losing upload or superseded avatar', async t => {
        const request = req({ version: '4' });
        request.file = { buffer: Buffer.from('89504e470000000000000000', 'hex'), size: 12 };
        t.mock.method(uploads, 'storeAvatar', async () => ({ key: 'upload', url: 'https://example.test/upload' }));
        const deleted = [];
        t.mock.method(uploads, 'deleteAvatarFile', async file => deleted.push(file));
        let previous = null;
        t.mock.method(model, 'findOneAndUpdate', async (filter, update) => {
            assert.deepEqual(filter, { ...identity, __v: 4 });
            assert.equal(update.$inc.__v, 1);
            assert.equal(update.$set.avatar.fileId, 'upload');
            return previous;
        });
        t.mock.method(model, 'findOne', () => selected({ __v: 5 }));
        const stale = res();
        await handler(request, stale);
        assert.equal(stale.code, 409);
        assert.equal(stale.payload.currentVersion, 5);
        assert.deepEqual(deleted, ['upload']);
        previous = { avatar: { fileId: 'old' } };
        const ok = res();
        await handler(request, ok);
        assert.equal(ok.payload.version, 5);
        assert.deepEqual(deleted, ['upload', 'old']);
    });
}

test('stale payment delete reports current version, absent payment returns 404', async t => {
    t.mock.method(Payment, 'findOneAndDelete', async filter => {
        assert.deepEqual(filter, { _id: id, __v: 7 }); return null;
    });
    let current = { __v: 8 };
    t.mock.method(Payment, 'findById', () => selected(current));
    const stale = res(); await payments.deletePayment(req({ version: 7 }), stale);
    assert.equal(stale.code, 409);
    assert.equal(stale.payload.currentVersion, 8);
    current = null;
    const missing = res(); await payments.deletePayment(req({ version: 7 }), missing);
    assert.equal(missing.code, 404);
});

test('stale trainee delete does not cascade', async t => {
    const session = {};
    t.mock.method(mongoose.connection, 'transaction', async fn => fn(session));
    t.mock.method(User, 'findById', async () => ({ _id: id, role: 'trainee' }));
    t.mock.method(User, 'exists', () => ({ session: async () => true }));
    t.mock.method(Profile, 'findOne', () => ({ session: async () => ({ __v: 9 }) }));
    const remove = t.mock.method(Profile, 'deleteOne', async () => {});
    const response = res(); await roster.deleteTrainee(req({ version: 8 }), response);
    assert.equal(response.code, 409);
    assert.equal(response.payload.currentVersion, 9);
    assert.equal(remove.mock.callCount(), 0);
});

test('trainee delete preserves ledger blockers; successful cascades share the CAS session', async t => {
    const session = {};
    const inSession = value => ({ session: async actual => { assert.equal(actual, session); return value; } });
    t.mock.method(mongoose.connection, 'transaction', async fn => fn(session));
    t.mock.method(User, 'findById', async () => ({ _id: id, role: 'trainee' }));
    t.mock.method(User, 'exists', () => inSession(true));
    t.mock.method(Profile, 'findOne', () => inSession({ __v: 4 }));
    let count = 1;
    t.mock.method(Payment, 'countDocuments', () => inSession(count));
    t.mock.method(require('../models/TrainingApplication'), 'countDocuments', () => inSession(0));
    const remove = t.mock.method(Profile, 'deleteOne', async (query, opts) => {
        assert.deepEqual(query, { user: id, __v: 4 }); assert.equal(opts.session, session);
        return { deletedCount: 1 };
    });
    const cascade = [ [User, 'deleteOne'], [require('../models/Cow'), 'updateMany'],
        [require('../models/MaintenanceActivity'), 'updateMany'], [require('../models/Assessment'), 'deleteMany']
    ].map(([model, method]) => t.mock.method(model, method, async (...args) => {
        assert.equal(args.at(-1).session, session);
        if (method === 'updateMany') assert.equal(args[1].$inc.__v, 1);
    }));
    const blocked = res(); await roster.deleteTrainee(req({ version: 4 }), blocked);
    assert.equal(blocked.code, 409); assert.equal(remove.mock.callCount(), 0);
    assert.ok(cascade.every(fn => fn.mock.callCount() === 0));
    count = 0;
    const ok = res(); await roster.deleteTrainee(req({ version: 4 }), ok);
    assert.equal(ok.payload.success, true); assert.equal(remove.mock.callCount(), 1);
    assert.ok(cascade.every(fn => fn.mock.callCount() === 1));
});
