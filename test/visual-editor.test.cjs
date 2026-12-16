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

async function waitForDialog() {
    for (let i = 0; i < 100; i++) {
        const dialog = document.querySelector('dialog[open]');
        if (dialog) return dialog;
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    }

    assert.fail('Ошибка должна открываться в модальном окне');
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
        await act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(Field))));
        const mode = container.querySelector('button[aria-label="Визуальный режим"]');
        assert.ok(mode, "В панели должна быть кнопка визуального режима");
        assert.ok(mode.querySelector('svg'));
        assert.equal(mode.getAttribute('aria-pressed'), 'false');
        assert.equal(container.querySelector('[aria-label="Форматирование MDX"]'), null);
        await act(async () => mode.click());
        let content = await waitForContent(container);
        assert.equal(mode.getAttribute('aria-pressed'), 'true');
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
        const button = (label) => container.querySelector(`button[aria-label="${label}"]`);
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

test('switching editor modes keeps the caret through autoformat and after visual edits', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const value = '##  Заголовок\n\n<Card>\n\nТекст **первый** и второй\n\n</Card>\n';
    let source = value;
    function Field() {
        const [current, setCurrent] = React.useState(value);
        return React.createElement(Editor, {
            name: 'MDX', value: current, visualModeEnabled: true,
            onChange: ({ target }) => { source = target.value; setCurrent(source); },
        });
    }
    try {
        await act(async () => root.render(React.createElement(Field)));
        const mode = container.querySelector('button[aria-label="Визуальный режим"]');
        const { EditorView } = require('@codemirror/view');
        const code = EditorView.findFromDOM(container.querySelector('.cm-content'));
        await act(async () => code.dispatch({ selection: { anchor: value.indexOf('первый') + 3 } }));
        await act(async () => mode.click());
        const editor = (await waitForContent(container)).editor;
        const at = editor.state.selection.from;
        assert.equal(editor.state.doc.textBetween(at - 3, at + 3), 'первый');
        assert.ok(source.startsWith('## Заголовок'));
        await act(async () => editor.commands.insertContent('!'));
        await act(async () => mode.click());
        assert.equal(code.state.selection.main.head, source.indexOf('пер!вый') + 4);
        await act(async () => mode.click());
        const reopened = (await waitForContent(container)).editor;
        const cursor = reopened.state.selection.from;
        assert.equal(reopened.state.doc.textBetween(cursor - 4, cursor + 3), 'пер!вый');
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
        const dialog = await waitForDialog();
        assert.equal(mode.getAttribute('aria-pressed'), 'false');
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
        const dialog = await waitForDialog();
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

test('fullscreen keeps the same editor instance and puts its control after preview', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', label: 'Содержимое статьи', value: '# Заголовок', visualModeEnabled: true, defaultVisualMode: true,
            previewUrl: '/storybook', onChange() {},
        })));
        assert.equal(container.querySelector('label[for="MDX"]').textContent, 'Содержимое статьи');
        const content = await waitForContent(container);
        const actions = [...container.querySelectorAll('[aria-label="Действия с MDX"] button[data-mdx-toolbar-action]')];
        const preview = actions.findIndex((button) => button.getAttribute('aria-label') === 'Предпросмотр');
        const fullscreen = actions[preview + 1];
        assert.equal(fullscreen.getAttribute('aria-label'), 'Полноэкранный режим');
        await act(async () => fullscreen.click());
        const surface = container.querySelector('[data-mdx-fullscreen]');
        assert.ok(surface.contains(content));
        assert.equal(surface.querySelector('label[for="MDX"]'), null);
        const layout = getComputedStyle(surface);
        assert.equal(layout.position, 'fixed');
        assert.equal(layout.paddingLeft, '0px');
        assert.equal(layout.paddingRight, '0px');
        assert.equal(layout.paddingBottom, '4px');
        assert.equal(layout.overflowX, 'hidden');
        const upperToolbar = getComputedStyle(surface.querySelector('[data-mdx-toolbar]'));
        assert.equal(upperToolbar.paddingInline, '8px');
        assert.equal(getComputedStyle(content).flexGrow, '1');
        assert.equal(getComputedStyle(content).maxHeight, 'none');
        assert.equal(getComputedStyle(surface.querySelector('details')).marginBottom, '0px');
        const shortcuts = getComputedStyle(surface.querySelector('summary'));
        assert.equal(shortcuts.paddingLeft, '8px');
        assert.equal(shortcuts.paddingTop, '2px');
        assert.equal(container.querySelector('[data-mdx-visual-content]'), content);
        await act(async () => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' })));
        assert.equal(container.querySelector('[data-mdx-fullscreen]'), null);
        assert.equal(container.querySelector('label[for="MDX"]').textContent, 'Содержимое статьи');
        assert.equal(container.querySelector('[data-mdx-visual-content]'), content);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('the editor and preview request native fullscreen and restore their windowed layouts', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const page = document.documentElement;
    const previousWidth = window.innerWidth;
    window.innerWidth = 1920;
    let nativeElement = null;
    let requests = 0;
    let exits = 0;
    const fullscreenOptions = [];
    const change = (element) => {
        nativeElement = element;
        document.dispatchEvent(new window.Event('fullscreenchange'));
    };
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => nativeElement });
    page.requestFullscreen = async (options) => {
        requests += 1;
        fullscreenOptions.push(options);
        change(page);
    };
    document.exitFullscreen = async () => {
        exits += 1;
        change(null);
    };

    const button = (label) => container.querySelector(`button[aria-label="${label}"]`);
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: '# Заголовок', visualModeEnabled: true, defaultVisualMode: true,
            previewUrl: '/storybook', onChange() {},
        })));
        const content = await waitForContent(container);
        await act(async () => button('Полноэкранный режим').click());
        assert.equal(requests, 1);
        assert.equal(document.fullscreenElement === page, true);
        await act(async () => button('Предпросмотр').click());
        await act(async () => button('Развернуть предпросмотр').click());
        assert.equal(requests, 1);
        await act(async () => button('Закрыть предпросмотр').click());
        assert.equal(exits, 0);
        assert.equal(document.fullscreenElement === page, true);
        await act(async () => change(null));
        assert.equal(container.querySelector('[data-mdx-fullscreen]'), null);
        assert.equal(container.querySelector('[data-mdx-visual-content]') === content, true);
        await act(async () => button('Предпросмотр').click());
        await act(async () => button('Развернуть предпросмотр').click());
        assert.equal(requests, 2);
        assert.deepEqual(fullscreenOptions, [{ navigationUI: 'hide' }, { navigationUI: 'hide' }]);
        await act(async () => change(null));
        assert.ok(button('Развернуть предпросмотр'));
        assert.equal(button('Предпросмотр').getAttribute('aria-expanded'), 'true');
        await act(async () => button('Развернуть предпросмотр').click());
        await act(async () => button('Закрыть предпросмотр').click());
        assert.equal(exits, 1);
        assert.equal(document.fullscreenElement, null);

        let finishRequest;
        page.requestFullscreen = () => new Promise((resolve) => {
            requests += 1;
            finishRequest = () => {
                change(page);
                resolve();
            };
        });
        await act(async () => button('Полноэкранный режим').click());
        await act(async () => button('Выйти из полноэкранного режима').click());
        await act(async () => button('Полноэкранный режим').click());
        await act(async () => button('Предпросмотр').click());
        await act(async () => button('Развернуть предпросмотр').click());
        assert.equal(requests, 4);
        await act(async () => finishRequest());
        await act(async () => button('Закрыть предпросмотр').click());
        assert.equal(exits, 1);
        assert.equal(document.fullscreenElement === page, true);
        await act(async () => button('Выйти из полноэкранного режима').click());
        assert.equal(exits, 2);
    } finally {
        await act(async () => root.unmount());
        container.remove();
        delete document.fullscreenElement;
        delete page.requestFullscreen;
        delete document.exitFullscreen;
        window.innerWidth = previousWidth;
        localStorage.removeItem('popup_preview');
    }
});

test('the errors toolbar opens diagnostics and can fix one or all errors', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const source = '<div title="a" title="b">\n\nТекст</span>';
    const calls = [];
    const result = { fixedSource: source, changes: [] };
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true,
            autoFixAdapter: {
                async fix(input, errors) { calls.push({ input, errors }); return result; },
                async fixError(input, error) { calls.push({ input, error }); return result; },
            },
            onChange() {},
        })));
        for (let i = 0; i < 100 && !container.querySelector('[aria-label="Ошибки MDX"]'); i++) {
            await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
        }
        const button = container.querySelector('[aria-label="Ошибки MDX"]');
        assert.ok(button);
        assert.ok(button.querySelector('svg'));
        await act(async () => button.click());
        let dialog = document.querySelector('dialog[open]');
        const single = dialog.querySelector('ol button');
        assert.ok(single?.querySelector('svg'));
        const count = dialog.querySelectorAll('ol li').length;
        assert.ok(count >= 2);
        assert.equal(button.textContent.trim(), String(count));
        assert.equal(getComputedStyle(button).color, 'rgb(183, 43, 26)');
        await act(async () => single.click());
        assert.equal(calls[0].input, source);
        assert.ok(calls[0].error.message);
        await act(async () => button.click());
        dialog = document.querySelector('dialog[open]');
        await act(async () => [...dialog.querySelectorAll('button')].find(
            (action) => action.textContent.trim() === 'Исправить все',
        ).click());
        assert.equal(calls[1].input, source);
        assert.equal(calls[1].errors.length, count);
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: '# Заголовок', visualModeEnabled: true, onChange() {},
        })));
        assert.equal(container.querySelector('[aria-label="Ошибки MDX"]'), null);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('the diagnostics counter is amber for warnings and red when an error is present', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const source = '# Статья';
    const origin = 'https://stories.example.test';
    const warning = { message: 'Предупреждение', type: 'warning' };
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, previewUrl: origin + '/iframe.html', visualModeEnabled: true, onChange() {},
        })));
        const report = async (mdxDiagnostics) => {
            const frame = document.querySelector('iframe[src="' + origin + '/iframe.html"]');
            assert.ok(frame);
            await act(async () => window.dispatchEvent(new window.MessageEvent('message', {
                origin, source: frame.contentWindow, data: { mdxSource: source, mdxDiagnostics },
            })));
        };
        await report([warning, { message: 'Подсказка', type: 'hint' }]);
        for (let i = 0; i < 50 && !container.querySelector('[aria-label="Предупреждения MDX"]'); i++) {
            await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
        }
        const amber = container.querySelector('[aria-label="Предупреждения MDX"]');
        assert.ok(amber);
        assert.equal(amber.textContent.trim(), '1');
        assert.equal(getComputedStyle(amber).color, 'rgb(140, 82, 0)');
        await report([warning, { message: 'Ошибка', type: 'error' }]);
        const red = container.querySelector('[aria-label="Ошибки MDX"]');
        assert.equal(red.textContent.trim(), '2');
        assert.equal(getComputedStyle(red).color, 'rgb(183, 43, 26)');
        await report([]);
        assert.equal(container.querySelector('[aria-label="Ошибки MDX"]'), null);
        assert.equal(container.querySelector('[aria-label="Предупреждения MDX"]'), null);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('the link dialog saves flags in MDX and restores them when reopening the link', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    function Field() {
        const [value, setValue] = React.useState('До текст после.');
        return React.createElement(Editor, {
            name: 'MDX', value, visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => { changes.push(target.value); setValue(target.value); },
        });
    }
    try {
        await act(async () => root.render(React.createElement(Field)));
        const content = await waitForContent(container);
        await act(async () => content.editor.commands.setTextSelection({ from: 4, to: 9 }));
        const link = container.querySelector('button[aria-label="Ссылка"]');
        await act(async () => link.click());
        const dialog = document.querySelector('dialog[open]');
        assert.ok(dialog);
        const url = dialog.querySelector('[aria-label="Адрес ссылки"]');
        const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
        await act(async () => {
            setter.call(url, '/page');
            url.dispatchEvent(new window.Event('input', { bubbles: true }));
            dialog.querySelector('[aria-label="Открывать в новой вкладке"]').click();
            dialog.querySelector('[aria-label="Внешняя ссылка"]').click();
        });
        assert.equal(dialog.querySelector('[role="tooltip"]').textContent, 'nofollow, noopener');
        const checkbox = dialog.querySelector('[aria-label="Внешняя ссылка"]');
        assert.equal(document.getElementById(checkbox.getAttribute('aria-describedby')).textContent, 'nofollow, noopener');
        for (const name of ['Открывать в новой вкладке', 'Внешняя ссылка']) {
            const label = dialog.querySelector(`[aria-label="${name}"]`).closest('label');
            assert.equal(getComputedStyle(label).display, 'inline-flex');
            assert.equal(getComputedStyle(label).alignItems, 'center');
        }
        await act(async () => dialog.querySelector('button[type="submit"]').click());
        assert.equal(changes.at(-1), 'До <a href="/page" target="_blank" rel="nofollow noopener">текст</a> после.');
        assert.equal(document.querySelector('dialog[open]'), null);

        await act(async () => content.editor.commands.setTextSelection(6));
        await act(async () => link.click());
        const reopened = document.querySelector('dialog[open]');
        assert.equal(reopened.querySelector('[aria-label="Адрес ссылки"]').value, '/page');
        assert.equal(reopened.querySelector('[aria-label="Открывать в новой вкладке"]').checked, true);
        assert.equal(reopened.querySelector('[aria-label="Внешняя ссылка"]').checked, true);
        await act(async () => reopened.querySelector('[aria-label="Внешняя ссылка"]').click());
        await act(async () => reopened.querySelector('button[type="submit"]').click());
        assert.equal(changes.at(-1), 'До <a href="/page" target="_blank" rel="noopener">текст</a> после.');
        await act(async () => content.editor.commands.undo());
        assert.equal(changes.at(-1), 'До <a href="/page" target="_blank" rel="nofollow noopener">текст</a> после.');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('the source toolbar opens a dialog that edits an existing anchor and preserves other attributes', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    const source = 'До <a className="badge" href="/old" target="_parent">текст</a> после.';
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, onChange: ({ target }) => changes.push(target.value),
        })));
        const view = require('@codemirror/view').EditorView.findFromDOM(container.querySelector('.cm-content'));
        await act(async () => view.dispatch({ selection: { anchor: source.indexOf('текст') + 1 } }));
        await act(async () => container.querySelector('button[aria-label="Ссылка"]').click());
        const dialog = await waitForDialog();
        const url = dialog.querySelector('[aria-label="Адрес ссылки"]');
        assert.equal(url.value, '/old');
        const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
        await act(async () => {
            setter.call(url, '/updated');
            url.dispatchEvent(new window.Event('input', { bubbles: true }));
            dialog.querySelector('[aria-label="Внешняя ссылка"]').click();
        });
        await act(async () => dialog.querySelector('button[type="submit"]').click());
        assert.equal(changes.at(-1), 'До <a className="badge" href="/updated" target="_parent" rel="nofollow noopener">текст</a> после.');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('source link editing keeps an autolink label literal and escapes pipes in table URLs', async () => {
    const { createSourceLinkEdit } = require('../src/components/Editor/linkSource.ts');
    const { parseVisualMdx } = await import('@paulislava/mdx-editor-frontend/visual-parser');
    const source = 'До https://old.example после';
    const cursor = source.indexOf('old') + 1;
    const edit = await createSourceLinkEdit(source, cursor, cursor);
    assert.equal(edit.initial.href, 'https://old.example');
    const replacement = edit.replacement({ href: 'https://new.example', target: '_blank', rel: 'noopener' });
    const paragraph = parseVisualMdx('До ' + replacement + ' после').children[0];
    const anchor = paragraph.children.find((child) => child.name === 'a');
    assert.equal(anchor.children[0].type, 'mdxTextExpression');
    assert.equal(JSON.parse(anchor.children[0].value), 'https://old.example');

    const cell = await createSourceLinkEdit('ключ', 0, 4);
    const table = '| Ссылка |\n| --- |\n| ' + cell.replacement({ href: '/doc?q=1|2' }) + ' |';
    const parsed = parseVisualMdx(table);
    assert.equal(parsed.children[0].children[1].children[0].children[0].attributes[0].value, '/doc?q=1|2');
});

