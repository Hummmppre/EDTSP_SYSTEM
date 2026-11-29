const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.resolve(__dirname, '../../frontend/js/assessment-assignments.js'), 'utf8');

function record(id, overrides = {}) {
  return {
    _id: id, user: { _id: id, firstName: id, lastName: 'Trainee' },
    assessmentTitle: 'Milking', subject: 'Dairy', assessmentType: 'Practical',
    totalScore: 10, status: 'Pending', remarks: '', dueDate: null,
    assessmentDate: '2026-11-28T12:00:00.000Z', createdAt: '2026-11-28T12:00:00.100Z',
    ...overrides,
  };
}

function fixture(editing = {}) {
  let focused;
  const nodes = new Map();
  const makeNode = (id) => ({
    id, children: [], handlers: {}, attributes: {}, value: '',
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    setAttribute(key, value) { this.attributes[key] = value; },
    removeAttribute(key) { delete this.attributes[key]; },
    addEventListener(name, handler) { this.handlers[name] = handler; },
    fire(name) { return this.handlers[name]({ preventDefault() {} }); },
    focus() { focused = this; },
    showModal() { this.open = true; },
    close() { this.open = false; },
  });
  const document = {
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, makeNode(id));
      return nodes.get(id);
    },
    createElement: makeNode,
  };
  const byId = document.getElementById;
  byId('assessmentStatusFilter').value = 'all';
  byId('assessmentType').options = [{ value: 'Practical', textContent: 'Practical assessment' }];
  const window = { EdtspDateField: {
    setValue(input, key) { input.value = key; },
    getValue(input) { return input.value; },
  } };
  class WestOfUtcDate extends Date {
    toLocaleDateString(locale, options) {
      return super.toLocaleDateString(locale, { timeZone: 'America/Los_Angeles', ...options });
    }
  }
  vm.runInNewContext(source, { document, window, Date: WestOfUtcDate });
  let rendered;
  const api = window.AssessmentAssignments;
  const view = api.mount({ ...editing, renderAssessmentTable(records) { rendered = Array.from(records, ({ _id }) => _id); } });
  return { ...api, byId, view, rendered: () => rendered, focused: () => focused };
}

function ids(groups) {
  return Array.from(groups, ({ records }) => Array.from(records, ({ _id }) => _id));
}

test('records display saved instructions instead of grading feedback', () => {
  const { byId, view } = fixture();
  view.update([record('a', { status: 'Graded', instructions: 'Read the brief.\nAnswer both questions.', remarks: 'Good work' })]);
  byId('assessmentCardGrid').children[0].fire('click');
  assert.equal(byId('assessmentInstructionsText').textContent, 'Read the brief.\nAnswer both questions.');
  assert.equal(byId('assessmentInstructions').hidden, false);
  byId('backToAssessments').fire('click');
  view.update([record('b', { status: 'Graded', remarks: 'Good work' })]);
  byId('assessmentCardGrid').children[0].fire('click');
  assert.equal(byId('assessmentInstructions').hidden, true);
});

test('shared assignment IDs are authoritative and never join legacy or other assignments', () => {
  const { groupAssessments } = fixture();
  assert.deepEqual(ids(groupAssessments([
    record('a', { assignmentId: 'one' }),
    record('b', { assignmentId: 'two' }),
    record('c', { assignmentId: 'one', status: 'Graded', remarks: 'Feedback', createdAt: null }),
    record('d'),
  ])), [['a', 'c'], ['b'], ['d']]);
});

test('historical grouping requires exact metadata, timestamps, and distinct known trainees', () => {
  const { groupAssessments } = fixture();
  assert.deepEqual(ids(groupAssessments([
    record('a'), record('b', { status: 'Completed' }),
    record('c', { createdAt: '2026-11-28T12:00:00.101Z' }),
    record('d', { assessmentDate: '2026-11-28T12:00:00.001Z' }),
    record('e', { dueDate: '2026-11-30T00:00:00.000Z' }),
    record('f', { remarks: 'Different saved remarks' }), record('g', { user: null }),
    record('h', { attachment: { fileId: 'brief' } }), record('i', { assessmentDate: null }),
  ])), [['a', 'b'], ['c'], ['d'], ['e'], ['f'], ['g'], ['h'], ['i']]);
  assert.deepEqual(ids(groupAssessments([record('a'), record('b'), record('c', { user: { _id: 'a' } })])), [
    ['a'], ['b'], ['c'],
  ]);
});

