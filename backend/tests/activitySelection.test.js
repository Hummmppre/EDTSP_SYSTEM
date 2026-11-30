const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseSelection } = require('../lib/activitySelection');
const a = 'a'.repeat(24), b = 'b'.repeat(24), x = 'c'.repeat(24), y = 'd'.repeat(24);
const selection = { requestId: '0'.repeat(32), cowIds: [a,b], traineeIds: [x,y], excludedPairs: [] };
function fixture(ineligible) {
    const records = new Map(); let events = 0;
    const models = {
        mongoose: { Types: { ObjectId: { isValid: id => /^[a-f\d]{24}$/i.test(id) } } },
        '../models/Cow': { find: async q => [{_id:a,assignedTrainee:x},{_id:b}].filter(c => q._id.$in.includes(c._id)) },
        '../lib/activitySelection': { parseSelection },
        '../lib/cowMaintenance': { activityRow: doc => ({ cow: doc.cow, trainee: doc.assignedTrainee }) },
        '../lib/traineeEligibility': { checkTraineeEligibility: async id => ({ eligible:id !== ineligible, trainee:{_id:id} }), NOT_ASSIGNABLE_MESSAGE:'ineligible' },
        '../lib/googleCalendar': { createEventForActivity: async () => ({ id: ++events }) },
        '../models/MaintenanceActivity': {
            create: async doc => {
                const id = doc._id || records.size + 1;
                if (records.has(id)) throw Object.assign(new Error(), {code:11000});
                records.set(id, Object.assign(doc, {populate:async()=>{},save:async()=>{}})); return doc;
            }, findById: id => ({populate:()=>({populate:async()=>records.get(id)})})
        }
    };
    const mod = { exports:{} };
    new Function('require','module',fs.readFileSync(path.join(__dirname,'../controllers/cowAdminController.js'),'utf8'))(id => id.startsWith('node:') ? require(id) : models[id] || {}, mod);
    async function submit(payload) {
        const req = { user:{id:'admin',role:'admin'}, body:{type:'Feeding', description:'Morning', scheduledFor:'2026-12-01T09:00Z', ...payload} };
        const res = {status(code){this.code=code;return this},json(body){this.body=body}};
        await mod.exports.createActivity(req,res); return res;
    }
    return {submit,records,events:()=>events};
}
test('all combinations except explicitly removed pairs, one write and calendar call per pair even on concurrent retry', async () => {
    const f = fixture(); const s = {...selection,cowIds:[a,a.toUpperCase(),b],traineeIds:[x,y,x],excludedPairs:[{cowId:a,traineeId:y},{cowId:b,traineeId:x}]};
    const results = await Promise.all([f.submit({selection:s}),f.submit({selection:s})]);
    for (const res of results) {assert.equal(res.code,201);assert.deepEqual(res.body.activities,[{cow:a,trainee:x},{cow:b,trainee:y}]);}
    assert.equal(f.records.size,2); assert.equal(f.events(),2);
});
test('invalid, unknown, ambiguous, empty and ineligible selections fail before writing',async()=>{
    const f=fixture(y);
    for(const input of [{selection},{selection:{...selection,cowIds:[y]}},{selection:{...selection,traineeIds:[null]}},{selection:{...selection,cowIds:[]}},{selection:{...selection,excludedPairs:[{cowId:x,traineeId:y}]}},{selection:{...selection,cowIds:[a],traineeIds:[x],excludedPairs:[{cowId:a,traineeId:x}]}},{selection,cowId:b}]) {
        assert.ok([400,404].includes((await f.submit(input)).code)); assert.equal(f.records.size,0);
    }
});
test('new owner fallback validates eligibility; legacy scalar, cross-product and owner fallback stay compatible',async()=>{
    const f=fixture(x);
    assert.equal((await f.submit({selection:{...selection,traineeIds:[]}})).code,400);
    assert.equal((await f.submit({cowId:a})).body.activity.trainee,x);
    assert.equal((await f.submit({cowId:b})).body.activity.trainee,null);
    assert.equal((await f.submit({cowId:b,assignedTrainee:y})).body.activity.trainee,y);
    assert.equal((await fixture().submit({cowIds:[a,b],assignedTraineeIds:[x,y]})).body.count,4);
});