test('a manual switch formats source before opening the visual editor', async () => {
    const source = '##  Заголовок\n\n-  Первый\n';
    const changes = [];
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    function Field() {
        const [value, setValue] = React.useState(source);
        return React.createElement(Editor, {
            name: 'MDX', value, visualModeEnabled: true,
            onChange: ({ target }) => { changes.push(target.value); setValue(target.value); },
        });
    }
    try {
        await act(async () => root.render(React.createElement(Field)));
        await act(async () => container.querySelector('[aria-label="Визуальный режим"]').click());
        const content = await waitForContent(container);
        assert.deepEqual(changes, ['## Заголовок\n\n* Первый\n']);
        assert.equal(content.querySelector('h2').textContent, 'Заголовок', content.innerHTML);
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
        const toolbar = actions.closest('[data-mdx-toolbar]');
        assert.equal(toolbar.lastElementChild.textContent, 'Все сервисы');
        assert.equal(toolbar.lastElementChild.matches('[data-mdx-toolbar-service]'), true);
        assert.equal(getComputedStyle(actions).getPropertyValue('margin-inline-start'), 'auto');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('keyboard help shows the shortcuts available in each editor mode', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX',
            value: '# Заголовок',
            visualModeEnabled: true,
            autoFixAdapter: { async fix() { return { fixedSource: '# Заголовок', changes: [] }; } },
            onChange() {},
        })));
        const help = () => [...container.querySelectorAll('details')].find(
            node => node.querySelector('summary')?.textContent === 'Сочетания клавиш',
        );
        assert.match(help().textContent, /автодополнение/);
        assert.match(help().textContent, /форматировать содержимое/);
        assert.match(help().textContent, /автоисправление/);
        help().open = true;
        const button = container.querySelector('[aria-label="Визуальный режим"]');
        await act(async () => button.click());
        await waitForContent(container);
        assert.ok(help()?.open, 'подсказка должна остаться открытой при смене режима');
        assert.match(help().textContent, /Ctrl\+B/);
        assert.match(help().textContent, /Ctrl\+K[^—]+— добавить или изменить ссылку/);
        assert.match(help().textContent, /автоисправление/);
        assert.doesNotMatch(help().textContent, /автодополнение/);
        await act(async () => button.click());
        assert.match(help().textContent, /автодополнение/);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('Fragments uses an accessible icon and grey toolbar actions have an enabled hover state', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX',
            value: '# Заголовок',
            visualModeEnabled: true,
            previewUrl: '/storybook',
            fragments: [{ Title: 'Пример', Content: 'Фрагмент' }],
            onChange() {},
        })));
        const buttons = ['Фрагменты', 'Предпросмотр', 'Форматировать', 'Жирный'].map(
            name => container.querySelector(`button[aria-label="${name}"]`),
        );
        assert.ok(buttons[0]?.querySelector('svg'));
        assert.equal(buttons[0].textContent.trim(), '');
        const assertHover = (actionButtons) => {
            const hoverRules = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]).filter(
                rule => rule.selectorText?.includes(':hover') && rule.selectorText.includes(':not(:disabled)'),
            );
            for (const button of actionButtons) {
                assert.ok(hoverRules.some(rule => button.matches(rule.selectorText.replace(':hover', ''))),
                    `Нет состояния наведения у ${button.getAttribute('aria-label') || button.textContent}`);
            }
        };
        assertHover(buttons);
        await act(async () => container.querySelector('[aria-label="Визуальный режим"]').click());
        await waitForContent(container);
        const visualButtons = [...container.querySelectorAll('[aria-label="Форматирование MDX"] button:enabled')];
        assert.ok(visualButtons.some(button => button.getAttribute('aria-label') === 'Цитата'));
        assertHover(visualButtons);
        await act(async () => container.querySelector('[aria-label="Визуальный режим"]').click());
        const fragments = container.querySelector('button[aria-label="Фрагменты"]');
        await act(async () => fragments.click());
        assert.equal(fragments.getAttribute('aria-expanded'), 'true');
        assert.match(document.body.textContent, /Пример/);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('source toolbar controls have equal height and a gap above the code surface', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX',
            value: '# Заголовок',
            visualModeEnabled: true,
            toolbarActions: React.createElement('button', {
                type: 'button', role: 'combobox', 'aria-label': 'Сервис',
            }, 'Блог'),
            onChange() {},
        })));
        const service = container.querySelector('[role="combobox"]');
        const buttons = container.querySelectorAll('[data-mdx-toolbar-action]');
        assert.ok(buttons.length > 3);
        assert.equal(getComputedStyle(service).height, '36px');
        for (const button of [service, ...buttons]) {
            assert.equal(getComputedStyle(button).height, '36px');
            assert.equal(getComputedStyle(button).borderRadius, '4px');
        }
        const codeSurface = getComputedStyle(container.querySelector('.cm-editor').parentElement);
        assert.equal(codeSurface.marginTop, '8px');
        assert.equal(codeSurface.borderRadius, '4px');
        assert.equal(codeSurface.borderTopRightRadius, '0');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('the visual toolbar rounds only the upper corners above the shared border', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX',
            value: '# Заголовок',
            visualModeEnabled: true,
            defaultVisualMode: true,
            toolbarActions: React.createElement('button', {
                type: 'button', role: 'combobox', 'aria-label': 'Сервис',
                style: { border: '1px solid gray' },
            }, 'Блог'),
            onChange() {},
        })));
        await waitForContent(container);
        const service = container.querySelector('[role="combobox"]');
        const surface = container.querySelector('[aria-label="Форматирование MDX"]').parentElement;
        const modeButton = container.querySelector('[aria-label="Визуальный режим"]');
        assert.equal(getComputedStyle(service).borderRadius, '4px 4px 0 0');
        assert.equal(getComputedStyle(modeButton).borderRadius, '4px 4px 0 0');
        assert.equal(getComputedStyle(modeButton).height, '36px');
        const buttonRules = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]).filter(
            rule => rule.style?.getPropertyValue('border-bottom-width') === '0' && rule.selectorText?.includes('combobox') && service.matches(rule.selectorText),
        );
        assert.ok(buttonRules.some(rule => rule.style.getPropertyValue('border-bottom-width') === '0'));
        assert.equal(getComputedStyle(surface).getPropertyValue('border-top-left-radius'), '0');
        assert.equal(getComputedStyle(surface).getPropertyValue('border-top-right-radius'), '0');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('visual toolbar renders accessible icons and accepts an application heading selector', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX',
            value: 'Абзац для проверки',
            visualModeEnabled: true,
            defaultVisualMode: true,
            renderHeadingSelect: ({ value, options, onChange }) => React.createElement('button', {
                'data-heading-selector': '',
                onClick: () => onChange(2),
            }, options.find(option => option.value === value).label),
            onChange() {},
        })));
        const content = await waitForContent(container);
        const toolbar = container.querySelector('[aria-label="Форматирование MDX"]');
        const selector = toolbar.querySelector('[data-heading-selector]');
        assert.ok(selector, 'панель должна использовать селектор от приложения');
        await act(async () => selector.click());
        assert.equal(content.querySelector('h2')?.textContent, 'Абзац для проверки');
        for (const name of ['Жирный', 'Курсив', 'Подчёркивание', 'Зачёркивание', 'Ссылка', 'Маркированный список',
            'Нумерованный список', 'Цитата', 'Строчный код', 'Блок кода', 'Очистить формат', 'Отменить', 'Повторить']) {
            const button = toolbar.querySelector(`button[aria-label="${name}"]`);
            assert.ok(button?.querySelector('svg'), name);
            assert.ok(document.getElementById(button.getAttribute('aria-describedby'))?.textContent.startsWith(name));
            assert.equal(button.textContent.trim(), '');
        }
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('quote button follows the caret in Markdown and JSX quotes', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX',
            value: '> Цитата Markdown\n\n<blockquote>Цитата JSX</blockquote>\n\nОбычный абзац',
            visualModeEnabled: true,
            defaultVisualMode: true,
            onChange() {},
        })));
        const { editor } = await waitForContent(container);
        const button = container.querySelector('button[aria-label="Цитата"]');
        for (const [text, active] of [
            ['Цитата Markdown', true],
            ['Цитата JSX', true],
            ['Обычный абзац', false],
        ]) {
            let position;
            editor.state.doc.descendants((node, pos) => {
                if (node.text === text) position = pos + node.nodeSize;
            });
            assert.notEqual(position, undefined, text);
            await act(async () => editor.commands.setTextSelection(position));
            assert.equal(button.getAttribute('aria-pressed'), String(active), text);
        }
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('cutting a link with a line break keeps it in the clipboard and can paste it back', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const source = 'До <a href="/page" target="_blank" rel="noopener">моя ссылка</a>\\\nпосле';
    const changes = [];
    const clipboard = new Map();
    const transfer = { clearData: () => clipboard.clear(), setData: (k, v) => clipboard.set(k, v), getData: k => clipboard.get(k) ?? '' };
    const fire = (content, type) => {
        const event = new window.Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'clipboardData', { value: transfer });
        content.dispatchEvent(event);
    };
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const editor = content.editor;
        let from, to;
        editor.state.doc.descendants((node, pos) => {
            if (node.text === 'моя ссылка') from = pos;
            if (node.type.name === 'hardBreak') to = pos + node.nodeSize;
        });
        await act(async () => editor.commands.setTextSelection({ from, to }));
        await act(async () => fire(content, 'cut'));
        const copiedLink = new DOMParser().parseFromString(clipboard.get('text/html') ?? '', 'text/html').querySelector('a');
        assert.equal(copiedLink?.textContent, 'моя ссылка');
        assert.equal(copiedLink?.getAttribute('href'), '/page');
        assert.equal(copiedLink?.getAttribute('target'), '_blank');
        assert.equal(copiedLink?.getAttribute('rel'), 'noopener');
        assert.equal(content.querySelector('a'), null);
        assert.equal(document.querySelector('dialog[open]'), null);
        await act(async () => fire(content, 'paste'));
        assert.equal(content.querySelector('a')?.getAttribute('href'), '/page');
        assert.equal(content.querySelector('a')?.getAttribute('target'), '_blank');
        assert.ok(changes.length >= 2);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('a click on the code block margin and ArrowRight move the cursor to the following paragraph', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: '```js\nconst n = 1;\n```', visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const editor = content.editor;
        const endOfCode = editor.state.doc.firstChild.nodeSize - 1;
        await act(async () => editor.commands.setTextSelection(endOfCode));
        await act(async () => content.dispatchEvent(new window.KeyboardEvent('keydown', {
            key: 'ArrowRight', bubbles: true, cancelable: true,
        })));
        assert.equal(editor.state.selection.$from.parent.type.name, 'paragraph');
        await act(async () => editor.commands.setTextSelection(endOfCode));
        await act(async () => content.querySelector('pre').dispatchEvent(new window.MouseEvent('click', {
            bubbles: true, cancelable: true,
        })));
        assert.equal(editor.state.selection.$from.parent.type.name, 'paragraph');
        await act(async () => editor.commands.insertContent('После кода'));
        assert.match(changes.at(-1), /```js\nconst n = 1;\n```\n\nПосле кода/);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('the code block tool preserves line breaks and groups selected text into one fenced block', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        for (const separator of ['\\\n', '\n\n']) {
            const changed = [];
            const source = ['До блока', '', `Кусок кода${separator}Много строк`, '', 'После блока'].join('\n');
            await act(async () => root.render(React.createElement(Editor, {
                key: separator,
                name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
                onChange: ({ target }) => changed.push(target.value),
            })));
            const content = await waitForContent(container);
            const editor = content.editor;
            let from, to;
            editor.state.doc.descendants((node, pos) => {
                if (node.text === 'Кусок кода') from = pos;
                if (node.text === 'Много строк') to = pos + node.nodeSize;
            });
            await act(async () => editor.commands.setTextSelection({ from, to }));
            const button = container.querySelector('button[aria-label="Блок кода"]');
            assert.equal(button.disabled, false, 'Блок кода доступен для выделения с переносами');
            await act(async () => button.click());
            assert.deepEqual([...content.querySelectorAll('pre code')].map(node => node.textContent), ['Кусок кода\nМного строк']);
            assert.ok(changed.at(-1)?.includes('До блока\n\n```\nКусок кода\nМного строк\n```\n\nПосле блока'));
            await act(async () => container.querySelector('button[aria-label="Отменить"]').click());
            assert.equal(changed.at(-1), source);
        }
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('JSX headings show their semantic level and lock the Markdown style control', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const source = '<Cell>\n\n<h2 className="title">Заголовок JSX</h2>\n\n</Cell>\n\nОбычный абзац';
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const editor = content.editor;
        const heading = content.querySelector('[role="heading"][aria-level="2"]');
        assert.equal(heading?.textContent, 'Заголовок JSX');
        assert.equal(getComputedStyle(heading).fontSize, '1.65em');
        const style = container.querySelector('select[aria-label="Стиль текста"]');
        let jsxPosition, paragraphPosition;
        editor.state.doc.descendants((node, pos) => {
            if (node.text === 'Заголовок JSX') jsxPosition = pos + 1;
            if (node.text === 'Обычный абзац') paragraphPosition = pos + 1;
        });
        await act(async () => editor.commands.setTextSelection(jsxPosition));
        assert.equal(style.value, '2');
        assert.equal(style.disabled, true);
        await act(async () => editor.commands.insertContent('X'));
        assert.match(changes.at(-1), /<h2 className="title">ЗXаголовок JSX<\/h2>/);
        await act(async () => editor.commands.setTextSelection(paragraphPosition + 1));
        assert.equal(style.value, '0');
        assert.equal(style.disabled, false);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('visual component attributes can be opened and only their opening tag is edited', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const opening = '<Card tone={config.tone} title="Старая" {...props}>';
    const hidden = `[^пример]:\n    ${opening}Скрытый компонент</Card>\n\n`;
    const shown = `${opening}\n\nПервый абзац\n\n</Card>\n`;
    const source = hidden + shown;
    const changed = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            components: { Card: [
                { name: 'title', type: 'string', possibleTypes: ['string'], possibleValues: [] },
                { name: 'layoutVariant', type: 'string', possibleTypes: ['string'], possibleValues: ['compact', 'wide'] },
            ] },
            onChange: ({ target }) => changed.push(target.value),
        })));
        const content = await waitForContent(container);
        const editor = content.editor;
        const collapse = content.querySelector('button[data-mdx-component-label]');
        assert.ok(collapse);
        await act(async () => collapse.click());
        assert.equal(collapse.getAttribute('aria-expanded'), 'false');
        await act(async () => collapse.click());
        let componentCursor;
        editor.state.doc.descendants((node, pos) => {
            if (node.type.name === 'mdxComponent' && node.attrs.name === 'Card') componentCursor = pos + 2;
        });
        await act(async () => editor.commands.setTextSelection(componentCursor));
        const button = container.querySelector('button[aria-label="Атрибуты компонента"]');
        assert.ok(button && !button.disabled);
        await act(async () => button.click());
        const dialog = document.querySelector('dialog[open][aria-modal="true"]');
        assert.ok(dialog);
        assert.equal(document.getElementById(dialog.getAttribute('aria-labelledby')).textContent, 'Атрибуты компонента Card');
        const panel = dialog.querySelector('[aria-label="Атрибуты компонента Card"]');
        assert.ok(panel);
        await act(async () => dialog.dispatchEvent(new window.Event('cancel', { cancelable: true })));
        assert.equal(document.querySelector('dialog[open]'), null);
        await act(async () => button.click());
        const reopened = document.querySelector('dialog[open]');
        assert.ok(reopened);
        const code = reopened.querySelector('[aria-label="Открывающий тег компонента"] .cm-content');
        assert.match(code.textContent, /tone=\{config\.tone\}/);
        const { EditorView } = require('@codemirror/view');
        const view = EditorView.findFromDOM(code);
        const draft = view.state.doc.toString();
        const { startCompletion, currentCompletions, closeCompletion } = require('@codemirror/autocomplete');
        await act(async () => {
            view.dispatch({ changes: { from: 0, to: draft.length, insert: '<Card layout>' }, selection: { anchor: 12 } });
            startCompletion(view);
            await new Promise(resolve => setTimeout(resolve, 175));
        });
        assert.ok(currentCompletions(view.state).some(option => option.label === 'layoutVariant'));
        await act(async () => {
            closeCompletion(view);
            view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: draft } });
        });
        await act(async () => view.dispatch({ changes: { from: 0, to: draft.length, insert: draft.replace('Старая', 'Новая') } }));
        assert.equal(reopened.querySelector('button[aria-label="Свернуть атрибуты"]'), null);
        assert.deepEqual(changed, []);
        assert.match(view.state.doc.toString(), /Новая/);
        await act(async () => reopened.querySelector('[aria-label="Применить атрибуты"]').click());
        assert.equal(document.querySelector('dialog[open]'), null);
        assert.deepEqual(changed, [hidden + shown.replace('Старая', 'Новая')]);
        assert.ok(editor.can().undo());
        await act(async () => editor.commands.undo());
        assert.equal(changed.at(-1), source);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('JSX images reveal their static source only when expanded and keep MDX unchanged', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    const source = [
        '<img src="/block.png" />',
        'До <img src={"/inline.png"} alt="Схема" /> после.',
        '<img src={asset.url} />',
        '![Markdown](/markdown.png)',
    ].join('\n\n');
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const cards = [...content.querySelectorAll('[data-mdx-image-card]')];
        assert.equal(cards.length, 2);
        assert.equal(cards[1].closest('p').textContent.startsWith('До '), true);
        for (const [index, card] of cards.entries()) {
            const toggle = card.querySelector('button[aria-expanded]');
            const image = card.querySelector('img');
            assert.equal(card.querySelector('[data-mdx-component-separator]'), null);
            assert.equal(getComputedStyle(toggle).display, 'inline-flex');
            assert.equal(getComputedStyle(toggle).whiteSpace, 'nowrap');
            assert.equal(toggle.getAttribute('aria-expanded'), 'false');
            assert.equal(image.hidden, true);
            assert.equal(getComputedStyle(image).display, 'none');
            assert.equal(image.hasAttribute('src'), false);
            await act(async () => toggle.click());
            assert.equal(toggle.getAttribute('aria-expanded'), 'true');
            assert.equal(image.hidden, false);
            assert.equal(image.getAttribute('src'), index ? '/inline.png' : '/block.png');
            if (index) assert.equal(image.alt, 'Схема');
            await act(async () => toggle.click());
            assert.equal(toggle.getAttribute('aria-expanded'), 'false');
            assert.equal(image.hidden, true);
            assert.equal(getComputedStyle(image).display, 'none');
        }
        assert.ok(content.querySelector('img[src="/markdown.png"]:not([hidden])'));
        assert.equal(content.querySelectorAll('[data-mdx-component-card]').length, 3);
        assert.deepEqual(changes, []);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('expanded JSX images show loading and real dimensions until their request settles', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    const source = '<img src="/slow.png" width="640" height={480} />\n\n<img src="/failed.png" width="100%" />';
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const [slowCard, failedCard] = [...content.querySelectorAll('[data-mdx-image-card]')];
        const [slowImage, failedImage] = [slowCard, failedCard].map((card) => card.querySelector('img'));
        let complete = false;
        Object.defineProperties(slowImage, {
            complete: { get: () => complete },
            naturalWidth: { get: () => complete ? 1280 : 0 },
            naturalHeight: { get: () => complete ? 960 : 0 },
        });
        assert.equal(slowImage.style.width, '640px');
        assert.equal(slowImage.style.height, '480px');
        assert.equal(failedImage.style.width, '100%');
        const slowToggle = slowCard.querySelector('button[aria-expanded]');
        const shownStatus = (card) => card.querySelector('[role="status"]:not([hidden])');
        const shownSize = (card) => card.querySelector('[data-mdx-image-size]:not([hidden])');

        assert.equal(shownStatus(slowCard), null);
        assert.equal(shownSize(slowCard), null);
        await act(async () => slowToggle.click());
        assert.equal(shownStatus(slowCard)?.textContent, 'Загрузка изображения…');
        assert.equal(shownSize(slowCard)?.textContent, '640 × 480');
        await act(async () => slowToggle.click());
        assert.equal(shownStatus(slowCard), null);
        assert.equal(shownSize(slowCard), null);
        complete = true;
        await act(async () => slowToggle.click());
        assert.equal(shownStatus(slowCard), null);
        assert.equal(shownSize(slowCard)?.textContent, '640 × 480');

        const failedToggle = failedCard.querySelector('button[aria-expanded]');
        await act(async () => failedToggle.click());
        assert.equal(shownStatus(failedCard)?.textContent, 'Загрузка изображения…');
        assert.equal(shownSize(failedCard)?.textContent, '100%');
        await act(async () => failedImage.dispatchEvent(new window.Event('error')));
        assert.equal(shownStatus(failedCard), null);

        complete = false;
        await act(async () => slowToggle.click());
        await act(async () => slowToggle.click());
        assert.equal(shownStatus(slowCard)?.textContent, 'Загрузка изображения…');
        complete = true;
        await act(async () => slowImage.dispatchEvent(new window.Event('load')));
        assert.equal(shownStatus(slowCard), null);
        assert.equal(shownSize(slowCard)?.textContent, '640 × 480');
        assert.deepEqual(changes, []);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('Вставить как код converts selected MDX, preserves neighbors and supports undo', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    const snippet = '<p>test</p>';
    const source = '# Заголовок\n\n`' + snippet + '`\n\nПосле  __как было__\n';
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const editor = content.editor;
        const button = container.querySelector('button[aria-label="Вставить как код"]');
        assert.ok(button);
        assert.equal(button.disabled, true);
        let position;
        editor.state.doc.descendants((node, pos) => { if (node.text === snippet) position = pos; });
        await act(async () => editor.commands.setTextSelection({ from: position, to: position + snippet.length }));
        assert.equal(button.disabled, false);
        await act(async () => button.click());
        assert.ok(content.querySelector('[data-mdx-component]'));
        assert.equal(changes.at(-1), source.replace('`' + snippet + '`', snippet));
        assert.equal(button.disabled, true);
        await act(async () => editor.commands.undo());
        assert.equal(changes.at(-1), source);
        await act(async () => editor.commands.setTextSelection({ from: position, to: position + snippet.length }));
        const pressE = new window.KeyboardEvent('keydown', { key: 'e', bubbles: true, cancelable: true });
        await act(async () => content.dispatchEvent(pressE));
        assert.equal(pressE.defaultPrevented, true);
        assert.equal(changes.at(-1), source.replace('`' + snippet + '`', snippet));
        const withoutSelection = new window.KeyboardEvent('keydown', { key: 'e', bubbles: true, cancelable: true });
        await act(async () => content.dispatchEvent(withoutSelection));
        assert.equal(withoutSelection.defaultPrevented, false);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('Вставить как код preserves inline position and rejects invalid MDX without changing the field', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    const source = 'До `<Badge tone="dark" />` после. `<Broken>`';
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const editor = content.editor;
        const button = container.querySelector('button[aria-label="Вставить как код"]');
        assert.ok(button.querySelector('svg'));
        assert.equal(button.textContent, '');
        const select = async (text) => {
            let from;
            editor.state.doc.descendants((node, pos) => { if (node.text === text) from = pos; });
            await act(async () => editor.commands.setTextSelection({ from, to: from + text.length }));
        };

        await select('<Badge tone="dark" />');
        await act(async () => button.click());
        assert.ok(content.querySelector('p span[data-mdx-component-card]'));
        assert.deepEqual(changes, [source.replace('`<Badge tone="dark" />`', '<Badge tone="dark" />')]);
        await select('<Broken>');
        await act(async () => button.click());
        assert.match((await waitForDialog()).textContent, /Не удалось разобрать выделенный текст/);
        assert.equal(changes.length, 1);
        assert.equal(content.querySelector('code').textContent, '<Broken>');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('component card opens the popup with its boolean attribute', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: '<DsplS p={"2x"} bold={false} data-check="after" />',
            visualModeEnabled: true, defaultVisualMode: true,
            attributeControls: { checkbox: ({ checked, label, disabled }) => React.createElement('button', {
                role: 'checkbox', disabled, 'aria-checked': checked, 'aria-label': label,
            }) },
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const card = content.querySelector('[data-mdx-component-card-label]');
        assert.equal(card.textContent, 'DsplS');
        const count = card.parentElement.querySelector('[data-mdx-attribute-count]');
        assert.equal(count.textContent, '3');
        assert.notEqual(getComputedStyle(count).display, 'none');
        assert.ok(!content.querySelector('[role="checkbox"]'));
        await act(async () => card.click());
        const dialog = document.querySelector('dialog[open]');
        assert.ok(dialog);
        assert.equal(content.getAttribute('contenteditable'), 'false');
        assert.equal(count.textContent, '3');
        assert.notEqual(getComputedStyle(count).display, 'none');
        assert.notEqual(getComputedStyle(card.parentElement.querySelector('[data-mdx-component-separator]')).display, 'none');
        assert.equal(dialog.querySelector('button[role="checkbox"][aria-label="Флаг: bold"]')?.getAttribute('aria-checked'), 'false');
        assert.deepEqual(changes, []);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('leaf component card shows pointer and opens settings from the entire card', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: 'До <Badge /> после', visualModeEnabled: true, defaultVisualMode: true,
            components: { Badge: [] }, onChange() {},
        })));
        const content = await waitForContent(container);
        const card = content.querySelector('[data-mdx-component-card]');
        assert.equal(getComputedStyle(card).cursor, 'pointer');
        assert.notEqual(getComputedStyle(card).marginInlineEnd, '');
        await act(async () => card.click());
        assert.equal((await waitForDialog()).querySelector('h2').textContent, 'Атрибуты компонента Badge');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('known childless cards show a plain attribute count and keep settings on the card', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX',
            value: '<Badge tone="green" />\n\n<Badge tone="blue"></Badge>\n\n<Unknown />\n\n<Panel />',
            visualModeEnabled: true, defaultVisualMode: true,
            components: { Badge: [{ name: 'tone', type: 'string' }], Panel: [{ name: 'children', type: 'ReactNode' }] },
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const cards = [...content.querySelectorAll('[data-mdx-component-card]')];
        assert.equal(cards.length, 4);
        for (const card of cards.slice(0, 2)) {
            const count = card.querySelector('[data-mdx-attribute-count]');
            assert.equal(count.textContent, '1');
            assert.equal(count.tagName, 'SPAN');
            assert.equal(getComputedStyle(count).backgroundColor, 'rgba(0, 0, 0, 0)');
            assert.equal(card.querySelector('[data-mdx-component-settings]'), null);
        }
        for (const card of cards.slice(2)) {
            assert.ok(card.querySelector('button[data-mdx-component-settings]'));
        }

        await act(async () => cards[1].click());
        let dialog = await waitForDialog();
        assert.equal(dialog.querySelector('h2').textContent, 'Атрибуты компонента Badge');
        await act(async () => dialog.querySelector('button[aria-label="Закрыть атрибуты"]').click());
        assert.equal(cards[0].tabIndex, 0);
        await act(async () => content.editor.commands.setNodeSelection(0));
        await act(async () => cards[0].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
        dialog = await waitForDialog();
        assert.equal(dialog.querySelector('h2').textContent, 'Атрибуты компонента Badge');
        assert.deepEqual(changes, []);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('self-closing components offer children only when declared and preserve attributes', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    const source = 'До <Card title="тест" /> и <Badge /> после';
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            components: {
                Card: [{ name: 'children', type: 'ReactNode', possibleTypes: [], possibleValues: [] }],
                Badge: [],
            },
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const cards = [...content.querySelectorAll('[data-mdx-component-card]')];
        const add = cards[0].querySelector('button[aria-label="Добавить потомка"]');
        assert.ok(add);
        assert.equal(add.title, 'Добавить потомка');
        assert.equal(cards[1].querySelector('button[aria-label="Добавить потомка"]'), null);
        await act(async () => add.click());
        assert.equal(changes.at(-1), 'До <Card title="тест"></Card> и <Badge /> после');
        await act(async () => content.editor.commands.insertContent('дочерний текст'));
        assert.equal(changes.at(-1), 'До <Card title="тест">дочерний текст</Card> и <Badge /> после');
        await act(async () => content.editor.commands.undo());
        await act(async () => content.editor.commands.undo());
        assert.equal(changes.at(-1), source);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('component child conversion preserves list source and remains editable after reopen', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const source = '- Первый **важный**\n- <Card />\n- Не трогать __разметку__';
    const components = { Card: [{ name: 'children', type: 'ReactNode', possibleTypes: [], possibleValues: [] }] };
    const changes = [];
    const render = (value) => React.createElement(Editor, {
        name: 'MDX', value, components, visualModeEnabled: true, defaultVisualMode: true,
        onChange: ({ target }) => changes.push(target.value),
    });
    try {
        await act(async () => root.render(render(source)));
        const content = await waitForContent(container);
        await act(async () => content.querySelector('button[aria-label="Добавить потомка"]').click());
        const expected = source.replace('<Card />', '<Card></Card>');
        assert.equal(changes.at(-1), expected);
        await act(async () => root.unmount());
        const nextRoot = createRoot(container);
        await act(async () => nextRoot.render(render(expected)));
        const reopened = await waitForContent(container);
        const child = reopened.querySelector('[data-mdx-component-content]');
        assert.ok(child);
        assert.equal(child.hidden, false);
        await act(async () => nextRoot.unmount());
    } finally {
        if (container.isConnected) container.remove();
    }
});

test('visual component completion uses the manifest and inserts one undoable component', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const source = 'Начало\n\nКонец  __как было__\n';
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            components: { Badge: [], Card: { title: 'Карточка', description: 'Описание', attributes: [] } },
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const editor = content.editor;
        await act(async () => editor.commands.setTextSelection(3));
        await act(async () => content.focus());
        const button = container.querySelector('button[aria-label="Добавить компонент"]');
        const toolbar = container.querySelector('[aria-label="Форматирование MDX"]');
        assert.equal([...toolbar.querySelectorAll('button')].at(-1) === button, true);
        assert.equal(button.textContent, 'Добавить компонент');
        assert.ok(button);
        await act(async () => button.click());
        const picker = await waitForDialog();
        assert.equal(picker.querySelector('h2').textContent, 'Вставить компонент');
        assert.equal(container.querySelector('[role="listbox"]'), null);
        const input = picker.querySelector('input[role="combobox"]');
        const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
        await act(async () => {
            setValue.call(input, 'ca');
            input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        });
        const labels = () => Array.from(picker.querySelectorAll('[role="option"]')).map(node => node.textContent);
        assert.deepEqual(labels(), ['Card (Карточка)Описание']);
        await act(async () => {
            setValue.call(input, 'карточ');
            input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        });
        assert.deepEqual(labels(), ['Card (Карточка)Описание']);
        await act(async () => input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
        assert.deepEqual(changes, [source.replace('Начало', 'На<Card />чало')]);
        await act(async () => editor.commands.undo());
        assert.equal(changes.at(-1), source);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('Ctrl+I opens the component picker without changing formatting', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: 'Текст', visualModeEnabled: true, defaultVisualMode: true,
            components: { Card: [] }, onChange: () => {},
        })));
        const content = await waitForContent(container);
        await act(async () => content.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
            key: 'i', code: 'KeyI', ctrlKey: true, bubbles: true, cancelable: true,
        })));
        assert.equal(document.querySelector('dialog[open] h2')?.textContent, 'Вставить компонент');
        assert.equal(content.editor.isActive('italic'), false);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('Windows displays Ctrl+Space and opens the component picker with it', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const originalPlatform = Object.getOwnPropertyDescriptor(navigator, 'platform');
    Object.defineProperty(navigator, 'platform', { configurable: true, value: 'Win32' });
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: 'Текст', visualModeEnabled: true, defaultVisualMode: true,
            components: { Card: [] }, onChange: () => {},
        })));
        const content = await waitForContent(container);
        const help = container.querySelector('details').textContent;
        assert.match(help, /Ctrl\+Space — добавить компонент/);
        assert.doesNotMatch(help, /Win\+I|Cmd\+/);
        await act(async () => content.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
            key: ' ', code: 'Space', ctrlKey: true, bubbles: true, cancelable: true,
        })));
        assert.equal(document.querySelector('dialog[open] h2')?.textContent, 'Вставить компонент');
    } finally {
        if (originalPlatform) Object.defineProperty(navigator, 'platform', originalPlatform);
        else delete navigator.platform;
        await act(async () => root.unmount());
        container.remove();
    }
});

