const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readExpectedVersion, versionFilter } = require('../lib/versioning');

test('missing or malformed preconditions cannot produce an unrestricted write filter', () => {
    for (const version of [undefined, null, '', ' ', -1, false, [], {}, '1e2', 1.5, Number.MAX_SAFE_INTEGER + 1]) {
        const parsed = readExpectedVersion({ version });
        assert.equal(parsed.invalid, true);
        assert.throws(() => versionFilter(parsed.value), TypeError);
    }
});

test('JSON and multipart counters select the version the client read', () => {
    for (const version of [2, '2']) {
        const parsed = readExpectedVersion({ version });
        assert.deepEqual(parsed, { provided: true, value: 2, invalid: false });
        assert.deepEqual(versionFilter(parsed.value), { __v: 2 });
    }
    assert.deepEqual(versionFilter(0), { $or: [{ __v: 0 }, { __v: { $exists: false } }] });
});
