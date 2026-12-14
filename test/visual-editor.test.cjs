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
    'HTMLElement', 'Node', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'localStorage']) {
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
        const mode = container.querySelector('button[aria-label="Визуальный режим"]');
        assert.ok(mode, "В панели должна быть кнопка визуального режима");
        assert.ok(mode.querySelector('svg'));
        assert.equal(mode.getAttribute('aria-pressed'), 'false');
        assert.equal(container.querySelector('[aria-label="Форматирование MDX"]'), null);
        await act(async () => mode.click());
        assert.equal(mode.getAttribute('aria-pressed'), 'true');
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
        const mode = container.querySelector('button[aria-label="Визуальный режим"]');
        await act(async () => mode.click());
        for (let i = 0; i < 60 && mode.getAttribute('aria-pressed') === 'true'; i++) {
            await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
        }
        assert.equal(mode.getAttribute('aria-pressed'), 'false');
        const dialog = document.querySelector('dialog[open]');
        assert.ok(dialog, "Ошибка должна открываться в модальном окне");
        assert.match(dialog.textContent, /Не удалось открыть визуальный режим/);
        assert.equal(container.querySelector('[role="alert"]'), null);
        await act(async () => dialog.querySelector("button").click());
        assert.equal(document.querySelector('dialog[open]'), null);
        assert.match(container.querySelector('.cm-content').textContent, /Незакрытый компонент/);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('autofix failure opens a dismissible modal without changing the MDX', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const failure = new Error('Стенд не вернул ответ автоисправления.');
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX',
            value: 'Неизменённый текст',
            autoFixAdapter: { async fix() { throw failure; } },
            onChange: () => assert.fail('Ошибка не должна менять документ'),
        })));
        const fix = [...container.querySelectorAll('button')].find(button => button.textContent === 'Исправить');
        await act(async () => fix.click());
        const dialog = document.querySelector('dialog[open]');
        assert.ok(dialog);
        assert.match(dialog.textContent, /Не удалось автоисправить MDX/);
        assert.match(dialog.textContent, /Стенд не вернул ответ/);
        assert.equal(container.querySelector('[role="alert"]'), null);
        assert.equal(container.querySelector('.cm-content').textContent, 'Неизменённый текст');
        await act(async () => dialog.querySelector('button').click());
        assert.equal(document.querySelector('dialog[open]'), null);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('the source editor uses the active theme and keeps the mode button accessible', async () => {
    const { ThemeProvider } = require('styled-components');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        for (const [name, neutral0, neutral800] of [['dark', '#212134', '#ffffff'], ['light', '#ffffff', '#32324d']]) {
            await act(async () => root.render(React.createElement(
                ThemeProvider,
                { theme: { colors: { neutral0, neutral800 } } },
                React.createElement(Editor, { name: 'MDX', value: '# Текст', visualModeEnabled: true, onChange() {} }),
            )));
            assert.ok(container.querySelector(`.cm-theme-${name} .cm-content`));
            const button = container.querySelector('button[aria-label="Визуальный режим"]');
            assert.equal(button.getAttribute('aria-pressed'), 'false');
        }
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('an explicit visual default opens formatted content and only manual switches report a preference', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX',
            value: '# Текст',
            visualModeEnabled: true,
            defaultVisualMode: true,
            onVisualModeChange: mode => changes.push(mode),
            onChange: () => assert.fail('Выбор режима не должен менять содержимое'),
        })));
        const button = container.querySelector('button[aria-label="Визуальный режим"]');
        assert.equal(button.getAttribute('aria-pressed'), 'true');
        assert.equal((await waitForContent(container)).querySelector('h1').textContent, 'Текст');
        assert.deepEqual(changes, []);
        await act(async () => button.click());
        assert.equal(button.getAttribute('aria-pressed'), 'false');
        assert.deepEqual(changes, [false]);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('the visual editing surface uses its own inset focus treatment and clears it on blur', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX',
            value: '# Заголовок',
            visualModeEnabled: true,
            defaultVisualMode: true,
            onChange() {},
        })));
        const content = await waitForContent(container);
        const button = container.querySelector('button[aria-label="Визуальный режим"]');
        await act(async () => content.focus());
        assert.equal(document.activeElement, content);
        assert.equal(getComputedStyle(content).outline, 'none');
        assert.match(getComputedStyle(content).boxShadow, /^inset /);
        await act(async () => button.focus());
        assert.doesNotMatch(getComputedStyle(content).boxShadow, /^inset /);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('the MDX action row uses named icon buttons and ends with the service picker', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX',
            value: '# Заголовок',
            visualModeEnabled: true,
            previewUrl: '/storybook',
            autoFixAdapter: { async fix() { return { fixedSource: '# Заголовок', changes: [] }; } },
            toolbarActions: React.createElement('button', { type: 'button' }, 'Все сервисы'),
            onChange() {},
        })));
        const actions = container.querySelector('[aria-label="Действия с MDX"]');
        assert.ok(actions, 'Панель должна содержать отдельную группу действий с MDX');
        for (const name of ['Исправить', 'Форматировать', 'Предпросмотр']) {
            const button = actions.querySelector(`button[aria-label="${name}"]`);
            assert.ok(button?.querySelector('svg'), 'Действие должно быть доступной кнопкой с иконкой');
            assert.equal(button.textContent.trim(), '');
        }
        assert.equal(actions.lastElementChild.textContent, 'Все сервисы');
        assert.equal(getComputedStyle(actions).getPropertyValue('margin-inline-start'), 'auto');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});