test('component picker appends to the document when the editor has no focus', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    const source = 'Первый\n\nПоследний\n';
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            components: { Card: [] }, onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const trigger = container.querySelector('button[aria-label="Добавить компонент"]');
        await act(async () => content.editor.commands.setTextSelection(3));
        await act(async () => trigger.focus());
        await act(async () => trigger.click());
        await act(async () => (await waitForDialog()).querySelector('button[role="option"]').click());
        assert.equal(changes.at(-1), 'Первый\n\nПоследний\n\n<Card />\n');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('the component picker inserts beside a code block when the cursor is inside code', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const source = '```js\nconst n = 1;\n```\n\nПосле блока\n';
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            components: { Card: [{ name: 'children', type: 'ReactNode', possibleTypes: [], possibleValues: [] }] },
            onChange: ({ target }) => changes.push(target.value),
        })));
        const editor = (await waitForContent(container)).editor;
        await act(async () => editor.commands.setTextSelection(5));
        await act(async () => editor.view.dom.focus());
        await act(async () => container.querySelector('button[aria-label="Добавить компонент"]').click());
        await act(async () => document.querySelector('button[role="option"]').click());
        assert.equal(changes.at(-1), source.replace('После блока', '<Card></Card>\n\nПосле блока'));
        await act(async () => editor.commands.undo());
        assert.equal(changes.at(-1), source);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('component insertion is immediate and missing required attributes are nonblocking', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: 'Текст', visualModeEnabled: true, defaultVisualMode: true,
            components: {
                Card: [
                    { name: 'tone', type: 'string', required: true, possibleTypes: [], possibleValues: [] },
                    { name: 'size', type: 'string', required: false, possibleTypes: [], possibleValues: [] },
                ],
                Badge: [{ name: 'tone', type: 'string', required: false, possibleTypes: [], possibleValues: [] }],
            },
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const selectComponent = async (name) => {
            await act(async () => content.editor.commands.setTextSelection(3));
            await act(async () => content.focus());
            await act(async () => container.querySelector('button[aria-label="Добавить компонент"]').click());
            const picker = await waitForDialog();
            const option = [...picker.querySelectorAll('button[role="option"]')].find((node) => node.textContent === name);
            await act(async () => option.click());
        };
        await selectComponent('Card');
        const cancelled = await waitForDialog();
        await act(async () => cancelled.querySelector('button[aria-label="Закрыть атрибуты"]').click());
        assert.equal(document.querySelector('dialog[open]'), null);
        assert.deepEqual(changes, ['Те<Card />кст']);
        await act(async () => content.editor.commands.undo());
        assert.equal(changes.at(-1), 'Текст');
        await selectComponent('Card');
        const attributes = await waitForDialog();
        assert.equal(attributes.querySelector('h2').textContent, 'Атрибуты компонента Card');
        assert.equal(changes.at(-1), 'Те<Card />кст');
        const apply = attributes.querySelector('button[aria-label="Применить атрибуты"]');
        assert.equal(apply.disabled, false);
        assert.equal(apply.dataset.mdxFieldErrors, 'true');
        const tone = attributes.querySelector('input[aria-label="tone"]');
        assert.ok(tone);
        assert.equal(attributes.querySelector('input[aria-label="size"]'), null);
        assert.equal(tone.getAttribute('aria-invalid'), 'true');
        assert.equal(attributes.querySelector('[role="alert"]').textContent, 'Обязательный атрибут');
        await act(async () => apply.click());
        assert.equal(document.querySelector('dialog[open]'), null);
        assert.equal(changes.at(-1), 'Те<Card />кст');
        await act(async () => container.querySelector('button[aria-label="Атрибуты компонента"]').click());
        const editing = await waitForDialog();
        assert.equal(editing.querySelector('input[aria-label="tone"]').getAttribute('aria-invalid'), 'true');
        assert.equal(editing.querySelector('button[aria-label="Применить атрибуты"]').disabled, false);
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        const enter = async (input, value) => act(async () => {
            setter.call(input, value);
            input.dispatchEvent(new window.Event('input', { bubbles: true }));
        });
        const add = editing.querySelector('input[aria-label="Добавить атрибут"]');
        const options = [...editing.querySelectorAll('datalist option')].map(({ value }) => value);
        assert.deepEqual(options, ['size']);
        await enter(add, 'size');
        await act(async () => [...editing.querySelectorAll('button')].find((button) => button.textContent === 'Добавить').click());
        await enter(editing.querySelector('input[aria-label="size"]'), 'large');
        await enter(editing.querySelector('input[aria-label="tone"]'), 'warm');
        assert.equal(editing.querySelector('[role="alert"]'), null);
        assert.equal(editing.querySelector('button[aria-label="Применить атрибуты"]').dataset.mdxFieldErrors, undefined);
        await act(async () => editing.querySelector('button[aria-label="Применить атрибуты"]').click());
        assert.equal(document.querySelector('dialog[open]'), null);
        assert.equal(changes.at(-1), 'Те<Card size="large" tone="warm" />кст');
        await act(async () => content.editor.commands.undo());
        await act(async () => content.editor.commands.undo());
        assert.equal(changes.at(-1), 'Текст');
        await selectComponent('Badge');
        assert.equal(document.querySelector('dialog[open]'), null);
        assert.equal(changes.at(-1), 'Те<Badge />кст');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('component insertion in an empty list item preserves its marker and undo stays separate from typing', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const source = '- До\n-\n- После\n';
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            components: { Card: [{ name: 'children', type: 'ReactNode', possibleTypes: [], possibleValues: [] }] },
            onChange: ({ target }) => changes.push(target.value),
        })));
        const editor = (await waitForContent(container)).editor;
        let emptyItem;
        editor.state.doc.descendants((node, position, parent) => {
            if (node.type.name === 'paragraph' && !node.content.size && parent.type.name === 'listItem') emptyItem = position + 1;
        });
        await act(async () => editor.commands.setTextSelection(emptyItem));
        await act(async () => editor.view.dom.focus());
        await act(async () => container.querySelector('button[aria-label="Добавить компонент"]').click());
        await act(async () => (await waitForDialog()).querySelector('button[role="option"]').click());
        const inserted = '- До\n- <Card></Card>\n- После\n';
        assert.equal(changes.at(-1), inserted);
        await act(async () => editor.commands.insertContent('текст'));
        assert.match(changes.at(-1), /текст/);
        await act(async () => editor.commands.undo());
        assert.equal(changes.at(-1), inserted);
        await act(async () => editor.commands.undo());
        assert.equal(changes.at(-1), source);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('Enter and Shift+Enter open a paragraph before a block at the document boundary', async () => {
    const { GapCursor } = require('@tiptap/pm/gapcursor');
    const { NodeSelection } = require('@tiptap/pm/state');
    for (const [block, selection] of [
        ['<Card tone="warm" />', doc => new GapCursor(doc.resolve(0))],
        ['| Title |\n| --- |\n| data |', doc => NodeSelection.create(doc, 0)],
    ]) {
        for (const shiftKey of [false, true]) {
            const container = document.createElement('div');
            document.body.append(container);
            const root = createRoot(container);
            const changes = [];
            try {
                await act(async () => root.render(React.createElement(Editor, {
                    name: 'MDX', value: block, visualModeEnabled: true, defaultVisualMode: true,
                    onChange: ({ target }) => changes.push(target.value),
                })));
                const content = await waitForContent(container);
                const { editor } = content;
                await act(async () => editor.view.dispatch(editor.state.tr.setSelection(selection(editor.state.doc))));
                await act(async () => content.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
                    key: 'Enter', code: 'Enter', shiftKey, bubbles: true, cancelable: true,
                })));
                assert.equal(editor.state.selection.$from.parent.type.name, 'paragraph');
                assert.equal(editor.state.doc.firstChild.childCount, shiftKey ? 1 : 0);
                await act(async () => editor.commands.insertContent('Текст'));
                assert.equal(changes.at(-1), (shiftKey ? '<br />' : '') + 'Текст\n\n' + block);
                assert.equal(document.querySelector('dialog[open]'), null);
            } finally {
                await act(async () => root.unmount());
                container.remove();
            }
        }
    }
});

