const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');
const { JSDOM } = require('jsdom');

const dom = new JSDOM('<!doctype html><html><head><style>img { display: block; }</style></head><body></body></html>', {
    url: 'http://localhost',
    pretendToBeVisual: true,
});
for (const name of ['window', 'document', 'navigator', 'MutationObserver', 'DOMParser',
    'HTMLElement', 'Element', 'Node', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'localStorage']) {
    Object.defineProperty(globalThis, name, { configurable: true, value: name === 'window' ? dom.window : dom.window[name] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
require.extensions['.css'] = () => {};
for (const ext of ['.ts', '.tsx']) {
    require.extensions[ext] = (module, filename) => {
        module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
            fileName: filename,
            compilerOptions: { target: ts.ScriptTarget.ES2019, module: ts.ModuleKind.Node16, jsx: ts.JsxEmit.React, esModuleInterop: true },
        }).outputText, filename);
    };
}
const loadJs = require.extensions['.js'];
const prettierDirectory = path.resolve(__dirname, '../src/utils/prettier') + path.sep;
require.extensions['.js'] = (module, filename) => {
    if (!filename.startsWith(prettierDirectory)) return loadJs(module, filename);

    // The shipped build converts these vendored ES modules to CommonJS.
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
    });

    return module._compile(outputText, filename);
};

const React = require('react');
const { createRoot } = require('react-dom/client');
const Module = require('node:module');
const load = Module._load;
let Editor;
try {
    Module._load = function (id, ...args) {
        // The external optional spelling dictionary is unrelated to visual editing.
        if (id === 'node-fetch') return async () => ({ text: async () => '' });

        return load.call(this, id, ...args);
    };
    ({ Editor } = require('../src/components/Editor/Editor.tsx'));
} finally {
    Module._load = load;
}
const act = React.act ?? require('react-dom/test-utils').act;
dom.window.Range.prototype.getClientRects = () => [];
dom.window.Range.prototype.getBoundingClientRect = () => new dom.window.DOMRect();

async function waitForContent(container) {
    for (let i = 0; i < 100; i++) {
        const content = container.querySelector('[data-mdx-visual-content]');
        if (content) return content;
        if (container.querySelector('[role="alert"]')) break;
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    }

    assert.fail(container.textContent);
}
test('ArrowRight exits the final JSX block and inserts outside it', async () => {
    const container = document.createElement('div'); document.body.append(container);
    const root = createRoot(container); const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, { name: 'MDX', value: '<blockquote>Выберите сервис</blockquote>', visualModeEnabled: true, defaultVisualMode: true, onChange: ({target}) => changes.push(target.value) })));
        const content = await waitForContent(container); const editor = content.editor;
        let pos; editor.state.doc.descendants((node, at) => { if (node.isText) pos = at + node.nodeSize; });
        await act(async () => editor.commands.setTextSelection(pos));
        await act(async () => content.dispatchEvent(new window.KeyboardEvent('keydown', {key:'ArrowRight', bubbles:true, cancelable:true})));
        await act(async () => editor.commands.insertContent('Снаружи'));
        assert.match(changes.at(-1), /<blockquote>Выберите сервис<\/blockquote>\s+Снаружи/);
    } finally { await act(async () => root.unmount()); container.remove(); }
});
test('Alt+Enter opens nearest JSX attributes and restores the caret on close', async () => {
    const container = document.createElement('div'); document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(React.createElement(Editor, {name:'MDX', value:'<Card><Badge>Текст</Badge></Card>\n\nАбзац', visualModeEnabled:true, defaultVisualMode:true, onChange:()=>{}})));
        const content = await waitForContent(container); const editor = content.editor;
        let textPos, paragraphPos;
        editor.state.doc.descendants((node, pos) => { if (node.isText && node.text === 'Текст') textPos = pos + 2; if (node.isText && node.text === 'Абзац') paragraphPos = pos + 1; });
        await act(async () => editor.commands.setTextSelection(textPos));
        await act(async () => { content.dispatchEvent(new window.KeyboardEvent('keydown', {key:'Enter', altKey:true, bubbles:true, cancelable:true})); await new Promise(resolve => setTimeout(resolve, 50)); });
        const dialog = document.querySelector('dialog[open]');
        assert.ok(dialog); assert.equal(dialog.querySelector('h2').textContent, 'Атрибуты компонента Badge');
        await act(async () => dialog.querySelector('button[aria-label="Закрыть атрибуты"]').click());
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
        assert.equal(editor.state.selection.from, textPos); assert.ok(document.activeElement === content);
        await act(async () => editor.commands.setTextSelection(paragraphPos));
        await act(async () => content.dispatchEvent(new window.KeyboardEvent('keydown', {key:'Enter', altKey:true, bubbles:true, cancelable:true})));
        assert.equal(document.querySelector('dialog[open]'), null); assert.equal(container.querySelector('[role="alert"]'), null);
    } finally { await act(async () => root.unmount()); container.remove(); }
});
