const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const ts = require('typescript');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<html><head></head><body></body></html>', { url: 'http://localhost' });
for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node']) Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
for (const ext of ['.ts', '.tsx']) require.extensions[ext] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { target: ts.ScriptTarget.ES2019, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText, filename);
const React = require('react');
const { createRoot } = require('react-dom/client');
const { ComponentPicker } = require('../src/components/VisualEditor/ComponentPicker.tsx');
const act = React.act ?? require('react-dom/test-utils').act;
test('picker keeps search outside scrollable cards and filters by description', async () => {
 const container = document.createElement('div'); document.body.append(container); const root = createRoot(container); const selected = [];
 try {
  await act(async () => root.render(React.createElement(ComponentPicker, { names: ['Card', 'Badge'], labels: { Card: 'Card (Карточка)', Badge: 'Badge' }, descriptions: { Card: 'Описание карточки' }, onSelect: name => selected.push(name), onClose() {} })));
  const input = document.querySelector('input'); const list = document.querySelector('[role=listbox]');
  assert.ok(list.closest('[data-component-picker-results]')); assert.equal(list.contains(input), false);
  assert.equal(list.querySelectorAll('[role=option]').length, 2);
  const set = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
  await act(async () => { set.call(input, 'ОПИСАНИЕ'); input.dispatchEvent(new dom.window.Event('input', { bubbles: true })); });
  assert.equal(list.querySelectorAll('[role=option]').length, 1);
  await act(async () => list.querySelector('[role=option]').click()); assert.deepEqual(selected, ['Card']);
 } finally { await act(async () => root.unmount()); container.remove(); }
});
test('picker ranks usage across mounts and sorts equal counts by name', async () => {
 dom.window.localStorage.clear(); const container = document.createElement('div'); document.body.append(container); const root = createRoot(container);
 const props = { names: ['Zebra', 'Alpha', 'Beta'], labels: {}, descriptions: {}, onSelect() {}, onClose() {} };
 const render = async () => act(async () => root.render(React.createElement(ComponentPicker, props)));
 const names = () => [...document.querySelectorAll('[role=option]')].map(x => x.textContent);
 try { await render(); assert.deepEqual(names(), ['Alpha', 'Beta', 'Zebra']);
 await act(async () => [...document.querySelectorAll('[role=option]')].find(x => x.textContent === 'Zebra').click());
 await act(async () => root.render(null)); await render(); assert.deepEqual(names(), ['Zebra', 'Alpha', 'Beta']);
 } finally { await act(async () => root.unmount()); container.remove(); dom.window.localStorage.clear(); }
});
test('invalid saved usage does not prevent picking', async () => {
 dom.window.localStorage.setItem('mdx-component-usage', '{invalid');
 const container = document.createElement('div'); document.body.append(container); const root = createRoot(container); const selected = [];
 try { await act(async () => root.render(React.createElement(ComponentPicker, { names: ['Card'], labels: {}, descriptions: {}, onSelect: name => selected.push(name), onClose() {} })));
 await act(async () => document.querySelector('[role=option]').click()); assert.deepEqual(selected, ['Card']);
 } finally { await act(async () => root.unmount()); container.remove(); dom.window.localStorage.clear(); }
});