test('Shift+Enter before a selected inline JSX component preserves the component', async () => {
    const { NodeSelection } = require('@tiptap/pm/state');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: 'До <Card /> после', visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const { editor } = content;
        let position;
        editor.state.doc.descendants((node, pos) => {
            if (node.attrs.label === 'Card') position = pos;
        });
        await act(async () => editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, position))));
        await act(async () => content.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
            key: 'Enter', shiftKey: true, bubbles: true, cancelable: true,
        })));
        assert.deepEqual(changes, ['До <br /><Card /> после']);
        assert.equal(document.querySelector('dialog[open]'), null);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('Shift+Enter works inside a Markdown table cell and preserves neighboring cells', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const source = '| Left | Right |\n| --- | --- |\n| Первый | Второй |\n';
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const editor = content.editor;
        let splitAt;
        editor.state.doc.descendants((node, pos) => {
            if (node.isText && node.text === 'Первый') splitAt = pos + 3;
        });
        await act(async () => editor.commands.setTextSelection(splitAt));
        const event = new dom.window.KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', shiftKey: true, bubbles: true, cancelable: true });
        await act(async () => {
            editor.view.someProp('handleKeyDown', handle => handle(editor.view, event));
        });
        assert.equal(changes.at(-1), source.replace('Первый', 'Пер<br />вый'));
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('toolbar starts with history actions and exposes accessible tooltips', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: 'Текст', visualModeEnabled: true, defaultVisualMode: true,
            onChange: () => {}, fragments: [{ Title: 'Пример', Content: 'x' }],
        })));
        await waitForContent(container);
        const toolbar = container.querySelector('[aria-label="Форматирование MDX"]');
        assert.deepEqual(Array.from(toolbar.querySelectorAll('button')).slice(0, 2).map(button => button.getAttribute('aria-label')), ['Отменить', 'Повторить']);
        for (const button of container.querySelectorAll('[aria-label="Форматирование MDX"] button, button[aria-label="Визуальный режим"], button[aria-label="Форматировать"], button[aria-label="Предпросмотр"]')) {
            const id = button.getAttribute('aria-describedby');
            assert.ok(id, `Подсказка отсутствует: ${button.getAttribute('aria-label')}`);
            assert.equal(document.getElementById(id)?.getAttribute('role'), 'tooltip');
        }
        assert.match(document.getElementById(toolbar.querySelector('button[aria-label="Отменить"]').getAttribute('aria-describedby')).textContent, /Z/);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('preview counter and highlight persist through edits until the current preview responds', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const source = 'До\n\n<Badge />\n';
    const origin = 'https://stories.example.test';
    const error = { type: 'error', ruleId: 'missing-component', line: 3, column: 1, message: 'Компонент "Badge" не найден' };
    const calls = [];
    const components = { Badge: [] };
    let currentSource = source;
    try {
        function Field() {
            const [value, setValue] = React.useState(source);
            return React.createElement(Editor, {
                name: 'MDX', value, visualModeEnabled: true, defaultVisualMode: true,
                previewUrl: origin + '/iframe.html', components,
                autoFixAdapter: { async fix(input, errors) { calls.push({ input, errors }); return { fixedSource: input, changes: [] }; } },
                onChange: ({ target }) => {
                    currentSource = target.value;
                    setValue(target.value);
                },
            });
        }
        await act(async () => root.render(React.createElement(Field)));
        const visual = await waitForContent(container);
        const frame = document.querySelector('iframe[src="' + origin + '/iframe.html"]');
        assert.ok(frame);
        const send = (data) => act(async () => window.dispatchEvent(new window.MessageEvent('message', {
            origin, source: frame.contentWindow, data,
        })));
        const report = (mdxSource, mdxDiagnostics) => send({ mdxSource, mdxDiagnostics });
        const counter = () => container.querySelector('[aria-label="Ошибки MDX"]');
        const counterText = () => counter()?.querySelector('span[aria-hidden="true"]');
        const summary = () => container.querySelector('[data-mdx-visual-surface] summary')?.textContent;
        await send({ mdxError: JSON.stringify(error) });
        assert.equal(Boolean(counter()), false);
        assert.equal(summary(), undefined);
        await report(source, [error]);
        assert.equal(counter()?.textContent.trim(), '1');
        const firstCount = counterText();
        assert.ok(firstCount);
        const badge = visual.querySelector('[data-mdx-component-card]');
        assert.equal(badge?.getAttribute('data-mdx-diagnostic'), 'error');

        const editor = visual.editor;
        await act(async () => {
            editor.view.dispatch(editor.state.tr.insert(editor.state.doc.content.size, editor.schema.nodes.paragraph.create()));
        });
        assert.ok(visual.querySelector('[data-mdx-diagnostic="error"]'));
        await act(async () => {
            editor.commands.insertContentAt(0, { type: 'paragraph', content: [{ type: 'text', text: 'Первый абзац' }] });
        });
        assert.notEqual(currentSource, source);
        assert.equal(counter()?.textContent.trim(), '1');
        assert.equal(summary(), 'Замечания предпросмотра (1)');
        assert.ok(counterText() === firstCount);
        assert.equal(badge.getAttribute('data-mdx-diagnostic'), 'error');
        assert.equal(badge.isConnected, true);
        assert.equal(container.querySelector('details li button'), null);
        await report(source, []);
        await send({ mdxError: null });
        await send({ mdxValidationId: 'attribute-validation', mdxSource: currentSource, mdxDiagnostics: [] });
        assert.equal(counter()?.textContent.trim(), '1');

        await act(async () => counter().click());
        const dialog = document.querySelector('dialog[open]');
        assert.equal(dialog.querySelector('ol button'), null);
        assert.doesNotMatch(dialog.querySelector('ol').textContent, /Строка 3/);
        await act(async () => [...dialog.querySelectorAll('button')].find(button => button.textContent.trim() === 'Закрыть').click());
        await act(async () => container.querySelector('[aria-label="Исправить"]').click());
        assert.deepEqual(calls, [{ input: currentSource, errors: [] }]);

        await report(currentSource, [{ ...error, line: 5 }]);
        assert.equal(counter()?.textContent.trim(), '1');
        assert.match(container.querySelector('details li button')?.textContent ?? '', /Строка 5/);
        assert.ok(counterText() === firstCount);
        await report(currentSource, [{ ...error, line: 5 }, { message: 'Другая ошибка', type: 'error' }]);
        assert.equal(counter()?.textContent.trim(), '2');
        const changedCount = counterText();
        assert.ok(changedCount && changedCount !== firstCount);
        await report(currentSource, [{ ...error, line: 5 }, { message: 'Обновлённое сообщение', type: 'error' }]);
        assert.ok(counterText() === changedCount);
        await report(currentSource, []);
        assert.equal(counter(), null);
        assert.equal(summary(), undefined);
        assert.equal(visual.querySelector('[data-mdx-diagnostic]'), null);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('an entire catalogue fragment is shown on one line and an opaque label has a compact background', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const fragment = { Title: 'Блок подписки', Content: '<Panel>\n\nПодписка\n\n</Panel>\n\n**Подробнее**' };
    const source = `До\n\n${fragment.Content}\n\n{/* Комментарий */}\n\nПосле\n`;
    const changes = [];
    try {
        const config = {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        };
        await act(async () => root.render(React.createElement(Editor, config)));
        const content = await waitForContent(container);
        assert.equal(content.querySelector('[data-mdx-fragment]'), null);
        await act(async () => root.render(React.createElement(Editor, { ...config, fragments: [fragment] })));
        const card = container.querySelector('[data-mdx-fragment]');
        assert.ok(card);
        assert.equal(card.textContent, 'Фрагмент: Блок подписки');
        assert.equal(card.tagName, 'DIV');
        assert.equal(container.querySelector('[data-mdx-component]'), null);
        const comment = container.querySelector('[data-mdx-opaque]');
        assert.equal(comment.tagName, 'DIV');
        assert.equal(getComputedStyle(comment).maxWidth, '100%');
        assert.equal(getComputedStyle(card).maxWidth, '100%');
        await act(async () => card.click());
        assert.ok(card.classList.contains('ProseMirror-selectednode'));
        await act(async () => card.closest('.tiptap').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })));
        assert.ok(!container.querySelector('[data-mdx-fragment]'));
        assert.equal(changes.at(-1), 'До\n\n{/* Комментарий */}\n\nПосле\n');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('double-click opens the nested component attributes and shows both counts', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const source = '<ResponsiveStyle rules={{ mobile: true }}>\n\n<BlogTable compact items={[1, 2]}>\n\nТекст\n\n</BlogTable>\n\n</ResponsiveStyle>';
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const outer = content.querySelector('[aria-label="Свернуть ResponsiveStyle"]');
        const inner = content.querySelector('[aria-label="Свернуть BlogTable"]');
        assert.equal(outer.parentElement.querySelector('[data-mdx-attribute-count]')?.textContent.trim(), '1');
        assert.equal(inner.parentElement.querySelector('[data-mdx-attribute-count]')?.textContent.trim(), '2');
        await act(async () => inner.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true })));
        assert.ok(document.querySelector('dialog[open] [aria-label="Атрибуты компонента BlogTable"]'));
        assert.deepEqual(changes, []);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('settings buttons open the correct nested or inline component without folding it', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const source = '<Panel>\n\nТекст <Badge kind="short" /> дальше\n\n</Panel>\n';
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const fold = content.querySelector('button[aria-label="Свернуть Panel"]');
        const panelSettings = content.querySelector('button[aria-label="Настройки компонента Panel"]');
        const badgeSettings = content.querySelector('button[aria-label="Настройки компонента Badge"]');
        assert.ok(panelSettings && badgeSettings);
        assert.ok(badgeSettings.closest('p'));
        const header = panelSettings.parentElement;
        assert.equal(header, fold.parentElement);
        assert.equal(header.querySelector('[data-mdx-component-separator]'), null);
        assert.equal(getComputedStyle(fold).outline, 'none');
        assert.equal(getComputedStyle(fold).backgroundColor, 'rgba(0, 0, 0, 0)');
        assert.equal(getComputedStyle(header).alignItems, 'stretch');
        assert.equal(parseFloat(getComputedStyle(header).gap), 0);
        assert.equal(getComputedStyle(panelSettings).borderRadius, '4px');
        assert.equal(getComputedStyle(panelSettings).borderWidth, '0px');
        assert.equal(getComputedStyle(header.nextElementSibling).marginBlockStart, '0.35em');
        await act(async () => panelSettings.click());
        const dialog = document.querySelector('dialog[open]');
        assert.equal(dialog.querySelector('h2').textContent, 'Атрибуты компонента Panel');
        assert.equal(fold.getAttribute('aria-expanded'), 'true');
        await act(async () => dialog.dispatchEvent(new window.Event('cancel', { cancelable: true })));
        await act(async () => fold.click());
        const folded = fold.closest('[data-mdx-component]');
        assert.equal(getComputedStyle(folded).borderColor, 'transparent');
        await act(async () => fold.click());
        await act(async () => badgeSettings.click());
        assert.equal(document.querySelector('dialog[open] h2').textContent, 'Атрибуты компонента Badge');
        assert.deepEqual(changes, []);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('the active JSX component and its parents are marked, with siblings excluded', async () => {
    const source = '<Grid>\n\n<Cell>\n\n<Banner>Данные</Banner>\n\n</Cell>\n\n<Cell>Сосед</Cell>\n\n</Grid>';
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange() {},
        })));
        const content = await waitForContent(container);
        const groups = [...content.querySelectorAll('[data-mdx-component]')];
        const editor = content.editor;
        let bannerText;
        editor.state.doc.descendants((node, pos) => { if (node.text === 'Данные') bannerText = pos + 1; });
        await act(async () => editor.commands.setTextSelection(bannerText));
        assert.deepEqual(groups.map((group) => group.getAttribute('data-mdx-parent-level')), ['2', '1', null, null]);
        assert.deepEqual(groups.map((group) => group.hasAttribute('data-mdx-active-component')), [false, false, true, false]);
        let siblingText;
        let bannerPosition;
        editor.state.doc.descendants((node, pos) => {
            if (node.text === 'Сосед') siblingText = pos + 1;
            if (node.attrs.name === 'Banner') bannerPosition = pos;
        });
        await act(async () => editor.commands.setTextSelection(siblingText));
        assert.deepEqual(groups.map((group) => group.hasAttribute('data-mdx-active-component')), [false, false, false, true]);
        assert.deepEqual(groups.map((group) => group.getAttribute('data-mdx-parent-level')), ['1', null, null, null]);
        await act(async () => editor.commands.setNodeSelection(bannerPosition));
        assert.deepEqual(groups.map((group) => group.hasAttribute('data-mdx-active-component')), [false, false, true, false]);
        assert.deepEqual(groups.map((group) => group.getAttribute('data-mdx-parent-level')), ['2', '1', null, null]);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('inline components with content line breaks occupy the full row', async () => {
    const source = 'Текст <span>одна строка</span> дальше <h2>Первая<br />вторая</h2> и <Badge>текст\nпродолжение</Badge>.';
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange() {},
        })));
        const content = await waitForContent(container);
        const multiline = content.querySelector('[aria-label="Свернуть h2"]').closest('[data-mdx-component]');
        const inline = content.querySelector('[aria-label="Свернуть span"]').closest('[data-mdx-component]');
        const literal = content.querySelector('[aria-label="Свернуть Badge"]').closest('[data-mdx-component]');
        assert.equal(multiline.hasAttribute('data-mdx-multiline'), true);
        assert.equal(getComputedStyle(multiline).width, '100%');
        assert.equal(inline.hasAttribute('data-mdx-multiline'), false);
        assert.equal(literal.hasAttribute('data-mdx-multiline'), true);
        assert.ok(content.querySelector('[data-mdx-multiline] [data-mdx-component-content] br'));
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('selecting an unchanged fragment in visual mode inserts a linked card and undo removes the link', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    const fragment = { Title: 'Связанный блок', Content: '**Содержимое**', documentId: 'common-fragment' };
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: 'До\n',
            visualModeEnabled: true, defaultVisualMode: true, fragments: [fragment],
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const button = container.querySelector('button[aria-label="Фрагменты"]');
        assert.ok(button);
        await act(async () => button.click());
        await act(async () => container.querySelector('button[aria-label="Вставить фрагмент Связанный блок"]').click());
        assert.equal(content.querySelector('[data-mdx-fragment-id="common-fragment"]').textContent, 'Фрагмент: Связанный блок');
        assert.equal(changes.at(-1), 'До\n\n{/* mdx-fragment:common-fragment */}\n');
        await act(async () => content.editor.commands.undo());
        assert.equal(changes.at(-1), 'До\n');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('fragment insertion in a controlled editor reveals the new card after closing the picker', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const fragment = { Title: 'Связанный блок', Content: '**Содержимое**', documentId: 'linked-fragment' };
    const fragments = [fragment];
    const paragraphs = Array.from({ length: 40 }, (_, index) => `Абзац ${index + 1}.`).join('\n\n');
    const source = `${paragraphs}\n\n<Panel>\n\nМесто вставки.\n\n</Panel>\n`;
    const expected = source.replace('Место вставки.', 'Место вставки.\n\n{/* mdx-fragment:linked-fragment */}');
    const changes = [];
    const revealed = [];
    const previousScroll = window.HTMLElement.prototype.scrollIntoView;
    window.HTMLElement.prototype.scrollIntoView = function () {
        if (this.dataset.mdxFragmentId === fragment.documentId) {
            revealed.push({ element: this, hidden: Boolean(this.closest('[hidden]')) });
        }
    };
    const ControlledEditor = () => {
        const [value, setValue] = React.useState(source);
        return React.createElement(Editor, {
            name: 'MDX', value, visualModeEnabled: true, defaultVisualMode: true, fragments,
            onChange: ({ target }) => {
                changes.push(target.value);
                setValue(target.value);
            },
        });
    };
    try {
        await act(async () => root.render(React.createElement(ControlledEditor)));
        const content = await waitForContent(container);
        const editor = content.editor;
        let insertionPoint;
        editor.state.doc.descendants((node, pos) => {
            if (node.text === 'Место вставки.') insertionPoint = pos + 1;
        });
        assert.ok(insertionPoint);
        await act(async () => {
            editor.commands.setTextSelection(insertionPoint);
            editor.view.focus();
        });
        const picker = container.querySelector('button[aria-label="Фрагменты"]');
        await act(async () => picker.click());
        await act(async () => container.querySelector('button[aria-label="Вставить фрагмент Связанный блок"]').focus());
        await act(async () => container.querySelector('button[aria-label="Вставить фрагмент Связанный блок"]').click());
        assert.equal(picker.getAttribute('aria-expanded'), 'false');
        assert.equal(changes.at(-1), expected);
        const card = content.querySelector('[data-mdx-fragment-id="linked-fragment"]');
        assert.equal(card?.textContent, 'Фрагмент: Связанный блок');
        assert.equal(editor.state.selection.node.attrs.fragmentId, fragment.documentId);
        assert.equal(revealed.length, 1);
        assert.equal(revealed[0].element, card);
        assert.equal(revealed[0].hidden, false);
        await act(async () => editor.commands.undo());
        assert.equal(changes.at(-1), source);
        assert.equal(content.querySelector('[data-mdx-fragment-id="linked-fragment"]'), null);
    } finally {
        await act(async () => root.unmount());
        window.HTMLElement.prototype.scrollIntoView = previousScroll;
        container.remove();
    }
});

