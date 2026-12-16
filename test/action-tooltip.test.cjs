const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'getComputedStyle']) Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
require.extensions['.tsx'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText, filename);
const React = require('react');
const { act } = React;
const { createRoot } = require('react-dom/client');
const { ActionTooltip } = require('../src/components/Editor/ActionTooltip.tsx');

test('подсказки реагируют на указатель и фокус клавиатуры, не оставаясь после клика', async () => {
    const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
    await act(async () => root.render(React.createElement('div', null, ...['Формат', 'Фрагменты'].map(label => React.createElement(ActionTooltip, { key: label, text: label }, React.createElement('button', null, label))))));
    const [first, second] = host.querySelectorAll('button'); const [tip1, tip2] = host.querySelectorAll('[role="tooltip"]');
    // jsdom has no pointer hit-testing. Mirror the browser pseudo-classes on the
    // rendered elements, and let its CSS engine evaluate the actual injected rules.
    const style = document.querySelector('style[data-styled]');
    const rules = [...style.sheet.cssRules].map(rule => rule.cssText);
    style.textContent = [...rules.filter(rule => !rule.includes('visibility: visible') && !rule.includes(':has(')), ...rules.filter(rule => rule.includes('visibility: visible')), ...rules.filter(rule => rule.includes(':has('))].join('\n').replaceAll(':focus-within', '.test-focus-within').replaceAll(':focus-visible', '.test-focus-visible').replaceAll(':hover', '.test-hover');
    const visible = tip => getComputedStyle(tip).visibility === 'visible';
    const [anchor1, anchor2] = [first.parentElement, second.parentElement];
    await act(async () => { first.focus(); anchor1.classList.add('test-hover', 'test-focus-within'); });
    assert.equal(visible(tip1), true);
    await act(async () => { anchor1.classList.remove('test-hover'); anchor2.classList.add('test-hover'); });
    assert.equal(visible(tip1), false); assert.equal(visible(tip2), true);
    await act(async () => { anchor2.classList.remove('test-hover'); second.focus(); first.classList.remove('test-focus-visible'); second.classList.add('test-focus-visible'); });
    assert.equal(visible(tip2), true);
    await act(async () => { anchor1.classList.add('test-hover'); });
    assert.equal(visible(tip1), true); assert.equal(visible(tip2), false);
    await act(async () => { anchor1.classList.remove('test-hover'); });
    assert.equal(visible(tip2), true);
    await act(async () => { second.blur(); root.unmount(); }); host.remove();
});