test('card filters match the same trainee, open the full cohort, and are restored on return', () => {
  const { byId, view, rendered, focused } = fixture();
  const grid = byId('assessmentCardGrid');
  const search = byId('assessmentSearch');
  const status = byId('assessmentStatusFilter');
  view.update([
    record('Alice', { assignmentId: 'one' }),
    record('Bob', { assignmentId: 'one', status: 'Graded' }),
    record('Cara', { assignmentId: 'two' }),
  ]);
  assert.equal(grid.children.length, 2);
  search.value = 'alice';
  status.value = 'Graded';
  status.fire('change');
  assert.equal(grid.children.length, 0);
  status.value = 'Pending';
  status.fire('change');
  assert.equal(grid.children.length, 1);
  assert.equal(grid.children[0].type, 'button');
  assert.equal(grid.children[0].children.length, 4);
  grid.children[0].fire('click');
  assert.deepEqual(rendered(), ['Alice', 'Bob']);
  assert.equal(grid.hidden, true);
  assert.equal(byId('assessmentOverviewHeader').hidden, true);
  assert.equal(byId('assessmentPageHeading').hidden, true);
  assert.equal(byId('assessmentSummary').hidden, true);
  assert.equal(focused(), byId('assessmentDetailTitle'));
  status.value = 'Graded';
  status.fire('change');
  assert.deepEqual(rendered(), ['Bob']);
  byId('backToAssessments').fire('click');
  assert.equal(search.value, 'alice');
  assert.equal(status.value, 'Pending');
  assert.equal(focused(), grid.children[0]);
});

test('cards and records keep the saved due day and show all represented statuses', () => {
  const { byId, view } = fixture();
  view.update([
    record('a', { assignmentId: 'one', dueDate: '2026-11-30T00:00:00.000Z' }),
    record('b', { assignmentId: 'one', status: 'Completed' }),
    record('c', { assignmentId: 'one', status: 'Graded' }),
    record('d', { assignmentId: 'two', status: 'Completed' }),
  ]);
  const [mixed, completed] = byId('assessmentCardGrid').children;
  assert.match(mixed.children[1].textContent, /Due Nov 30, 2026/);
  assert.equal(mixed.children[3].textContent, 'Mixed: 1 Pending · 1 Completed · 1 Graded');
  assert.equal(completed.children[3].textContent, '1 Completed');
  mixed.fire('click');
  assert.match(byId('assessmentDetailMeta').textContent, /^Assigned .+\nDue Nov 30, 2026\n10 possible points$/);
});

test('an open legacy cohort survives a grade change and shows an empty state after deletion', () => {
  const { byId, view, rendered } = fixture();
  view.update([record('a'), record('b')]);
  byId('assessmentCardGrid').children[0].fire('click');
  view.update([record('a', { status: 'Graded', remarks: 'Feedback' }), record('b'), record('c')]);
  assert.deepEqual(rendered(), ['a', 'b']);
  view.update([record('c')]);
  assert.equal(byId('assessmentCardGrid').hidden, true);
  assert.equal(byId('assessmentRecordsTable').hidden, true);
  assert.match(byId('assessmentEmpty').textContent, /No trainee records remain/);
  assert.equal(byId('editAssessmentBtn').hidden, true);
});

test('editing uses a current representative and refreshes the open cohort independently of record filters', async () => {
  const calls = [];
  const { byId, view, rendered } = fixture({
    async saveAssessmentDetails(id, details) { calls.push([id, { ...details }]); },
    async refreshAssessments() {
      view.update([record('b', { assignmentId: 'one', ...calls[0][1] }), record('c', { assignmentId: 'one', ...calls[0][1] })]);
    },
  });
  const cohort = [record('a', { assignmentId: 'one' }), record('b', { assignmentId: 'one', dueDate: '2026-11-30T00:00:00.000Z' })];
  view.update(cohort);
  byId('assessmentCardGrid').children[0].fire('click');
  view.update(cohort.slice(1));
  const search = byId('assessmentSearch');
  search.value = 'no matches';
  search.fire('input');
  assert.deepEqual(rendered(), []);
  byId('editAssessmentBtn').fire('click');
  assert.equal(byId('editAssessmentDueDate').value, '2026-11-30');

  byId('editAssessmentName').value = ' Revised milking ';
  byId('editAssessmentDueDate').value = '2026-12-01';
  await byId('editAssessmentForm').fire('submit');
  assert.deepEqual(calls, [['b', { assessmentTitle: 'Revised milking', assessmentType: 'Practical', dueDate: '2026-12-01' }]]);
  assert.equal(byId('assessmentDetailTitle').textContent, 'Revised milking records');
  assert.match(byId('assessmentDetailMeta').textContent, /Due Dec 01, 2026/);
  assert.equal(byId('editAssessmentDialog').open, false);
  assert.equal(search.value, 'no matches');
  assert.equal(byId('assessmentCardGrid').hidden, true);
});