test('a fragment inserts after a compact JSX block when its inner position cannot be serialized', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const block = '<div>первый второй третий</div>';
    const source = `${block}\n\nПосле.\n`;
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            fragments: [{ Title: 'Проверка подписки', Content: 'Текст', documentId: 'subscription' }],
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const editor = content.editor;
        let cursor;
        editor.state.doc.descendants((node, pos) => {
            if (node.text === 'первый второй третий') cursor = pos + node.text.length;
        });
        assert.ok(cursor);
        await act(async () => {
            editor.commands.setTextSelection(cursor);
            editor.view.focus();
        });
        await act(async () => container.querySelector('button[aria-label="Фрагменты"]').click());
        await act(async () => container.querySelector('button[aria-label="Вставить фрагмент Проверка подписки"]').click());
        assert.equal(document.querySelector('dialog[open]')?.textContent, undefined);
        assert.equal(changes.at(-1), `${block}\n\n{/* mdx-fragment:subscription */}\n\nПосле.\n`);
        assert.equal(content.querySelector('[data-mdx-fragment-id="subscription"]')?.textContent, 'Фрагмент: Проверка подписки');
        await act(async () => editor.commands.undo());
        assert.equal(changes.at(-1), source);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('an unfocused editor inserts the chosen linked fragment at the end in either mode', async () => {
    const { EditorView } = require('@codemirror/view');
    const source = 'Первый абзац.\n\nПоследний абзац.';
    for (const visual of [true, false]) {
        const container = document.createElement('div');
        document.body.append(container);
        const root = createRoot(container);
        const changes = [];
        try {
            await act(async () => root.render(React.createElement(Editor, {
                name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: visual,
                fragments: [{ Title: 'Проверка', Content: 'Текст', documentId: 'late-fragment' }],
                onChange: ({ target }) => changes.push(target.value),
            })));
            if (visual) {
                const { editor } = await waitForContent(container);
                await act(async () => editor.commands.setTextSelection(2));
                assert.equal(editor.isFocused, false);
            } else {
                const code = EditorView.findFromDOM(container.querySelector('.cm-content'));
                await act(async () => code.dispatch({ selection: { anchor: 2 } }));
                assert.equal(code.hasFocus, false);
            }
            await act(async () => container.querySelector('button[aria-label="Фрагменты"]').click());
            await act(async () => container.querySelector('button[aria-label="Вставить фрагмент Проверка"]').click());
            assert.match(changes.at(-1), /^Первый абзац\.\n\nПоследний абзац\.\n\n\{\/\* mdx-fragment:late-fragment \*\/\}\n?$/);
        } finally {
            await act(async () => root.unmount());
            container.remove();
        }
    }
});

test('a linked fragment opens its related record without changing selection or removal', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const opened = [];
    const changes = [];
    const marker = '{/* mdx-fragment:related-entry */}';
    const source = `До.\n\n${marker}\n\nНеизменённая копия.`;
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            fragments: [{ Content: 'Неизменённая копия.', Title: 'Документ', documentId: 'related-entry' }],
            onChange: ({ target }) => changes.push(target.value),
            renderFragmentAction: ({ title, documentId }) => React.createElement('button', {
                type: 'button', 'aria-label': `Открыть фрагмент ${title}`, onClick: () => opened.push(documentId),
            }),
        })));
        const content = await waitForContent(container);
        await act(async () => content.editor.commands.setTextSelection(2));
        const [linked, copied] = content.querySelectorAll('[data-mdx-fragment]');
        const button = linked.querySelector('button[aria-label="Открыть фрагмент Документ"]');
        assert.ok(button);
        assert.equal(copied.querySelector('button'), null);
        await act(async () => button.click());
        assert.deepEqual(opened, ['related-entry']);
        assert.equal(content.editor.state.selection.from, 2);
        assert.deepEqual(changes, []);
        await act(async () => linked.click());
        assert.equal(content.editor.state.selection.node.attrs.fragmentId, 'related-entry');
        await act(async () => content.dispatchEvent(new window.KeyboardEvent('keydown', {
            key: 'Delete', bubbles: true, cancelable: true,
        })));
        assert.equal(changes.at(-1), 'До.\n\nНеизменённая копия.');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('card titles retain the JSX name and follow preceding MDX comments on delete and Undo', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const source =
        '# До\n\n{/* Первый */}\n<Badge tone="green" />\n\nДо {/* Второй */} <Badge /> после.\n\n{/* Заметка */}\n';
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            components: { Badge: { title: 'Значок', attributes: [] } },
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const labels = () => [...content.querySelectorAll('[data-mdx-component-card-label]')].map((node) => node.textContent);
        const counts = () => [...content.querySelectorAll('[data-mdx-attribute-count]')].map((node) => node.textContent);
        const visibleComments = () =>
            [...content.querySelectorAll('[data-mdx-opaque][title]')]
                .filter((node) => !node.closest('[hidden]') && getComputedStyle(node).display !== 'none')
                .map((node) => node.querySelector('[data-mdx-comment-text]')?.textContent ?? node.textContent);
        assert.deepEqual(labels(), ['Badge · Первый', 'Badge · Второй']);
        assert.deepEqual(counts(), ['1', '0']);
        assert.deepEqual(visibleComments(), ['Заметка']);
        assert.deepEqual(changes, []);
        const { editor } = content;
        let comment;
        editor.state.doc.descendants((node, position) => {
            if (node.attrs.raw === '{/* Первый */}') comment = position;
        });
        await act(async () => editor.commands.setNodeSelection(comment));
        assert.deepEqual(visibleComments(), ['Первый', 'Заметка']);
        const remove = container.querySelector('button[aria-label="Удалить комментарий"]');
        assert.ok(remove);
        await act(async () => remove.click());
        assert.equal(changes.at(-1), source.replace('{/* Первый */}\n', ''));
        assert.deepEqual(labels(), ['Badge (Значок)', 'Badge · Второй']);
        assert.deepEqual(counts(), ['1', '0']);
        await act(async () => editor.commands.undo());
        assert.equal(changes.at(-1), source);
        assert.deepEqual(labels(), ['Badge · Первый', 'Badge · Второй']);
        await act(async () => editor.commands.setTextSelection(1));
        assert.deepEqual(visibleComments(), ['Заметка']);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('a selected MDX comment can be removed with the visual toolbar and restored with Undo', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const source = '# До\n\n{/* Заметка */}\n\nПосле\n';
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const editor = content.editor;
        let comment;
        const commentBadge = content.querySelector('[data-mdx-opaque]');
        assert.equal(commentBadge.querySelector('[data-mdx-comment-text]').textContent, 'Заметка');
        assert.equal(commentBadge.title, 'Этот комментарий не отображается на сайте');
        assert.ok(commentBadge.querySelector('svg'));
        editor.state.doc.descendants((node, position) => {
            if (node.attrs.label === 'Комментарий MDX') comment = position;
        });
        await act(async () => editor.commands.setNodeSelection(comment));
        const remove = container.querySelector('button[aria-label="Удалить комментарий"]');
        assert.ok(remove);
        await act(async () => remove.click());
        assert.equal(content.querySelector('[data-mdx-opaque]'), null);
        assert.equal(changes.at(-1), '# До\n\nПосле\n');
        await act(async () => editor.commands.undo());
        assert.equal(changes.at(-1), source);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('Backspace selects an adjacent inline component before deleting it', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const source = 'До <span tone="blue">внутри</span> после\n';
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const editor = content.editor;
        let edge;
        editor.state.doc.descendants((node, pos) => {
            if (node.type.name === 'mdxInlineComponent') edge = pos + node.nodeSize;
        });
        assert.ok(content.querySelector('p span[data-mdx-component]'));
        const press = () => content.dispatchEvent(new window.KeyboardEvent('keydown', {
            key: 'Backspace', bubbles: true, cancelable: true,
        }));
        await act(async () => editor.commands.setTextSelection(edge));
        await act(async () => press());
        assert.equal(editor.state.selection.node?.type.name, 'mdxInlineComponent');
        assert.deepEqual(changes, []);
        await act(async () => press());
        assert.equal(changes.at(-1), 'До  после\n');
        await act(async () => editor.commands.undo());
        assert.equal(changes.at(-1), source);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('Delete selects a neighboring block component and removes its nested content on the second press', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const source = 'До\n\n<Panel>\n\n<Badge />\n\n</Panel>\n\nПосле\n';
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const editor = content.editor;
        await act(async () => editor.commands.setTextSelection(3));
        const press = () => content.dispatchEvent(new window.KeyboardEvent('keydown', {
            key: 'Delete', bubbles: true, cancelable: true,
        }));
        await act(async () => press());
        assert.equal(editor.state.selection.node?.attrs.name, 'Panel');
        assert.deepEqual(changes, []);
        await act(async () => press());
        assert.equal(changes.at(-1), 'До\n\nПосле\n');
        await act(async () => editor.commands.undo());
        assert.equal(changes.at(-1), source);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('Select All followed by Backspace or Delete clears protected MDX and can be undone byte for byte', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const source = '\r\n# До\r\n\r\n{/* Карточка */}\r\n<Badge tone="green" />\r\n\r\nПосле {options.label}.\r\n\r\n';
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const editor = content.editor;
        const press = (key) => content.dispatchEvent(new window.KeyboardEvent('keydown', {
            key, bubbles: true, cancelable: true,
        }));
        for (const key of ['Backspace', 'Delete']) {
            await act(async () => editor.commands.selectAll());
            await act(async () => press(key));
            assert.equal(document.querySelector('dialog[open]'), null);
            assert.equal(changes.at(-1), '');
            assert.equal(editor.state.doc.childCount, 1);
            assert.equal(editor.state.doc.firstChild.type.name, 'paragraph');
            assert.equal(editor.state.doc.firstChild.content.size, 0);
            await act(async () => editor.view.dispatch(editor.state.tr.insertText('X')));
            assert.equal(changes.at(-1), 'X');
            await act(async () => editor.commands.undo());
            assert.equal(changes.at(-1), '');
            await act(async () => editor.commands.undo());
            assert.equal(changes.at(-1), source);
            assert.ok(content.querySelector('[data-mdx-component-card]').textContent.includes('Badge · Карточка'));
            if (key === 'Backspace') {
                let range;
                editor.state.doc.descendants((node, pos) => {
                    if (node.attrs.raw === '{options.label}') range = { from: pos - 1, to: pos + node.nodeSize };
                });
                assert.ok(range);
                await act(async () => editor.commands.setTextSelection(range));
                await act(async () => press('Delete'));
                const dialog = document.querySelector('dialog[open]');
                assert.match(dialog?.textContent ?? '', /Эту правку нельзя сохранить в визуальном режиме/);
                assert.equal(changes.at(-1), source);
                await act(async () => dialog.querySelector('button').click());
            }
        }
        await act(async () => editor.commands.redo());
        assert.equal(changes.at(-1), '');
        await act(async () => editor.commands.insertContent('Новый документ'));
        assert.equal(changes.at(-1), 'Новый документ');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('component name in attribute popup edits only the adjacent MDX comment', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const source =
        '# До\r\n\r\n{/* Старое название */}\r\n<Badge tone="green" />\r\n\r\nДо <Badge /> после.\r\n\r\n{/* Заметка */}\r\n';
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const openCard = async (index) => {
            await act(async () => content.querySelectorAll('[data-mdx-component-card-label]')[index].click());
            return waitForDialog();
        };
        const changeInput = async (field, text) => {
            await act(async () => {
                Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(field, text);
                field.dispatchEvent(new window.Event('input', { bubbles: true }));
            });
        };
        const apply = async (popup) => act(async () => popup.querySelector('[aria-label="Применить атрибуты"]').click());

        let popup = await openCard(0);
        const nameField = () => popup.querySelector('[aria-label="Название компонента"]');
        assert.equal(nameField()?.value, 'Старое название');
        assert.equal(popup.querySelector('h2').textContent, 'Атрибуты компонента Badge · Старое название');
        await changeInput(nameField(), 'Новое название');
        await changeInput(popup.querySelector('[aria-label="Имя атрибута: tone"]'), 'variant');
        await apply(popup);
        assert.equal(changes.at(-1), source.replace('Старое название', 'Новое название').replace('tone=', 'variant='));
        assert.equal(content.querySelector('[data-mdx-component-card-label]').textContent, 'Badge · Новое название');
        await act(async () => content.editor.commands.undo());
        assert.equal(changes.at(-1), source);

        popup = await openCard(0);
        await changeInput(nameField(), '');
        await apply(popup);
        const withoutLabel = source.replace('{/* Старое название */}\r\n', '');
        assert.equal(changes.at(-1), withoutLabel);

        popup = await openCard(1);
        assert.equal(nameField()?.value, '');
        await changeInput(nameField(), 'Встроенный');
        await act(async () => popup.querySelector('[aria-label="Закрыть атрибуты"]').click());
        const discard = [...document.querySelectorAll('dialog[open] button')].find(button =>
            button.textContent === 'Закрыть',
        );
        assert.ok(discard);
        await act(async () => discard.click());
        assert.equal(changes.at(-1), withoutLabel);

        popup = await openCard(1);
        await changeInput(nameField(), 'Встроенный');
        await apply(popup);
        assert.equal(document.querySelector('dialog[open]'), null, popup.querySelector('[role="alert"]')?.textContent);
        assert.equal(changes.at(-1), withoutLabel.replace('До <Badge', 'До {/* Встроенный */}<Badge'));
        assert.equal(content.querySelectorAll('[data-mdx-component-card-label]')[1].textContent, 'Badge · Встроенный');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('closing changed attributes asks before discarding and never updates MDX', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: '<Card title="старое" />', visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        await act(async () => content.querySelector('[data-mdx-component-card-label]').click());
        const popup = document.querySelector('dialog[open]');
        const name = popup.querySelector('[aria-label="Имя атрибута: title"]');
        await act(async () => {
            Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(name, 'heading');
            name.dispatchEvent(new window.Event('input', { bubbles: true }));
        });
        await act(async () => popup.querySelector('button[aria-label="Закрыть атрибуты"]').click());
        const confirm = [...document.querySelectorAll('dialog[open]')].find(dialog =>
            dialog.querySelector('h2')?.textContent === 'Закрыть без сохранения?',
        );
        assert.ok(confirm);
        assert.deepEqual(changes, []);
        const keep = [...confirm.querySelectorAll('button')].find(button => button.textContent === 'Продолжить');
        await act(async () => keep.click());
        assert.equal(name.value, 'heading');
        assert.ok(popup.open);
        await act(async () => popup.dispatchEvent(new window.Event('cancel', { cancelable: true })));
        const discard = [...document.querySelectorAll('dialog[open] button')].find(button =>
            button.textContent === 'Закрыть',
        );
        assert.ok(discard);
        await act(async () => discard.click());
        assert.ok(!document.querySelector('dialog[open]'));
        assert.deepEqual(changes, []);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('Storybook validates new attribute errors before publishing an edit and legacy preview allows applying', async () => {
    const original = '<Badge title="Старая" />\r\n\r\nАбзац\r\n';
    const updated = original.replace('Старая', 'Новая');
    const origin = 'https://stories.example.test';
    const previewUrl = `${origin}/iframe.html?id=mdx--sample`;
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    const components = { Badge: [{ name: 'title', type: 'string' }] };

    function Field() {
        const [value, setValue] = React.useState(original);
        return React.createElement(Editor, {
            name: 'MDX', value, previewUrl, visualModeEnabled: true, defaultVisualMode: true,
            components,
            onChange: ({ target }) => {
                changes.push(target.value);
                setValue(target.value);
            },
        });
    }
    const findFrame = () => document.querySelector('iframe[title="Проверка атрибутов MDX"]');
    const receive = (frame, data, sourceOrigin = origin) =>
        window.dispatchEvent(new window.MessageEvent('message', { data, origin: sourceOrigin, source: frame }));
    const apply = () => document.querySelector('[aria-label="Применить атрибуты"]').click();

    try {
        await act(async () => root.render(React.createElement(Field)));
        const content = await waitForContent(container);
        await act(async () => content.querySelector('[data-mdx-component-card-label]').click());
        const dialog = document.querySelector('dialog[open]');
        const code = dialog.querySelector('[aria-label="Открывающий тег компонента"] .cm-content');
        const view = require('@codemirror/view').EditorView.findFromDOM(code);
        await act(async () => view.dispatch({
            changes: { from: 0, to: view.state.doc.length, insert: '<Badge title="Новая" />' },
        }));
        await act(async () => apply());
        const iframe = findFrame();
        assert.ok(iframe);
        assert.deepEqual(changes, []);
        const frame = iframe.contentWindow;
        const sent = [];
        frame.postMessage = (data, targetOrigin) => sent.push({ data, targetOrigin });
        await act(async () => receive(frame, { mdxLoaded: true, mdxValidation: true }));
        assert.deepEqual(sent.map(({ data }) => data.mdx), [original]);
        assert.equal(sent[0].targetOrigin, origin);
        const existing = { message: 'Старая ошибка', line: 7 };
        await act(async () => receive(frame, {
            mdxSource: original, mdxValidationId: sent[0].data.mdxValidationId, mdxDiagnostics: [existing],
        }));
        assert.deepEqual(sent.map(({ data }) => data.mdx), [original, updated]);
        const candidateId = sent[1].data.mdxValidationId;
        await act(async () => receive(frame, {
            mdxSource: updated, mdxValidationId: candidateId, mdxDiagnostics: [{ message: 'Чужой ответ' }],
        }, 'https://other.test'));
        assert.deepEqual(changes, []);
        await act(async () => receive(frame, {
            mdxSource: updated, mdxValidationId: candidateId, mdxDiagnostics: [
                { ...existing, line: 8 },
                { message: 'Предупреждение', type: 'warning' },
                { message: 'Новая ошибка', type: 'error' },
            ],
        }));
        assert.deepEqual(changes, []);
        assert.equal(document.contains(iframe), false);
        const confirmation = [...document.querySelectorAll('dialog[open]')].find(item => item.textContent.includes('Новая ошибка'));
        assert.ok(confirmation);
        assert.doesNotMatch(confirmation.textContent, /Старая ошибка|Чужой ответ|Предупреждение/);
        await act(async () => [...confirmation.querySelectorAll('button')].find(button => button.textContent === 'Вернуться к правкам').click());
        assert.match(view.state.doc.toString(), /Новая/);
        await act(async () => apply());
        const legacy = findFrame();
        assert.ok(legacy);
        await act(async () => receive(legacy.contentWindow, { mdxLoaded: true }));
        assert.equal(document.contains(legacy), false);
        assert.deepEqual(changes, [updated]);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('heading inside a div does not style the component wrapper', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changed = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: '<div>testasdasdasd</div>', visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changed.push(target.value),
        })));
        const content = await waitForContent(container);
        const editor = content.editor;
        let position;
        editor.state.doc.descendants((node, pos) => { if (node.text === 'testasdasdasd') position = pos; });
        await act(async () => editor.commands.setTextSelection({ from: position, to: position + 13 }));
        const style = container.querySelector('select[aria-label="Стиль текста"]');
        await act(async () => { style.value = '2'; style.dispatchEvent(new window.Event('change', { bubbles: true })); });
        const wrapper = content.querySelector('[data-mdx-component]');
        assert.ok(!wrapper.closest('h2'), 'карточка компонента не должна становиться заголовком');
        assert.equal(wrapper.querySelector('h2')?.textContent, 'testasdasdasd');
        assert.equal(changed.at(-1), '<div>\n\n## testasdasdasd\n\n</div>');
        assert.equal(style.value, '2');
        await act(async () => { style.value = '0'; style.dispatchEvent(new window.Event('change', { bubbles: true })); });
        assert.equal(wrapper.querySelector('h2'), null);
        assert.equal(wrapper.querySelector('p').textContent, 'testasdasdasd');
        assert.equal(changed.at(-1), '<div>\n\ntestasdasdasd\n\n</div>');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('heading style applies only to selected text inside a div', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changed = [];
    const source = "Снаружи\n\n<div className='example'>первый второй третий</div>\n\nДо <span>строка</span> после";
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changed.push(target.value),
        })));
        const content = await waitForContent(container);
        const editor = content.editor;
        let position;
        editor.state.doc.descendants((node, pos) => { if (node.text === 'первый второй третий') position = pos; });
        await act(async () => editor.commands.setTextSelection({ from: position + 7, to: position + 13 }));
        const style = container.querySelector('select[aria-label="Стиль текста"]');
        await act(async () => { style.value = '2'; style.dispatchEvent(new window.Event('change', { bubbles: true })); });
        const wrapper = content.querySelector('[data-mdx-component]');
        assert.ok(!wrapper.closest('h2'));
        assert.equal(wrapper.querySelector('h2')?.textContent, 'второй');
        assert.equal(wrapper.querySelector('[data-mdx-component-content]').textContent, 'первый второй третий');
        assert.equal(changed.at(-1), source.replace('>первый второй третий</div>', '>\n\nпервый&#x20;\n\n## второй\n\n&#x20;третий\n\n</div>'));
        assert.equal(content.querySelector('p [data-mdx-component] [data-mdx-component-content]').textContent, 'строка');

        editor.state.doc.descendants((node, pos) => { if (node.text === 'второй') position = pos; });
        await act(async () => editor.commands.setTextSelection({ from: position + 1, to: position + 4 }));
        await act(async () => { style.value = '0'; style.dispatchEvent(new window.Event('change', { bubbles: true })); });
        const inner = wrapper.querySelector('[data-mdx-component-content]');
        assert.deepEqual(Array.from(inner.children, (block) => [block.tagName, block.textContent]), [
            ['P', 'первый '], ['H2', 'в'], ['P', 'тор'], ['H2', 'ой'], ['P', ' третий'],
        ]);
        assert.equal(changed.at(-1), source.replace('>первый второй третий</div>', '>\n\nпервый&#x20;\n\n## в\n\nтор\n\n## ой\n\n&#x20;третий\n\n</div>'));
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('standalone JSX cards accept text immediately before and after the card', async () => {
    for (const source of ['<ResponsiveStyle />', '<img src="/favicon.ico" width={48} />']) {
        for (const before of [true, false]) {
            const container = document.createElement('div');
            document.body.append(container);
            const root = createRoot(container);
            const changes = [];
            try {
                await act(async () => root.render(React.createElement(Editor, {
                    name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
                    onChange: ({ target }) => changes.push(target.value),
                })));
                const content = await waitForContent(container);
                const editor = content.editor;
                let edge;
                editor.state.doc.descendants((node, pos) => {
                    if (node.attrs.componentCard) edge = before ? pos : pos + node.nodeSize;
                });
                assert.ok(edge !== undefined);
                assert.deepEqual(changes, []);
                await act(async () => editor.commands.setTextSelection(edge));
                await act(async () => editor.view.dispatch(editor.state.tr.insertText('X')));
                assert.equal(changes.at(-1), before ? `X${source}` : `${source}X`);
                await act(async () => editor.commands.undo());
                assert.equal(changes.at(-1), source);
            } finally {
                await act(async () => root.unmount());
                container.remove();
            }
        }
    }
});

test('typing before a standalone image keeps the label comment and exact surrounding source', async () => {
    const card = "<img src='/illustration.png' width={48} />";
    const source = `До\r\n\r\n{/* Иллюстрация */}\r\n${card}\r\n\r\nПосле`;
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const editor = content.editor;
        const label = () => content.querySelector('[data-mdx-image-toggle]').textContent;
        assert.equal(label(), 'img · Иллюстрация');
        let edge;
        editor.state.doc.descendants((node, position) => {
            if (node.attrs.label === 'img') edge = position;
        });
        assert.equal(typeof edge, 'number');
        assert.deepEqual(changes, []);
        await act(async () => editor.commands.setTextSelection(edge));
        await act(async () => editor.view.dispatch(editor.state.tr.insertText('Рядом ')));
        assert.equal(changes.at(-1), source.replace(card, `Рядом ${card}`));
        assert.equal(label(), 'img · Иллюстрация');
        await act(async () => editor.commands.undo());
        assert.equal(changes.at(-1), source);
        assert.equal(label(), 'img · Иллюстрация');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('add component stays mounted and disables insertion during a catalogue switch', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const button = () => container.querySelector('[data-mdx-add-component]');
    const render = (components, componentsLoading) => act(async () => root.render(React.createElement(Editor, {
        name: 'MDX',
        value: 'Черновик',
        visualModeEnabled: true,
        defaultVisualMode: true,
        components,
        componentsLoading,
        onChange() {},
    })));
    try {
        await render({ OldCard: [] }, false);
        await waitForContent(container);
        const original = button();
        assert.ok(original);
        assert.equal(original.disabled, false);
        await render(null, true);
        assert.equal(button(), original);
        assert.equal(button().disabled, true);
        await render({ NewCard: [] }, false);
        assert.equal(button(), original);
        assert.equal(button().disabled, false);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('an inline JSX link keeps compact controls inside a rendered JSX heading', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX',
            value: '<h4 color="green">Откройте <a href="/docs" target="_blank" className="example">инструкцию</a></h4>',
            visualModeEnabled: true,
            defaultVisualMode: true,
            onChange() {},
        })));
        const content = await waitForContent(container);
        const heading = content.querySelector('[role="heading"][aria-level="4"]');
        assert.ok(heading);
        const link = heading.querySelector('[data-mdx-inline-link]');
        assert.ok(link);
        const settings = link.querySelector('button[data-mdx-component-settings]');
        assert.equal(settings.textContent, '3');
        const text = link.querySelector('[data-mdx-component-content]');
        assert.equal(text.textContent, 'инструкцию');
        assert.equal(getComputedStyle(text).textDecoration, 'underline');
        assert.equal(getComputedStyle(link).paddingTop, '0px');
        assert.equal(getComputedStyle(settings).minHeight, '18px');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('partial heading and paragraph changes preserve an adjacent inline JSX link and its original bytes', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const link = '<a href="/docs" className="example">ссылка</a>';
    const source = `До ${link} после обычный текст`;
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const { editor } = content;
        const selectText = async (text, selected) => {
            let from;
            editor.state.doc.descendants((node, pos) => {
                if (node.text?.includes(text)) from = pos + node.text.indexOf(selected);
            });
            await act(async () => editor.commands.setTextSelection({ from, to: from + selected.length }));
        };
        const useStyle = async (value) => {
            const select = container.querySelector('select[aria-label="Стиль текста"]');
            await act(async () => {
                select.value = value;
                select.dispatchEvent(new window.Event('change', { bubbles: true }));
            });
        };
        await selectText(' после обычный текст', 'обычный текст');
        await useStyle('1');
        assert.equal(content.querySelector('h1')?.textContent, 'обычный текст');
        assert.equal(content.querySelector('p [data-mdx-component-content]')?.textContent, 'ссылка');
        assert.ok(changes.at(-1).includes(link));
        await selectText('обычный текст', 'текст');
        await useStyle('0');
        assert.equal(content.querySelector('h1')?.textContent.trim(), 'обычный');
        assert.ok([...content.querySelectorAll(':scope > p')].some(paragraph => paragraph.textContent === 'текст'));
        assert.ok(changes.at(-1).includes(link));
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('heading and paragraph apply inside a multiline JSX link without restyling the surrounding paragraph', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const source = 'До <a href="/doc" className="example">ссылка<br />test</a> после.';
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const { editor } = content;
        let from;
        editor.state.doc.descendants((node, pos) => {
            if (node.text === 'test') from = pos;
        });
        assert.ok(from);
        await act(async () => editor.commands.setTextSelection({ from, to: from + 4 }));
        const useStyle = async (value) => {
            const select = container.querySelector('select[aria-label="Стиль текста"]');
            await act(async () => {
                select.value = value;
                select.dispatchEvent(new window.Event('change', { bubbles: true }));
            });
        };
        await useStyle('1');
        assert.ok(content.querySelector('p'));
        assert.equal(content.querySelector('h1'), null);
        assert.equal(content.querySelector('[data-mdx-inline-link] [role="heading"][aria-level="1"]')?.textContent, 'test');
        assert.match(changes.at(-1), /<a href="\/doc" className="example">ссылка<br \/>/);
        assert.match(changes.at(-1), /<\/span><\/a> после\.$/);
        await useStyle('0');
        assert.equal(content.querySelector('[data-mdx-inline-link] [role="heading"]'), null);
        assert.equal(changes.at(-1), source);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('ArrowLeft exits an inline JSX card at its exact boundary without skipping previous text', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX',
            value: '<h4 color="green">Для работы<a href="/docs" className="test">откройте инструкцию</a></h4>',
            visualModeEnabled: true,
            defaultVisualMode: true,
            onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const { editor } = content;
        let cardStart;
        editor.state.doc.descendants((node, pos) => {
            if (node.attrs.name === 'a') cardStart = pos;
        });
        assert.ok(cardStart);
        await act(async () => editor.commands.setTextSelection(cardStart + 1));
        await act(async () => content.dispatchEvent(new window.KeyboardEvent('keydown', {
            key: 'ArrowLeft', bubbles: true, cancelable: true,
        })));
        assert.equal(editor.state.selection.from, cardStart);
        assert.match(editor.state.selection.$from.nodeBefore.text, /ы$/);
        assert.deepEqual(changes, []);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

test('inline heading inside a link with only href preserves a single link', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, {
            name: 'MDX', value: 'До <a href="/doc">ссылка<br />test</a> после.',
            visualModeEnabled: true, defaultVisualMode: true, onChange: ({ target }) => changes.push(target.value),
        })));
        const content = await waitForContent(container);
        const { editor } = content;
        let from;
        editor.state.doc.descendants((node, pos) => { if (node.text === 'test') from = pos; });
        await act(async () => editor.commands.setTextSelection({ from, to: from + 4 }));
        await act(async () => {
            const select = container.querySelector('select[aria-label="Стиль текста"]');
            select.value = '1';
            select.dispatchEvent(new window.Event('change', { bubbles: true }));
        });
        assert.equal(content.querySelectorAll('a').length, 1);
        assert.equal(content.querySelector('a [role="heading"]')?.textContent, 'test');
        assert.match(changes.at(-1), /^До <a href="\/doc">ссылка<br \/><span/);
        assert.match(changes.at(-1), /<\/span><\/a> после\.$/);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});


test('toolbar inserts a safe MDX comment and Undo restores the original', async () => {
    const container = document.createElement('div'); document.body.append(container); const root = createRoot(container); const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, { name: 'MDX', value: 'До\n', visualModeEnabled: true, defaultVisualMode: true, onChange: ({ target }) => changes.push(target.value) })));
        const content = await waitForContent(container); const editor = content.editor;
        await act(async () => editor.commands.setTextSelection(2));
        const button = container.querySelector('button[aria-label="Добавить комментарий"]'); assert.ok(button);
        await act(async () => button.click());
        const field = document.querySelector('[aria-label="Текст комментария"]'); assert.ok(field);
        const setComment = async text => act(async () => { Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(field, text); field.dispatchEvent(new window.Event('input', { bubbles: true })); });
        await setComment('опасно */ продолжение');
        const invalidSubmit = [...document.querySelectorAll('button')].find(b => b.textContent === 'Добавить комментарий');
        await act(async () => invalidSubmit.click());
        assert.match(document.querySelector('[role="alert"]').textContent, /\*\//);
        assert.equal(changes.length, 0);
        await setComment('<b>текст</b>');
        const submit = [...document.querySelectorAll('button')].find(b => b.textContent === 'Добавить комментарий'); assert.ok(submit);
        await act(async () => submit.click());
        assert.match(changes.at(-1), /\{\/\* <b>текст<\/b> \*\/\}/);
        const comment = content.querySelector('[data-mdx-comment]'); assert.equal(comment.querySelector('[data-mdx-comment-text]').textContent, '<b>текст</b>'); assert.equal(comment.querySelector('b'), null);
        await act(async () => editor.commands.undo()); assert.equal(changes.at(-1), 'До\n');
    } finally { await act(async () => root.unmount()); container.remove(); }
});

test('comment insertion at the caret preserves surrounding text', async () => {
    const container = document.createElement('div'); document.body.append(container); const root = createRoot(container); const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, { name: 'MDX', value: 'До после\n', visualModeEnabled: true, defaultVisualMode: true, onChange: ({ target }) => changes.push(target.value) })));
        const content = await waitForContent(container); const editor = content.editor;
        await act(async () => { editor.commands.setTextSelection(3); editor.view.focus(); });
        await act(async () => container.querySelector('button[aria-label="Добавить комментарий"]').click());
        const field = document.querySelector('[aria-label="Текст комментария"]');
        await act(async () => { Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(field, 'заметка'); field.dispatchEvent(new window.Event('input', { bubbles: true })); });
        await act(async () => [...document.querySelectorAll('button')].find(b => b.textContent === 'Добавить комментарий').click());
        assert.equal(changes.at(-1), 'До\n\n{/* заметка */}\n\n&#x20;после\n');
        await act(async () => editor.commands.undo()); assert.equal(changes.at(-1), 'До после\n');
    } finally { await act(async () => root.unmount()); container.remove(); }
});

