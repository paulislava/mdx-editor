const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');
const { JSDOM } = require('jsdom');

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost',
    pretendToBeVisual: true,
});
for (const name of ['window', 'document', 'navigator', 'MutationObserver', 'DOMParser',
    'HTMLElement', 'Node', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
    Object.defineProperty(globalThis, name, { configurable: true, value: name === 'window' ? dom.window : dom.window[name] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
require.extensions['.css'] = () => {};
for (const ext of ['.ts', '.tsx']) {
    require.extensions[ext] = (module, filename) => {
        module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.Node16, jsx: ts.JsxEmit.React, esModuleInterop: true },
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

test('visual switch edits formatted content and keeps the resulting MDX in source mode', async () => {
    const source = '# Заголовок\n\nПервый абзац\n\n<Badge tone={\"green\"} />\n';
    const changed = [];
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);

    function Field() {
        const [value, setValue] = React.useState(source);
        return React.createElement(Editor, {
            name: 'MDX',
            value,
            visualModeEnabled: true,
            onChange: ({ target }) => { changed.push(target.value); setValue(target.value); },
        });
    }

    try {
        await act(async () => root.render(React.createElement(Field)));
        const mode = container.querySelector('[role="switch"]');
        assert.ok(mode);
        assert.equal(mode.checked, false);
        assert.equal(container.querySelector('[aria-label="Форматирование MDX"]'), null);
        await act(async () => mode.click());
        let content = await waitForContent(container);
        assert.equal(content.querySelector('h1').textContent, 'Заголовок');
        assert.deepEqual(changed, []);
        await act(async () => mode.click());
        assert.equal(container.querySelector('[data-mdx-visual-content]'), null);
        assert.deepEqual(changed, []);

        await act(async () => mode.click());
        content = await waitForContent(container);
        const visual = content.editor;
        await act(async () => { visual.commands.setTextSelection({ from: 12, to: 18 }); });
        await act(async () => container.querySelector('[aria-label="Жирный"]').click());
        assert.ok(content.querySelector('strong'));
        assert.match(changed.at(-1), /\*\*Первый\*\*/);
        assert.ok(changed.at(-1).endsWith('<Badge tone={"green"} />\n'));
        assert.equal(container.querySelector('[aria-label="Жирный"]').getAttribute('aria-pressed'), 'true');
        const button = (text) => [...container.querySelectorAll('button')].find(node => node.textContent === text);
        await act(async () => button('Отменить').click());
        assert.equal(changed.at(-1), source);
        await act(async () => button('Повторить').click());
        assert.match(changed.at(-1), /\*\*Первый\*\*/);
        await act(async () => mode.click());
        assert.match(container.querySelector('.cm-content').textContent, /\*\*Первый\*\*/);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('invalid MDX stays in the source editor with an explanation', async () => {
    const original = '<Panel>\n\nНезакрытый компонент\n';
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX',
            value: original,
            visualModeEnabled: true,
            onChange: () => assert.fail('Ошибка разбора не должна менять поле Strapi'),
        })));
        const mode = container.querySelector('[role="switch"]');
        await act(async () => mode.click());
        for (let i = 0; i < 60 && mode.checked; i++) {
            await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
        }
        assert.equal(mode.checked, false);
        assert.match(container.querySelector('[role="alert"]').textContent, /Не удалось открыть визуальный режим/);
        assert.match(container.querySelector('.cm-content').textContent, /Незакрытый компонент/);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});
