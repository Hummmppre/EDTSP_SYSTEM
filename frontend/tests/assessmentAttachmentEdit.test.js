const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../js/assessment-assignments.js'), 'utf8');

function setup({ confirm = true, remove = async () => {}, save = async () => {} } = {}) {
  const nodes = new Map();
  const requests = [];
  const confirmations = [];
  const makeNode = (id) => ({
    id, children: [], value: '', handlers: {},
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    addEventListener(type, handler) { this.handlers[type] = handler; },
    fire(type = 'click') { return this.handlers[type]({ preventDefault() {} }); },
    setAttribute() {}, removeAttribute() {}, focus() {},
    showModal() { this.open = true; }, close() { this.open = false; },
  });
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, makeNode(id));
    return nodes.get(id);
  }
  node('assessmentStatusFilter').value = 'all';
  node('assessmentType').options = [{ value: 'Practical', textContent: 'Practical' }];
  const window = {
    EdtspDateField: { setValue(input, value) { input.value = value; }, getValue(input) { return input.value; } },
    EDTSP: { async confirmDestructive(options) { confirmations.push(options); return confirm; } },
  };
  vm.runInNewContext(source, { window, document: { getElementById: node, createElement: makeNode } });
  const view = window.AssessmentAssignments.mount({
    renderAssessmentTable() {}, viewAssessmentAttachment() {},
    saveAssessmentDetails: save, async refreshAssessments() {},
    async deleteAssessmentAttachment(id, fileId, cohort) {
      requests.push([id, fileId, JSON.parse(JSON.stringify(cohort))]); await remove();
      return cohort.map(m => ({ ...m, version: m.version + 1 }));
    },
  });
  const shared = {
    assignmentId: 'shared', assessmentTitle: 'Original', assessmentType: 'Practical', subject: 'Dairy', totalScore: 10,
    attachment: { fileId: 'primary', filename: 'Brief.pdf' },
    additionalAttachments: [{ fileId: 'extra', filename: 'Notes.png' }],
  };
  view.update([{ ...shared, _id: 'first', version: 2 }, { ...shared, _id: 'second', version: 0 }]);
  node('assessmentCardGrid').children[0].fire();
  node('editAssessmentBtn').fire();
  const rows = () => node('editAssessmentFiles').children;
  return { node, requests, confirmations, rows, names: () => rows().map((row) => row.children[0].textContent) };
}

test('confirmed removal updates both views, deduplicates shared files, and preserves the draft and selected upload for Save', async () => {
  const saves = [];
  const { node, requests, confirmations, rows, names } = setup({ save: async (...args) => saves.push(args) });
  assert.deepEqual(names(), ['Brief.pdf', 'Notes.png']);
  const upload = { name: 'Draft.pdf', size: 10 };
  node('editAssessmentName').value = 'Draft title';

  node('editAssessmentDueDate').value = '2026-12-02';
  node('editAssessmentAttachment').files = [upload];
  await rows()[0].children[1].fire();
  assert.deepEqual(requests, [['first', 'primary', [{ id: 'first', version: 2 }, { id: 'second', version: 0 }]]]);
  assert.match(confirmations[0].message, /immediately/);
  assert.equal(node('editAssessmentDialog').open, true);
  assert.equal(node('viewAssessmentBrief').hidden, true);
  assert.equal(node('assessmentAdditionalAttachments').children.length, 1);
  assert.deepEqual(names(), ['Notes.png']);
  await rows()[0].children[1].fire();
  assert.deepEqual(requests[1], ['first', 'extra', [{ id: 'first', version: 3 }, { id: 'second', version: 1 }]]);
  assert.equal(node('assessmentAttachments').hidden, true);
  assert.equal(node('editAssessmentNoFiles').hidden, false);
  assert.equal(saves.length, 0);
  await node('editAssessmentForm').fire('submit');
  assert.equal(saves[0][0], 'first');
  assert.deepEqual({ ...saves[0][1] }, { assessmentTitle: 'Draft title', dueDate: '2026-12-02', assessmentType: 'Practical' });
  assert.equal(saves[0][2], upload);
  assert.deepEqual(JSON.parse(JSON.stringify(saves[0][3])), [{ id: 'first', version: 4 }, { id: 'second', version: 2 }]);
});

test('canceling confirmation or closing the editor without confirming does not delete anything', async () => {
  const { node, requests, rows, names } = setup({ confirm: false });
  await rows()[0].children[1].fire();
  assert.deepEqual(names(), ['Brief.pdf', 'Notes.png']);
  node('cancelAssessmentEdit').fire();
  assert.equal(node('editAssessmentDialog').open, false);
  assert.equal(node('viewAssessmentBrief').hidden, false);
  assert.deepEqual(requests, []);
});

test('failed removal leaves both views intact and closing after a successful retry does not restore the file', async () => {
  let attempts = 0;
  const { node, requests, rows, names } = setup({ remove: async () => { if (++attempts === 1) throw new Error('Try again'); } });
  await rows()[1].children[1].fire();
  assert.equal(node('assessmentEditError').textContent, 'Try again');
  assert.deepEqual(names(), ['Brief.pdf', 'Notes.png']);
  assert.equal(node('assessmentAdditionalAttachments').children.length, 1);
  await rows()[1].children[1].fire();
  node('cancelAssessmentEdit').fire();
  assert.equal(node('assessmentAdditionalAttachments').children.length, 0);
  node('editAssessmentBtn').fire();
  assert.deepEqual(names(), ['Brief.pdf']);
  assert.equal(requests.length, 2);
});