test('toolbar comments selected text as a block and keyboard toggles it back', async () => {
    const container = document.createElement('div'); document.body.append(container); const root = createRoot(container); const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, { name: 'MDX', value: 'Первая строка\n', visualModeEnabled: true, defaultVisualMode: true, onChange: ({ target }) => changes.push(target.value) })));
        const content = await waitForContent(container); const editor = content.editor;
        await act(async () => { editor.commands.setTextSelection({ from: 1, to: 14 }); editor.view.focus(); });
        await act(async () => container.querySelector('button[aria-label="Добавить комментарий"]').click());
        assert.match(changes.at(-1), /^\{\/\* Первая строка \*\/\}/);
        assert.equal(document.querySelector('[aria-label="Текст комментария"]'), null);
        let pos; editor.state.doc.descendants((node, at) => { if (node.attrs.label === 'Комментарий MDX') pos = at; });
        await act(async () => editor.commands.setNodeSelection(pos));
        await act(async () => content.dispatchEvent(new window.KeyboardEvent('keydown', { key: '/', ctrlKey: true, bubbles: true, cancelable: true })));
        assert.equal(changes.at(-1), 'Первая строка\n');
    } finally { await act(async () => root.unmount()); container.remove(); }
});

test('multiline MDX comment can be expanded without changing source', async () => {
    const container = document.createElement('div'); document.body.append(container); const root = createRoot(container); const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, { name: 'MDX', value: '{/* один\nдва\nтри */}\n', visualModeEnabled: true, defaultVisualMode: true, onChange: ({ target }) => changes.push(target.value) })));
        const content = await waitForContent(container); const comment = content.querySelector('[data-mdx-comment]');
        const button = comment.querySelector('button[aria-expanded]'); assert.ok(button); assert.equal(button.hidden, false); assert.equal(button.getAttribute('aria-expanded'), 'false');
        assert.ok(button.querySelector('svg')); assert.equal(button.textContent.trim(), '');
        assert.equal(button.getAttribute('aria-label'), 'Развернуть комментарий');
        await act(async () => button.click()); assert.equal(button.getAttribute('aria-expanded'), 'true');
        assert.deepEqual(changes, []); assert.match(comment.textContent, /три/);
    } finally { await act(async () => root.unmount()); container.remove(); }
});

