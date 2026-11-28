const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function section(file, start, end) {
    const text = readFileSync(path.join(__dirname, '../../frontend/js', file), 'utf8');
    const from = text.indexOf(start);
    const to = text.indexOf(end, from);
    assert.ok(from >= 0 && to > from);
    return text.slice(from, to);
}

function select() {
    return {
        value: '', options: [], disabled: false,
        set innerHTML(html) {
            this.value = '';
            this.options = html ? [{ value: '' }] : [];
        },
        append(option) { this.options.push(option); },
        appendChild(option) { this.append(option); }
    };
}

const fresh = { _id: 'new', name: 'New program', status: 'Open', batches: [] };
const fullBatch = { _id: 'batch', label: 'First batch', slotCapacity: 1, filledCount: 1 };

test('apply lists open programs and explains no batches separately from full batches', () => {
    const elements = { program: select(), batch: select(), programHint: {} };
    const source = section('apply.js', '  function listedPrograms()', '  function renderProgramCards()') +
        section('apply.js', '  function renderProgramOptions()', '    if (preferredBatchId)') + '\n}';
    const ui = vm.runInNewContext(source + '\n({ renderProgramOptions, fillBatchOptions })', {
        elements, state: { programs: [fresh, { ...fresh, _id: 'full', batches: [fullBatch] }] },
        document: { createElement: () => ({}) }
    });
    ui.renderProgramOptions();
    assert.deepEqual(elements.program.options.map(option => option.value), ['', 'new', 'full']);
    ui.fillBatchOptions('new');
    assert.equal(elements.batch.disabled, true);
    assert.match(elements.programHint.textContent, /No open batches yet/);
    ui.fillBatchOptions('full');
    assert.equal(elements.batch.options[1].disabled, true);
    assert.match(elements.programHint.textContent, /All batches are full/);
});

for (const kind of ['assessment', 'payment']) {
    test(`${kind} refresh lists open programs without eligible trainees and restores valid selections`, async () => {
        const program = select(), batch = select(), trainee = select();
        const messages = [];
        const traineeSelection = { querySelectorAll: () => [], appendChild: note => messages.push(note.textContent) };
        const controls = { traineeSelection, paymentProgram: program, paymentBatch: batch, paymentTrainee: trainee };
        const document = { getElementById: id => controls[id], createElement: () => ({ dataset: {} }) };
        let programs = [fresh, { ...fresh, _id: 'closed', status: 'Closed' }];
        const fetch = async url => ({ ok: true, json: async () => url.endsWith('/programs')
            ? { success: true, programs } : { success: true, trainees: [] } });
        const context = { document, fetch, console, programSelect: program, batchSelect: batch,
            modal: { querySelectorAll: () => [] }, selectAll: {}, localStorage: { getItem: () => 'token' },
            authHeaders: () => ({}), PAYMENT_TRAINEES_API_URL: '/payments/trainees',
            assignableAccountIds: new Set(), traineeBalanceById: new Map() };
        const assessment = kind === 'assessment';
        const source = assessment
            ? section('admin-assessments.js', '  const assignableTrainees = [];', '  // GRADING MODAL')
            : section('admin-payments.js', '    let openPrograms = [];', '    realtime?.onProgramOptionsInvalidated');
        const ui = vm.runInNewContext(source + `\n({ refresh: ${assessment ? 'loadTrainees' : 'loadAssignableTrainees'}, fillBatchOptions, checkBatch: ${assessment ? 'renderTraineeChoices' : 'populateTraineeOptions'} })`, context);
        await ui.refresh({ background: true });
        assert.deepEqual(program.options.map(option => option.value), ['', 'new']);
        program.value = 'new';
        ui.fillBatchOptions();
        assert.equal(batch.disabled, true);
        assert.match(assessment ? messages.at(-1) : trainee.options[0].textContent, /Add a batch/);

        programs = [{ ...fresh, batches: [fullBatch] }];
        await ui.refresh({ background: true });
        assert.equal(program.value, 'new');
        assert.equal(batch.disabled, false);
        assert.deepEqual(batch.options.map(option => option.value), ['', 'batch']);
        batch.value = 'batch';
        ui.checkBatch();
        assert.match(assessment ? messages.at(-1) : trainee.options[0].textContent, /No eligible trainees/);
        if (!assessment) assert.equal(trainee.disabled, true);
    });
}
