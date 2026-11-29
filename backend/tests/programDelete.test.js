const { test } = require("node:test");
const assert = require("node:assert/strict");
const Program = require("../models/Program");
const references = [require("../models/Batch"), require("../models/Payment"), require("../models/TrainingApplication")];
const realtime = require("../lib/realtime");
const { deleteProgram } = require("../controllers/programController");
const id = "507f191e810c19729de860ea";

test("only unused programs are deleted and refresh selectors", async t => {
    const session = {};
    t.mock.method(Program.db, "transaction", fn => fn(session));
    let linkedModel;
    let deletedCount = 1;
    for (const model of references) {
        t.mock.method(model, "exists", query => ({ session(s) {
            assert.equal(s, session);
            if (model === references[0] && !query.filledCount) {
                assert.deepEqual(query, { program: id });
                return null;
            }
            assert.deepEqual(query, model === references[0]
                ? { program: id, filledCount: { $gt: 0 } } : { program: id });
            return model === linkedModel ? { _id: id } : null;
        } }));
    }
    t.mock.method(Program, "findOne", () => ({ session: () => deletedCount ? { __v: 4 } : null }));
    const removeBatches = t.mock.method(references[0], "deleteMany", async query => {
        assert.deepEqual(query, { program: id });
        return { deletedCount: 1 };
    });
    const remove = t.mock.method(Program, "deleteOne", async (filter, options) => {
        assert.deepEqual(filter, { _id: id, __v: 4 });
        assert.equal(options.session, session);
        return { deletedCount };
    });
    const notify = t.mock.method(realtime, "notifyProgramDeleted", () => {});
    async function status(target = id, version = 4) {
        const res = { code: 200, status(code) { this.code = code; return this; }, json() {} };
        await deleteProgram({ params: { id: target }, body: { version } }, res);
        return res.code;
    }
    assert.equal(await status("invalid"), 400);
    assert.equal(await status(id, null), 400);
    assert.equal(await status(id, 3), 409);
    for (const model of references) {
        linkedModel = model;
        assert.equal(await status(), 409);
    }
    assert.equal(remove.mock.callCount(), 0);
    assert.equal(removeBatches.mock.callCount(), 0);
    linkedModel = null;
    assert.equal(await status(), 200);
    assert.equal(removeBatches.mock.callCount(), 1);
    assert.equal(notify.mock.callCount(), 1);
    deletedCount = 0;
    assert.equal(await status(), 404);
    assert.equal(notify.mock.callCount(), 1);
});