test('shortcut comments the current line and keeps an adjacent component label separate', async () => {
    const container = document.createElement('div'); document.body.append(container); const root = createRoot(container); const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, { name: 'MDX', value: 'Текст\n\n<Badge />\n', visualModeEnabled: true, defaultVisualMode: true, components: { Badge: { attributes: [] } }, onChange: ({ target }) => changes.push(target.value) })));
        const content = await waitForContent(container); const editor = content.editor;
        await act(async () => { editor.commands.setTextSelection(3); editor.view.focus(); });
        await act(async () => content.dispatchEvent(new window.KeyboardEvent('keydown', { key: '/', ctrlKey: true, bubbles: true, cancelable: true })));
        assert.match(changes.at(-1), /\{\/\* Текст \*\/\}\n\n<Badge/);
        assert.equal(content.querySelector('[data-mdx-component-card-label]').textContent, 'Badge');
    } finally { await act(async () => root.unmount()); container.remove(); }
});

test('a wrapped single-line comment exposes a collapsed accessible toggle', async () => {
    const container = document.createElement('div'); document.body.append(container); const root = createRoot(container);
    const previous = Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, 'scrollHeight');
    Object.defineProperty(window.HTMLElement.prototype, 'scrollHeight', { configurable: true, get() { return this.hasAttribute('data-mdx-comment-text') ? 100 : 0; } });
    try {
        await act(async () => root.render(React.createElement(Editor, { name: 'MDX', value: '{/* длинный текст */}\n', visualModeEnabled: true, defaultVisualMode: true, onChange: () => {} })));
        const content = await waitForContent(container); const comment = content.querySelector('[data-mdx-comment]');
        const button = comment.querySelector('button'); assert.equal(button.hidden, false); assert.equal(button.getAttribute('aria-expanded'), 'false');
        await act(async () => button.click()); assert.equal(button.getAttribute('aria-expanded'), 'true');
        await act(async () => button.click()); assert.equal(button.getAttribute('aria-expanded'), 'false');
    } finally { if (previous) Object.defineProperty(window.HTMLElement.prototype, 'scrollHeight', previous); await act(async () => root.unmount()); container.remove(); }
});