test('multi-record legacy groups explain why shared editing is unavailable', () => {
  const { byId, view } = fixture();
  view.update([record('a'), record('b')]);
  byId('assessmentCardGrid').children[0].fire('click');
  view.update([record('b')]);
  assert.equal(byId('editAssessmentBtn').hidden, true);
  assert.equal(byId('assessmentEditNotice').hidden, false);
});

test('a single legacy record can clear its due date, and a failed save keeps the draft open', async () => {
  const { byId, view } = fixture({
    async saveAssessmentDetails(id, details) {
      assert.equal(id, 'a');
      assert.equal(details.dueDate, null);
      throw new Error('Save failed');
    },
  });
  view.update([record('a', { dueDate: '2026-11-30T00:00:00.000Z' })]);
  byId('assessmentCardGrid').children[0].fire('click');
  byId('editAssessmentBtn').fire('click');
  byId('editAssessmentDueDate').value = '';
  await byId('editAssessmentForm').fire('submit');
  assert.equal(byId('assessmentEditError').textContent, 'Save failed');
  assert.equal(byId('editAssessmentDialog').open, true);
  assert.equal(byId('editAssessmentDueDate').value, '');
  assert.equal(byId('saveAssessmentEdit').disabled, false);
});

test('edit rejects over 10 MiB and appends a file at the limit without replacing the original', async () => {
  const limit = 10 * 1024 * 1024;
  const attachment = { fileId: 'original', filename: 'Brief.pdf', contentType: 'application/pdf' };
  const extra = { fileId: 'first', filename: 'First.png', contentType: 'image/png' };
  const newest = { fileId: 'second', filename: 'Second.pdf', contentType: 'application/pdf' };
  const records = [record('a', { assignmentId: 'one', attachment, additionalAttachments: [extra] }),
    record('b', { assignmentId: 'one', attachment, additionalAttachments: [extra] })];
  const calls = [];
  const opened = [];
  const { byId, view, focused } = fixture({
    viewAssessmentAttachment(record, button, kind, label, fileId) { opened.push([record._id, kind, label.textContent, fileId]); },
    async saveAssessmentDetails(id, details, file) { calls.push([id, details.dueDate, file]); },
    async refreshAssessments() { view.update(records.map((record) => ({ ...record, additionalAttachments: [extra, newest] }))); },
  });
  view.update(records);
  byId('assessmentCardGrid').children[0].fire('click');
  byId('editAssessmentBtn').fire('click');
  const picker = byId('editAssessmentAttachment');
  picker.files = [{ size: limit + 1 }];
  await byId('editAssessmentForm').fire('submit');
  assert.deepEqual(calls, []);
  assert.equal(focused(), picker);
  assert.match(byId('assessmentEditError').textContent, /10 MB/);
  const file = { name: newest.filename, size: limit };
  picker.files = [file];
  picker.value = file.name;
  await byId('editAssessmentForm').fire('submit');
  assert.deepEqual(calls, [['a', null, file]]);
  assert.equal(picker.value, '');
  assert.equal(byId('assessmentBriefName').textContent, 'Brief.pdf');
  const list = byId('assessmentAdditionalAttachments');
  assert.deepEqual(Array.from(list.children, (button) => button.title), ['First.png', 'Second.pdf']);
  byId('viewAssessmentBrief').fire('click');
  list.children[1].fire('click');
  assert.deepEqual(opened, [['a', 'brief', 'Brief.pdf', undefined], ['a', 'brief', 'Second.pdf', 'second']]);
});

test('additional-only attachments show in the card and clear on return', () => {
  const { byId, view } = fixture({ viewAssessmentAttachment() {} });
  view.update([record('a', { additionalAttachments: [{ fileId: 'new', filename: 'New.pdf' }] })]);
  byId('assessmentCardGrid').children[0].fire('click');
  assert.equal(byId('assessmentAttachments').hidden, false);
  assert.equal(byId('viewAssessmentBrief').hidden, true);
  assert.equal(byId('assessmentAdditionalAttachments').children.length, 1);
  byId('backToAssessments').fire('click');
  assert.equal(byId('assessmentAttachments').hidden, true);
  assert.equal(byId('assessmentAdditionalAttachments').children.length, 0);
});
