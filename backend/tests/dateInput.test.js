const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function fixture() {
  const control = () => ({
    dataset: {}, value: '', defaultValue: '', validity: {}, attrs: {}, handlers: {}, children: [],
    append(...nodes) { this.children.push(...nodes); },
    getAttribute(name) { return this.attrs[name] ?? null; },
    setAttribute(name, value) { this.attrs[name] = value; },
    hasAttribute(name) { return name in this.attrs; },
    addEventListener(type, fn) { this.handlers[type] = fn; },
    setCustomValidity(message) { this.validity.customError = Boolean(message); },
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
    dispatchEvent(event) { this.handlers[event.type]?.(event); },
    focus() { this.focused = true; }
  });
  const input = control();
  let wrapper;
  input.parentNode = { insertBefore(node) { wrapper = node; } };
  const window = { setFieldError(target, message) { target.error = message; } };
  const document = {
    querySelectorAll: () => [input], createElement: control,
    addEventListener(type, handler, capture) { assert.equal(capture, true); this.submit = handler; }
  };
  vm.runInNewContext(source, { window, document, MutationObserver: class { observe() {} }, Event });
  return { input, picker: wrapper.children[0].children[2], api: window.EdtspDateField, submit: document.submit };
}

const source = fs.readFileSync(path.resolve(__dirname, '../../frontend/js/date-input.js'), 'utf8');
const window = {};
const document = { querySelectorAll: () => [], addEventListener() {} };
vm.runInNewContext(source, { window, document });
const { parse, effectiveMax } = window.EdtspDateField;

test('normalizes complete local calendar dates and preserves optional blanks', () => {
  for (const input of ['2024-2-29', '02/29/2024', 'Feb 29, 2024', '29 February 2024']) {
    assert.equal(parse(input).value, '2024-02-29', input);
  }
  assert.equal(parse(' ').value, '');
});

test('caps only historical fields at the local day and keeps stricter bounds', () => {
  const now = new Date(2026, 10, 28);
  assert.equal(effectiveMax('', true, now), '2026-11-28');
  assert.equal(effectiveMax('2026-12-31', true, now), '2026-11-28');
  assert.equal(effectiveMax('2026-10-01', true, now), '2026-10-01');
  assert.equal(effectiveMax('', false, now), '');
});

test('masks numeric typing and paste, rejects nonnumeric input and supports deletion', () => {
  const { input, api } = fixture();
  assert.equal(input.value, 'MM/DD/YYYY');
  input.handlers.focus();
  for (const digit of '11282026') {
    if (digit === '2' && input.selectionStart === 3) assert.equal(input.value, '11/DD/YYYY');
    input.handlers.beforeinput({ cancelable: true, inputType: 'insertText', data: digit, preventDefault() {} });
    if (input.value === '11/DD/YYYY') assert.equal(input.selectionStart, 3);
  }
  assert.equal(input.value, '11/28/2026');
  assert.equal(api.getValue(input), '2026-11-28');
  input.handlers.beforeinput({ data: 'A', preventDefault() { this.blocked = true; } });
  const paste = { clipboardData: { getData: () => 'abc' }, preventDefault() { this.blocked = true; } };
  input.handlers.paste(paste);
  assert.equal(paste.blocked, true);
  input.handlers.paste({ clipboardData: { getData: () => '02/29/2024' }, preventDefault() {} });
  assert.equal(input.value, '02/29/2024');
  input.setSelectionRange(0, 0);
  input.handlers.keydown({ key: '/', preventDefault() {} });
  assert.deepEqual([input.selectionStart, input.selectionEnd], [3, 5]);
  input.handlers.beforeinput({ cancelable: true, inputType: 'deleteContentForward', preventDefault() {} });
  assert.equal(input.value, '02/DD/2024');
  input.handlers.beforeinput({ cancelable: true, inputType: 'insertText', data: '1', preventDefault() {} });
  assert.equal(input.value, '02/1D/2024');
  input.handlers.beforeinput({ cancelable: true, inputType: 'deleteContentBackward', preventDefault() {} });
  assert.equal(input.value, '02/DD/2024');
});

test('picker selection shares the same validation and blocks invalid submits', () => {
  const { input, picker, api, submit } = fixture();
  picker.value = '2026-11-28';
  picker.handlers.change();
  assert.equal(input.value, '11/28/2026');
  assert.equal(api.getValue(input), picker.value);
  for (const [value, blocked] of [['02/30/2026', true], ['02/DD/YYYY', true], ['MM/DD/YYYY', false], ['11/28/2026', false]]) {
    input.value = value;
    const event = {
      target: { matches: () => true, elements: [input] },
      preventDefault() { this.prevented = true; },
      stopImmediatePropagation() { this.stopped = true; }
    };
    submit(event);
    assert.equal(Boolean(event.prevented && event.stopped), blocked, value);
    assert.equal(Boolean(input.error), blocked, value);
  }
});

test('rejects rollover and incomplete dates regardless of input format', () => {
  for (const input of ['2026-02-30', '2/29/2026', 'February 30, 2026', '31 Apr 2026', 'November 2026', '2026-11']) {
    assert.ok(parse(input).error, input);
  }
});