test('commenting and restoring a formatted block preserves its Markdown', async () => {
    const container = document.createElement('div'); document.body.append(container); const root = createRoot(container); const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, { name: 'MDX', value: '**важный текст**\n', visualModeEnabled: true, defaultVisualMode: true, onChange: ({ target }) => changes.push(target.value) })));
        const content = await waitForContent(container); const editor = content.editor;
        await act(async () => { editor.commands.setTextSelection({ from: 1, to: 14 }); editor.view.focus(); });
        await act(async () => container.querySelector('button[aria-label="Добавить комментарий"]').click());
        assert.match(changes.at(-1), /\{\/\* \*\*важный текст\*\* \*\/\}/);
        let pos; editor.state.doc.descendants((node, at) => { if (node.attrs.label === 'Комментарий MDX') pos = at; });
        await act(async () => editor.commands.setNodeSelection(pos));
        await act(async () => content.dispatchEvent(new window.KeyboardEvent('keydown', { key: '/', ctrlKey: true, bubbles: true, cancelable: true })));
        assert.equal(changes.at(-1), '**важный текст**\n');
    } finally { await act(async () => root.unmount()); container.remove(); }
});

test('commenting a selection within bold text preserves bold after restoring', async () => {
    const container = document.createElement('div'); document.body.append(container); const root = createRoot(container); const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, { name: 'MDX', value: '**abcd**\n', visualModeEnabled: true, defaultVisualMode: true, onChange: ({ target }) => changes.push(target.value) })));
        const content = await waitForContent(container); const editor = content.editor;
        await act(async () => { editor.commands.setTextSelection({ from: 2, to: 4 }); editor.view.focus(); });
        await act(async () => container.querySelector('button[aria-label="Добавить комментарий"]').click());
        assert.match(changes.at(-1), /\{\/\* \*\*bc\*\* \*\/\}/);
        let pos; editor.state.doc.descendants((node, at) => { if (node.attrs.label === 'Комментарий MDX') pos = at; });
        await act(async () => editor.commands.setNodeSelection(pos));
        await act(async () => content.dispatchEvent(new window.KeyboardEvent('keydown', { key: '/', ctrlKey: true, bubbles: true, cancelable: true })));
        assert.equal(changes.at(-1), '**abcd**\n');
    } finally { await act(async () => root.unmount()); container.remove(); }
});

test('commenting a selection across bold and plain text preserves formatting', async () => {
    const container = document.createElement('div'); document.body.append(container); const root = createRoot(container); const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, { name: 'MDX', value: '**ab** cd\n', visualModeEnabled: true, defaultVisualMode: true, onChange: ({ target }) => changes.push(target.value) })));
        const content = await waitForContent(container); const editor = content.editor;
        await act(async () => { editor.commands.setTextSelection({ from: 2, to: 5 }); editor.view.focus(); });
        await act(async () => container.querySelector('button[aria-label="Добавить комментарий"]').click());
        assert.match(changes.at(-1), /\{\/\* \*\*b\*\* c \*\/\}/);
        let pos; editor.state.doc.descendants((node, at) => { if (node.attrs.label === 'Комментарий MDX') pos = at; });
        await act(async () => editor.commands.setNodeSelection(pos));
        await act(async () => content.dispatchEvent(new window.KeyboardEvent('keydown', { key: '/', ctrlKey: true, bubbles: true, cancelable: true })));
        assert.equal(changes.at(-1), '**ab** cd\n');
    } finally { await act(async () => root.unmount()); container.remove(); }
});

test('restoring a partial link selection reconstructs one original link', async () => {
    const container = document.createElement('div'); document.body.append(container); const root = createRoot(container); const changes = [];
    try {
        const source = '[ссылка](https://example.com) конец\n';
        await act(async () => root.render(React.createElement(Editor, { name: 'MDX', value: source, visualModeEnabled: true, defaultVisualMode: true, onChange: ({ target }) => changes.push(target.value) })));
        const content = await waitForContent(container); const editor = content.editor;
        await act(async () => { editor.commands.setTextSelection({ from: 2, to: 5 }); editor.view.focus(); });
        await act(async () => container.querySelector('button[aria-label="Добавить комментарий"]').click());
        let pos; editor.state.doc.descendants((node, at) => { if (node.attrs.label === 'Комментарий MDX') pos = at; }); assert.notEqual(pos, undefined);
        await act(async () => editor.commands.setNodeSelection(pos));
        await act(async () => content.dispatchEvent(new window.KeyboardEvent('keydown', { key: '/', ctrlKey: true, bubbles: true, cancelable: true })));
        assert.equal(changes.at(-1), source);
    } finally { await act(async () => root.unmount()); container.remove(); }
});

test('uncomment after a later edit preserves that edit', async () => {
    const container = document.createElement('div'); document.body.append(container); const root = createRoot(container); const changes = [];
    try {
        await act(async () => root.render(React.createElement(Editor, { name: 'MDX', value: '**ab** cd\n', visualModeEnabled: true, defaultVisualMode: true, onChange: ({ target }) => changes.push(target.value) })));
        const content = await waitForContent(container); const editor = content.editor;
        await act(async () => { editor.commands.setTextSelection({ from: 2, to: 5 }); editor.view.focus(); });
        await act(async () => container.querySelector('button[aria-label="Добавить комментарий"]').click());
        await act(async () => editor.commands.insertContentAt(editor.state.doc.content.size - 1, '!'));
        let pos; editor.state.doc.descendants((node, at) => { if (node.attrs.label === 'Комментарий MDX') pos = at; });
        await act(async () => editor.commands.setNodeSelection(pos));
        await act(async () => content.dispatchEvent(new window.KeyboardEvent('keydown', { key: '/', ctrlKey: true, bubbles: true, cancelable: true })));
        assert.match(changes.at(-1), /!/); assert.match(changes.at(-1), /\*\*b\*\* c/);
    } finally { await act(async () => root.unmount()); container.remove(); }
});

test('modifier click opens safe Markdown and JSX links without changing normal clicks', async () => {
    const container = document.createElement('div'); document.body.append(container); const root = createRoot(container);
    const opened = []; const previous = window.open; window.open = (...args) => opened.push(args);
    try {
        await act(async () => root.render(React.createElement(Editor, { name: 'MDX', value: '[Markdown](https://example.com) и <a href="/page">JSX</a> и <a href="/card" className="card" title={label}>карточка</a> и <a href={path}>выражение</a> и [bad](javascript:alert)', visualModeEnabled: true, defaultVisualMode: true, onChange() {} })));
        const content = await waitForContent(container); const links = [...content.querySelectorAll('a')];
        assert.ok(links.length >= 2);
        const ordinaryClick = new dom.window.MouseEvent('click', { bubbles: true, cancelable: true });
        await act(async () => links[0].dispatchEvent(ordinaryClick));
        assert.equal(ordinaryClick.defaultPrevented, true);
        assert.equal(opened.length, 0);
        await act(async () => links[0].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })));
        await act(async () => links[1].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true })));
        assert.deepEqual(opened, [['https://example.com', '_blank', 'noopener,noreferrer'], ['/page', '_blank', 'noopener,noreferrer']]);
        if (links[2]) await act(async () => links[2].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })));
        const cards = [...content.querySelectorAll('[data-mdx-jsx-link] > [data-mdx-component-content]')];
        assert.equal(cards.length, 2);
        for (const card of cards) {
            await act(async () => card.dispatchEvent(new dom.window.MouseEvent('click', {
                bubbles: true, cancelable: true, metaKey: true,
            })));
        }
        assert.equal(opened.length, 3);
        assert.deepEqual(opened.at(-1), ['/card', '_blank', 'noopener,noreferrer']);
    } finally { window.open = previous; await act(async () => root.unmount()); container.remove(); }
});

test('edits an existing inline and block comment without duplication', async () => {
 const container = document.createElement('div'); document.body.append(container); const root = createRoot(container); const changes = [];
 try {
  await act(async () => root.render(React.createElement(Editor, { name:'MDX', value:'До {/* короткий */} после\n\n{/* первая\nвторая\nтретья */}\n', visualModeEnabled:true, defaultVisualMode:true, onChange: ({target}) => changes.push(target.value) })));
  const content = await waitForContent(container);
  for (const [index, replacement] of [[0, 'новый inline'], [1, 'новый блок']]) {
   const comments = content.querySelectorAll('[data-mdx-comment]');
   const button = comments[index].querySelector('button[aria-label="Редактировать комментарий"]'); assert.ok(button);
   await act(async () => button.click());
   const dialog = await waitForDialog(); const textarea = dialog.querySelector('textarea');
   assert.ok(textarea.value.includes(index ? 'первая' : 'короткий'));
   await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(textarea, replacement); textarea.dispatchEvent(new dom.window.Event('input', { bubbles:true })); });
   await act(async () => dialog.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles:true, cancelable:true })));
   assert.ok(changes.at(-1).includes(replacement)); assert.equal((changes.at(-1).match(/\/\*/g) || []).length, 2);
  }
 } finally { await act(async () => root.unmount()); container.remove(); }
});
