const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
for (const name of ['window', 'document', 'navigator', 'MutationObserver', 'DOMParser', 'HTMLElement', 'Node', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
for (const ext of ['.ts', '.tsx']) require.extensions[ext] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.Node16, target: ts.ScriptTarget.ES2019, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText, filename);
const path = require('node:path');
const loadJS = require.extensions['.js'];
const prettierDirectory = path.resolve(__dirname, '../src/utils/prettier') + path.sep;
require.extensions['.js'] = (module, filename) => {
    if (!filename.startsWith(prettierDirectory)) return loadJS(module, filename);
    module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText, filename);
};
const React = require('react');
const { createRoot } = require('react-dom/client');
const { createAttributeDraft } = require('../src/components/VisualEditor/attributeSource.ts');
const { VisualAttributesEditor } = require('../src/components/VisualEditor/VisualAttributesEditor.tsx');
dom.window.Range.prototype.getClientRects = () => [];
dom.window.Range.prototype.getBoundingClientRect = () => new dom.window.DOMRect();
const { EditorView } = require('@codemirror/view');
const editorText = (control) => EditorView.findFromDOM(control).state.doc.toString();
const changeEditor = (control, insert) => {
    const view = EditorView.findFromDOM(control);
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert } });
};
test('Cmd+H formats CSS and JavaScript attribute fields', async () => {
    for (const [source, label, input, expected] of [
        ['<ResponsiveStyle S=".x{color:red}" />', 'CSS: S', '.x{color:red}', /color: red;/],
        ['<Card data={foo+bar} />', 'Исходный текст: data', 'foo+bar', /foo \+ bar/],
    ]) {
        const draft = await createAttributeDraft(source, source);
        const container = document.createElement('div'); document.body.append(container);
        const root = createRoot(container);
        try {
            await React.act(async () => root.render(React.createElement(VisualAttributesEditor, { draft, onApply: async () => {}, onClose() {} })));
            const control = container.querySelector(`[aria-label="${label}"]`);
            assert.ok(control, label);
            await React.act(async () => changeEditor(control, input));
            const view = EditorView.findFromDOM(control);
            view.dispatch({ selection: { anchor: 3 } });
            await React.act(async () => {
                control.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'h', metaKey: true, bubbles: true, cancelable: true }));
                await new Promise(resolve => setTimeout(resolve, 100));
            });
            assert.match(editorText(control), expected);
            assert.ok(view.state.selection.main.head > 0);
            await React.act(async () => require('@codemirror/commands').undo(view));
            assert.equal(editorText(control), input);
        } finally { await React.act(async () => root.unmount()); container.remove(); }
    }
});
test('Cmd+H formats JSX spread and preserves CSS cursor after inserted semicolon', async () => {
    for (const [source, label, input, cursor, expected, after] of [
        ['<ResponsiveStyle S="a{color:red} b{color:blue}" />', 'CSS: S', 'a{color:red} b{color:blue}', 22, /color: red;/, 'color: b'],
        ['<Card {...props} />', 'Исходный текст: ...#1', '... props', 9, /\.\.\.props/, null],
    ]) {
        const draft = await createAttributeDraft(source, source);
        const container = document.createElement('div'); document.body.append(container);
        const root = createRoot(container);
        try {
            await React.act(async () => root.render(React.createElement(VisualAttributesEditor, { draft, onApply: async () => {}, onClose() {} })));
            const control = container.querySelector(`[aria-label="${label}"]`);
            assert.ok(control, label);
            await React.act(async () => changeEditor(control, input));
            const view = EditorView.findFromDOM(control);
            view.dispatch({ selection: { anchor: cursor } });
            await React.act(async () => {
                control.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'h', metaKey: true, bubbles: true, cancelable: true }));
                await new Promise(resolve => setTimeout(resolve, 100));
            });
            assert.match(editorText(control), expected);
            if (after) assert.ok(editorText(control).slice(0, view.state.selection.main.head).endsWith(after));
        } finally { await React.act(async () => root.unmount()); container.remove(); }
    }
});
test('Cmd+H preserves indentation inside multiline CSS strings', async () => {
    const source = '<Card style={{ color: "red" }} />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div'); document.body.append(container);
    const root = createRoot(container);
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, { draft, onApply: async () => {}, onClose() {} })));
        const control = container.querySelector('[aria-label="CSS: style"]');
        const input = 'content: "a\\\n  b";';
        await React.act(async () => changeEditor(control, input));
        await React.act(async () => {
            control.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'h', metaKey: true, bubbles: true, cancelable: true }));
            await new Promise(resolve => setTimeout(resolve, 100));
        });
        assert.match(editorText(control), /['"]a\\\n  b['"]/);
    } finally { await React.act(async () => root.unmount()); container.remove(); }
});
test('форма атрибутов меняет enum и checkbox и применяет валидный открывающий тег', async () => {
    const source = `<Card kind='one' active={false} {...props} />`;
    const draft = await createAttributeDraft(source, source);
    const definitions = [{ name: 'kind', type: 'string', possibleValues: ['one', 'two'], valueDescriptions: [{ value: 'two', description: 'Контурный' }], description: 'Вид' }, { name: 'active', type: 'boolean', description: 'Включено' }];
    const element = document.createElement('div'); document.body.append(element); const root = createRoot(element); let applied;
    try {
        await React.act(async () => { root.render(React.createElement(VisualAttributesEditor, { draft, attributeDefinitions: definitions, onApply: async (_source, opening) => { applied = opening; }, onClose() {} })); await new Promise(resolve => setTimeout(resolve, 30)); });
        await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
        const select = element.querySelector('select'); const checkbox = element.querySelector('input[type=checkbox][aria-label="Флаг: Включено (active)"]');
        assert.ok(select && checkbox); assert.match(element.textContent, /Вид \(kind\)/); assert.equal(select.value, '"one"'); assert.equal(select.options[2].textContent, 'Контурный (two)'); assert.equal(checkbox.checked, false);
        await React.act(async () => { select.value = '"two"'; select.dispatchEvent(new dom.window.Event('change', { bubbles: true })); checkbox.click(); await new Promise(resolve => setTimeout(resolve, 30)); });
        await React.act(async () => { element.querySelector('button[aria-label="Применить атрибуты"]').click(); await new Promise(resolve => setTimeout(resolve, 30)); });
        assert.equal(applied, '<Card kind="two" active {...props} />');
    } finally { await React.act(async () => root.unmount()); element.remove(); }
});

test('атрибуты без метаданных и spread доступны для редактирования; ошибка ввода не теряется', async () => {
    const source = '<Card custom={getValue()} title="x" {...props} />';
    const draft = await createAttributeDraft(source, source);
    const element = document.createElement('div'); document.body.append(element); const root = createRoot(element); let applied;
    const change = async (control, text) => React.act(async () => { changeEditor(control, text); });
    try {
        await React.act(async () => { root.render(React.createElement(VisualAttributesEditor, { draft, onApply: async (_source, opening) => { applied = opening; }, onClose() {} })); await new Promise(resolve => setTimeout(resolve, 60)); });
        await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });
        const custom = element.querySelector('[aria-label="Исходный текст: custom"]');
        const spread = element.querySelector('[aria-label="Исходный текст: ...#1"]');
        assert.ok(custom && spread);
        assert.equal(getComputedStyle(custom.closest('.mdx-attribute-value-editor')).minHeight, '5.4rem');
        assert.equal(getComputedStyle(custom.closest('.cm-editor')).fontSize, '1.4rem');
        assert.equal(getComputedStyle(element.querySelector('.mdx-attribute-label')).fontSize, '1.4rem');
        assert.ok(custom.classList.contains('cm-lineWrapping'));
        assert.ok(element.querySelector('[aria-label="Открывающий тег компонента"] .cm-lineWrapping'));
        await change(custom, 'broken(');
        await React.act(async () => { element.querySelector('button[aria-label="Применить атрибуты"]').click(); await new Promise(resolve => setTimeout(resolve, 20)); });
        assert.equal(applied, undefined); assert.equal(editorText(custom), 'broken('); assert.ok(element.querySelector('[role="alert"]'));
        await change(custom, 'next()'); await change(spread, '...other');
        await React.act(async () => { element.querySelector('button[aria-label="Применить атрибуты"]').click(); await new Promise(resolve => setTimeout(resolve, 20)); });
        assert.equal(applied, '<Card custom={next()} title="x" {...other} />');
    } finally { await React.act(async () => root.unmount()); element.remove(); }
});


test('перечисления и добавление атрибута используют контролы приложения', async () => {
    const source = '<Card variant="one" appearance="dark" />';
    const draft = await createAttributeDraft(source, source);
    const attributeDefinitions = [
        { name: 'variant', type: 'string', possibleValues: ['one', 'two'], description: 'Вариант' },
        { name: 'appearance', type: 'enum', possibleValues: ['outlined', 'dark'], description: 'Оформление' },
        { name: 'active', type: 'boolean', description: 'Включено' },
    ];
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, attributeDefinitions, onApply: async () => {}, onClose() {},
            controls: {
                tooltip: ({ text, children }) => React.createElement('span', { 'data-tooltip': text }, children),
                add: ({ label, options, onChange }) => React.createElement('button', {
                    type: 'button', role: 'combobox', 'aria-label': label,
                    onClick: () => onChange(options.at(-1).value),
                }),
                select: ({ label, options, onChange, allowCustomValue }) => React.createElement('button', {
                    type: 'button', role: 'combobox', 'aria-label': label, 'data-custom': allowCustomValue,
                    onClick: () => onChange(options.at(-1).value),
                }),
            },
        })));
        const add = container.querySelector('[role="combobox"][aria-label="Добавить атрибут"]');
        assert.equal(container.querySelector('[role="combobox"][aria-label="Вариант (variant)"]')?.dataset.custom, 'true');
        assert.equal(container.querySelector('[role="combobox"][aria-label="Оформление (appearance)"]')?.dataset.custom, 'false');
        assert.ok(add);
        assert.equal(container.querySelector('select'), null);
        await React.act(async () => add.click());
        assert.ok(container.querySelector('input[type="checkbox"]'));
        const flag = container.querySelector('input[aria-label="Флаг: Включено (active)"]');
        assert.equal(flag.closest('[data-tooltip]').dataset.tooltip, 'Установить false');
        await React.act(async () => flag.click());
        assert.equal(flag.closest('[data-tooltip]').dataset.tooltip, 'Установить true');
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('можно удалить атрибут, переключить поле в JSX и добавить атрибут с собственным именем', async () => {
    const source = '<Card active={false} old={config.previous} />';
    const draft = await createAttributeDraft(source, source);
    const attributeDefinitions = [{ name: 'active', type: 'boolean' }];
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    let applied;
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, attributeDefinitions, onApply: async (_source, opening) => { applied = opening; }, onClose() {},
            controls: {
                add: ({ label, onChange }) => React.createElement('button', {
                    type: 'button', role: 'combobox', 'aria-label': label,
                    onClick: () => onChange('data-custom'),
                }),
            },
        })));
        assert.ok(!container.querySelector('[aria-label="Исходный текст: active"]'));
        await React.act(async () => container.querySelector('[aria-label="Редактировать JSX: active"]').click());
        assert.equal(editorText(container.querySelector('[aria-label="Исходный текст: active"]')), 'false');
        await React.act(async () => container.querySelector('[aria-label="Удалить: old"]').click());
        await React.act(async () => container.querySelector('[role="combobox"][aria-label="Добавить атрибут"]').click());
        const value = container.querySelector('[aria-label="JSX-значение: data-custom"]');
        assert.ok(value);
        await React.act(async () => {
            changeEditor(value, 'config.value');
        });
        await React.act(async () => container.querySelector('[aria-label="Применить атрибуты"]').click());
        assert.match(applied, /^<Card active=\{false\}\s+data-custom=\{config.value\}\s*\/>$/);
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});


test('длинное название атрибута показывается целиком и без точки в конце', async () => {
    const source = '<Card stretch />';
    const description = 'Растягивает вкладки на всю ширину контейнера.';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, attributeDefinitions: [{ name: 'stretch', type: 'boolean', description }], onApply: async () => {}, onClose() {},
        })));
        const input = container.querySelector('[aria-label="Имя атрибута: stretch"]');
        assert.equal(input.parentElement.textContent.trim(), 'Растягивает вкладки на всю ширину контейнера (stretch)');
        await React.act(async () => input.focus());
        assert.equal(input.value, 'stretch');
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('массив и объект можно редактировать как JSON, выражения остаются JSX', async () => {
    const source = '<Card items={[1, { x: "old" }]} options={{ enabled: true }} dynamic={config.current} />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    let applied;
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, onApply: async (_source, opening) => { applied = opening; }, onClose() {},
        })));
        const items = container.querySelector('[aria-label="JSON-значение: items"]');
        const options = container.querySelector('[aria-label="JSON-значение: options"]');
        assert.ok(items && options);
        assert.deepEqual(JSON.parse(editorText(items)), [1, { x: 'old' }]);
        assert.deepEqual(JSON.parse(editorText(options)), { enabled: true });
        const { diagnosticCount, forceLinting } = require('@codemirror/lint');
        const { foldAll, foldedRanges } = require('@codemirror/language');
        const view = EditorView.findFromDOM(items);
        assert.ok(view.dom.querySelector('.cm-foldGutter'));
        await React.act(async () => foldAll(view));
        assert.ok(foldedRanges(view.state).size > 0);
        await React.act(async () => {
            changeEditor(items, '[2, {"x":}]');
            forceLinting(view);
        });
        assert.ok(diagnosticCount(view.state) > 0);
        assert.ok(container.querySelector('[aria-label="Исходный текст: dynamic"]'));
        await React.act(async () => {
            changeEditor(items, '[2, {"x":"new"}]');
        });
        await React.act(async () => container.querySelector('[aria-label="Применить атрибуты"]').click());
        assert.equal(applied, [
            '<Card',
            '  items={[2, { x: "new" }]}',
            '  options={{ enabled: true }}',
            '  dynamic={config.current}',
            '/>',
        ].join('\n'));
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('строковый атрибут без манифеста редактируется в поле Strapi или CodeMirror', async () => {
    const source = '<Card title="Пример" />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, onApply: async () => {}, onClose() {},
            controls: { input: ({ label, value }) => React.createElement('input', { 'aria-label': label, value, readOnly: true }) },
        })));
        assert.equal(container.querySelector('input[aria-label="title"]')?.value, 'Пример');
        await React.act(async () => container.querySelector('[aria-label="Редактировать JSX: title"]').click());
        assert.equal(editorText(container.querySelector('[aria-label="Исходный текст: title"]')), 'Пример');
        assert.ok(!container.querySelector('input[aria-label="title"]'));
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('добавленный атрибут принимает строковый литерал и сохраняет пустое значение как JSX-флаг', async () => {
    const source = '<Card />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const names = ['Test', 'data-example'];
    let applied;
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, onApply: async (_source, opening) => { applied = opening; }, onClose() {},
            controls: {
                add: ({ label, onChange }) => React.createElement('button', {
                    type: 'button', 'aria-label': label, onClick: () => onChange(names.shift()),
                }),
            },
        })));
        const add = container.querySelector('button[aria-label="Добавить атрибут"]');
        await React.act(async () => add.click());
        await React.act(async () => add.click());
        await React.act(async () => changeEditor(container.querySelector('[aria-label="JSX-значение: data-example"]'), '"test"'));
        await React.act(async () => container.querySelector('[aria-label="Применить атрибуты"]').click());
        assert.equal(applied, '<Card Test data-example="test" />');
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('после добавления атрибута поиск очищается и фокус переходит на значение', async () => {
    const draft = await createAttributeDraft('<Card />', '<Card />');
    const attributeDefinitions = [
        { name: 'title', type: 'string', description: 'Заголовок' },
        { name: 'tone', type: 'string', description: 'Тон', possibleValues: ['light', 'dark'] },
        { name: 'settings', type: 'object', description: 'Настройки' },
    ];
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, attributeDefinitions, onApply: async () => {}, onClose() {},
            controls: {
                select: ({ label }) => React.createElement('button', { type: 'button', role: 'combobox', 'aria-label': label }),
            },
        })));
        const search = container.querySelector('input[aria-label="Добавить атрибут"]');
        const add = () => Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Добавить');
        const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
        for (const [query, selector] of [
            ['title', 'input[aria-label="Заголовок (title)"]'],
            ['tone', '[role="combobox"][aria-label="Тон (tone)"]'],
            ['settings', '[contenteditable="true"][aria-label="JSON-значение: Настройки (settings)"]'],
            ['data-custom', '[contenteditable="true"][aria-label="JSX-значение: data-custom"]'],
        ]) {
            await React.act(async () => {
                search.focus();
                setter.call(search, query);
                search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
            });
            await React.act(async () => add().click());
            assert.equal(search.value, '');
            const valueInput = container.querySelector(selector);
            assert.ok(valueInput, selector);
            assert.equal(document.activeElement, valueInput, selector);
        }
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('общая ошибка атрибутов использует Alert приложения рядом с применением', async () => {
    const draft = await createAttributeDraft('<Card tone="light" />', '<Card tone="light" />');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, onApply: async () => {}, onClose() {},
            controls: {
                add: ({ label, onChange }) => React.createElement('button', {
                    type: 'button', 'aria-label': label, onClick: () => onChange('tone'),
                }),
                alert: (message) => React.createElement('div', { 'data-app-alert': '' }, message),
            },
        })));
        await React.act(async () => container.querySelector('[aria-label="Добавить атрибут"]').click());
        const alert = container.querySelector('[data-app-alert]');
        assert.equal(alert?.textContent, 'Атрибут tone уже есть');
        assert.equal(alert?.parentElement.querySelector('[aria-label="Применить атрибуты"]') !== null, true);
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('подсказки попапа используют компонент приложения для выхода за границы области прокрутки', async () => {
    const source = '<Card enabled />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, onApply: async () => {}, onClose() {},
            controls: {
                tooltip: ({ text, children }) => React.createElement('div', { 'data-tooltip': text }, children),
            },
        })));
        assert.ok(container.querySelector('[data-tooltip="Удалить: enabled"] button'));
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('флажок любого именованного атрибута переключает JSX-флаг, false и значение поля', async () => {
    const source = '<Card title="Пример" />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    let applied;
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, onApply: async (_source, opening) => { applied = opening; }, onClose() {},
        })));
        const checkbox = () => container.querySelector('.mdx-attribute-actions input[type="checkbox"]');
        assert.ok(checkbox());
        assert.equal(checkbox().checked, false);
        await React.act(async () => checkbox().click());
        assert.ok(checkbox().checked);
        await React.act(async () => container.querySelector('[aria-label="Применить атрибуты"]').click());
        assert.equal(applied, '<Card title />');
        await React.act(async () => checkbox().click());
        assert.equal(checkbox().closest('[data-mdx-flag]')?.getAttribute('data-mdx-flag'), 'false');
        await React.act(async () => container.querySelector('[aria-label="Применить атрибуты"]').click());
        assert.equal(applied, '<Card title={false} />');
        const input = container.querySelector('input[aria-label="title"]');
        assert.equal(input?.value, '');
        await React.act(async () => {
            Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, 'Новый');
            input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        });
        assert.equal(checkbox().checked, false);
        assert.equal(checkbox().closest('[data-mdx-flag]')?.getAttribute('data-mdx-flag'), 'unset');
        await React.act(async () => container.querySelector('[aria-label="Применить атрибуты"]').click());
        assert.equal(applied, '<Card title="Новый" />');
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('raw показывает значение, имя сохраняется при применении, кнопка активна только после правки', async () => {
    const source = '<Card title="Пример" active />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    let applied;
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, onApply: async (_source, opening) => { applied = opening; }, onClose() {},
        })));
        const button = container.querySelector('[aria-label="Применить атрибуты"]');
        assert.equal(button.textContent, 'Применить');
        assert.equal(button.disabled, true);
        await React.act(async () => container.querySelector('[aria-label="Редактировать JSX: title"]').click());
        const raw = container.querySelector('[aria-label="Исходный текст: title"]');
        assert.equal(editorText(raw), 'Пример');
        assert.equal(button.disabled, true);
        const name = container.querySelector('[aria-label="Имя атрибута: title"]');
        await React.act(async () => {
            Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(name, 'heading');
            name.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
            changeEditor(raw, '"новое"');
        });
        assert.equal(applied, undefined);
        assert.equal(button.disabled, false);
        await React.act(async () => button.click());
        assert.equal(applied, '<Card heading="новое" active />');
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('raw различает число и строку из цифр', async () => {
    const source = '<Card numeric={1} label="2" />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    let applied;
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, onApply: async (_source, opening) => { applied = opening; }, onClose() {},
        })));
        await React.act(async () => container.querySelector('[aria-label="Редактировать JSX: numeric"]').click());
        await React.act(async () => container.querySelector('[aria-label="Редактировать JSX: label"]').click());
        await React.act(async () => {
            changeEditor(container.querySelector('[aria-label="Исходный текст: numeric"]'), '123');
            changeEditor(container.querySelector('[aria-label="Исходный текст: label"]'), '"123"');
        });
        await React.act(async () => container.querySelector('[aria-label="Применить атрибуты"]').click());
        assert.equal(applied, '<Card numeric={123} label="123" />');
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('GraphQL typename is hidden and cannot be added as a custom MDX attribute', async () => {
    const source = '<Card __typename="CardData" />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const names = ['__typename', 'title'];
    let options;
    let opening;
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft,
            attributeDefinitions: [{ name: '__typename', required: true }, { name: 'title', type: 'string' }],
            onApply: async (_source, result) => { opening = result; },
            onClose() {},
            controls: {
                add: ({ label, options: next, onChange }) => {
                    options = next;
                    return React.createElement('button', {
                        type: 'button', 'aria-label': label, onClick: () => onChange(names.shift()),
                    });
                },
            },
        })));
        const add = container.querySelector('[aria-label="Добавить атрибут"]');
        assert.equal(container.querySelector('[aria-label="Поля атрибутов"]').textContent.includes('__typename'), false);
        assert.deepEqual(options.map(option => option.value), ['title']);
        await React.act(async () => add.click());
        assert.match(container.textContent, /Введите допустимое имя атрибута/);
        await React.act(async () => add.click());
        const input = container.querySelector('textarea[aria-label="title"], input[aria-label="title"]');
        assert.ok(input);
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set;
        await React.act(async () => {
            setter.call(input, 'Тест');
            input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        });
        await React.act(async () => container.querySelector('[aria-label="Применить атрибуты"]').click());
        assert.match(opening, /__typename="CardData"/);
        assert.match(opening, /title="Тест"/);
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('adding a boolean attribute checks it immediately and offers no text value', async () => {
    const draft = await createAttributeDraft('<Card />', '<Card />');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    let opening;
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft,
            attributeDefinitions: [{ name: 'targetBlank', type: 'boolean', possibleTypes: ['false', 'true'] }],
            onApply: async (_source, result) => { opening = result; },
            onClose() {},
            controls: {
                add: ({ label, onChange }) => React.createElement('button', {
                    type: 'button', 'aria-label': label, onClick: () => onChange('targetBlank'),
                }),
            },
        })));
        await React.act(async () => container.querySelector('[aria-label="Добавить атрибут"]').click());
        const checkbox = container.querySelector('input[aria-label="Флаг: targetBlank"]');
        assert.ok(checkbox?.checked);
        assert.equal(container.querySelector('[aria-label="targetBlank"], [aria-label="JSX-значение: targetBlank"]'), null);
        assert.equal(document.activeElement, checkbox);
        await React.act(async () => container.querySelector('[aria-label="Применить атрибуты"]').click());
        assert.equal(opening, '<Card targetBlank />');
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('the opening tag reflects an attribute rename before applying and preserves subsequent code edits', async () => {
    const source = '<Button targetBlank type="button" />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    let applied;
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft,
            attributeDefinitions: [{ name: 'targetBlank', type: 'boolean' }],
            onApply: async (_source, opening) => { applied = opening; },
            onClose() {},
        })));
        const input = container.querySelector('[aria-label="Имя атрибута: targetBlank"]');
        const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
        await React.act(async () => {
            input.focus();
            setter.call(input, 'targetBlankT');
            input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        });
        const opening = container.querySelector('[aria-label="Открывающий тег компонента"]');
        assert.equal(editorText(opening), '<Button targetBlankT type="button" />');
        assert.equal(applied, undefined);
        await React.act(async () => changeEditor(opening, '<Button targetBlankT type="submit" />'));
        await React.act(async () => container.querySelector('[aria-label="Применить атрибуты"]').click());
        assert.equal(applied, '<Button targetBlankT type="submit" />');
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('opening-tag tooltips mount outside the CodeMirror field', async () => {
    const { showTooltip } = require('@codemirror/view');
    const source = '<Card />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const tooltip = showTooltip.of({
        pos: 1,
        create() {
            const element = document.createElement('div');
            element.textContent = 'Подсказка атрибута';
            return { dom: element };
        },
    });
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, language: tooltip, onApply: async () => {}, onClose() {},
        })));
        const field = container.querySelector('[aria-label="Открывающий тег компонента"]');
        const popup = container.querySelector('.cm-tooltip');
        assert.ok(popup);
        assert.equal(popup.textContent, 'Подсказка атрибута');
        assert.equal(field.contains(popup), false);
        assert.ok(popup.closest('[role="group"]'));
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('applying formats the edited opening tag without formatting the component body or neighbouring MDX', async () => {
    const opening = '<Button data={{n:1}}>';
    const before = 'Первый  абзац.\r\n\r\n';
    const after = '\r\n\r\nТекст  внутри.\r\n\r\n</Button>\r\n';
    const draft = await createAttributeDraft(before + opening + after, opening);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    let applied;
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, onApply: async (source) => { applied = source; }, onClose() {},
        })));
        const code = container.querySelector('[aria-label="Открывающий тег компонента"]');
        await React.act(async () => changeEditor(code, "<Button  data={{n:1}} type = 'button'>"));
        await React.act(async () => container.querySelector('[aria-label="Применить атрибуты"]').click());
        assert.equal(applied, before + '<Button data={{ n: 1 }} type="button">' + after);
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('attribute form uses source order and appends new fields in selection order', async () => {
    const source = '<Button title="Test" id="test" />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const names = ['type', 'disabled'];
    const order = () => Array.from(container.querySelectorAll('input.mdx-attribute-name'), input => input.value);
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft,
            attributeDefinitions: [
                {name:'disabled', type: 'boolean'}, {name: 'id', type: 'string'},
                {name: 'type', type:'enum', possibleValues: ['button', 'submit']}, {name: 'title', type: 'string'},
            ],
            onApply: async () => {},
            onClose() {},
            controls: {
                add: ({ label, onChange }) => React.createElement('button', {
                    type: 'button', 'aria-label': label, onClick: () => onChange(names.shift()),
                }),
            },
        })));
        assert.deepEqual(order(), ['title', 'id']);
        const add = container.querySelector('[aria-label="Добавить атрибут"]');
        await React.act(async () => add.click());
        await React.act(async () => add.click());
        assert.deepEqual(order(), ['title', 'id', 'type', 'disabled']);
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('CSS attributes use one CSS editor and save formatted values in their original MDX representation', async () => {
    const cases = [
        {
            source: '<ResponsiveStyle S=".old{&#10;color:red}" M=".large{color:blue}" />',
            fields: { S: '.old{\ncolor:red}', M: '.large{color:blue}' },
            edit: ['S', '.new{color:green}'],
            verify: output => {
                assert.doesNotMatch(output, /&#(?:10|13);/);
                assert.match(output, /S="\.new \{\r?\n +color: green;\r?\n\s*\}"/);
            },
        },
        {
            source: '<Card style={{ marginTop: 12, color: "red" }} />',
            fields: { style: 'margin-top: 12;\ncolor: red;' },
            edit: ['style', 'margin-top:12;color:green;--marker:url("data:a;b")'],
            verify: output => {
                assert.match(output, /marginTop: 12/);
                assert.match(output, /color: "green"/);
                assert.match(output, /"--marker":/);
                assert.match(output, /data:a;b/);
            },
        },
    ];

    for (const { source, fields, edit, verify } of cases) {
        const draft = await createAttributeDraft(source, source);
        const container = document.createElement('div');
        document.body.append(container);
        const root = createRoot(container);
        let applied;
        try {
            await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
                draft, onApply: async (output) => { applied = output; }, onClose() {},
            })));
            await React.act(async () => {});
            for (const [name, css] of Object.entries(fields)) {
                const control = container.querySelector(`[aria-label="CSS: ${name}"]`);
                assert.ok(control, name);
                assert.equal(editorText(control), css);
                assert.equal(container.querySelector(`[aria-label="Редактировать JSX: ${name}"]`), null);
            }
            const control = container.querySelector(`[aria-label="CSS: ${edit[0]}"]`);
            await React.act(async () => changeEditor(control, edit[1]));
            await React.act(async () => container.querySelector('[aria-label="Применить атрибуты"]').click());
            assert.ok(applied);
            verify(applied);
        } finally {
            await React.act(async () => root.unmount());
            container.remove();
        }
    }
});

test('CSS typing keeps the last opening-tag preview while the next preview is built', async () => {
    const { flushSync } = require('react-dom');
    const source = '<ResponsiveStyle S=".old{color:red}" />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, onApply: async () => {}, onClose() {},
        })));
        const css = container.querySelector('[aria-label="CSS: S"]');
        await React.act(async () => changeEditor(css, '.probe { color: black; }'));
        const opening = container.querySelector('[aria-label="Открывающий тег компонента"]');
        assert.match(editorText(opening), /probe/);
        React.act(() => {
            flushSync(() => changeEditor(css, '.probe { color: black; background: url('));
            assert.match(editorText(opening), /probe/);
        });
        await React.act(async () => {});
        assert.match(editorText(opening), /background/);
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('MDX errors request confirmation before applying and returning to edit retains the attribute', async () => {
    const opening = '<Badge id="old" />';
    const source = '<div id="repeat" />\n\n' + opening;
    const draft = await createAttributeDraft(source, opening);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    const edited = '<Badge id="repeat" />';
    const button = (label) => [...document.querySelectorAll('button')].find(element => element.textContent.trim() === label);
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, onApply: async (output) => { changes.push(output); }, onClose() {},
        })));
        const code = container.querySelector('[aria-label="Открывающий тег компонента"]');
        await React.act(async () => changeEditor(code, edited));
        const apply = () => container.querySelector('[aria-label="Применить атрибуты"]').click();
        await React.act(async () => apply());
        assert.deepEqual(changes, []);
        assert.match(document.querySelector('dialog[open]').textContent, /repeat/);
        await React.act(async () => button('Вернуться к правкам').click());
        assert.equal(editorText(code), edited);
        assert.deepEqual(changes, []);
        await React.act(async () => apply());
        await React.act(async () => button('Всё равно применить').click());
        assert.deepEqual(changes, [source.replace(opening, edited)]);
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('fast consecutive input in a scalar attribute preserves both typed characters', async () => {
    const source = '<Card title="old" />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    let applied;
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, onApply: async (output) => { applied = output; }, onClose() {},
        })));
        const field = container.querySelector('[aria-label="title"]');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        for (const letter of ['A', 'B']) {
            setter.call(field, field.value + letter);
            field.dispatchEvent(new window.Event('input', { bubbles: true }));
        }
        await React.act(async () => {});
        await React.act(async () => container.querySelector('[aria-label="Применить атрибуты"]').click());
        assert.equal(applied, '<Card title="oldAB" />');
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('raw attribute input updates the opening tag before Apply, including a partial expression', async () => {
    const source = '<Card render={getTitle()} />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, onApply: async (output) => { changes.push(output); }, onClose() {},
        })));
        const raw = container.querySelector('[aria-label="Исходный текст: render"]');
        const opening = container.querySelector('[aria-label="Открывающий тег компонента"]');
        await React.act(async () => changeEditor(raw, 'compute('));
        assert.equal(editorText(opening), '<Card render={compute(} />');
        await React.act(async () => changeEditor(raw, 'compute("new")'));
        assert.equal(editorText(opening), '<Card render={compute("new")} />');
        assert.deepEqual(changes, []);
        await React.act(async () => container.querySelector('[aria-label="Применить атрибуты"]').click());
        assert.deepEqual(changes, ['<Card render={compute("new")} />']);
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('switching back from raw mode commits the same opening tag shown in the form', async () => {
    const source = '<Card title="old" />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    let applied;
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, onApply: async (output) => { applied = output; }, onClose() {},
        })));
        const control = (name) => container.querySelector(`[aria-label="${name}"]`);
        await React.act(async () => control('Редактировать JSX: title').click());
        await React.act(async () => changeEditor(control('Исходный текст: title'), '"new"'));
        assert.equal(editorText(control('Открывающий тег компонента')), '<Card title="new" />');
        await React.act(async () => control('Показать поле: title').click());
        assert.equal(control('title').value, 'new');
        await React.act(async () => control('Применить атрибуты').click());
        assert.equal(applied, '<Card title="new" />');
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('перестановка атрибутов клавиатурой сохраняет порядок со spread', async () => {
    const source = '<Card first="1" {...props} last="2" />';
    const draft = await createAttributeDraft(source, source);
    const element = document.createElement('div'); document.body.append(element); const root = createRoot(element); let applied;
    try {
        await React.act(async () => { root.render(React.createElement(VisualAttributesEditor, { draft, onApply: async (_source, opening) => { applied = opening; }, onClose() {} })); await new Promise(resolve => setTimeout(resolve, 80)); });
        const handle = element.querySelector('button[aria-label="Переместить: last"]');
        assert.ok(handle);
        await React.act(async () => { handle.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })); await new Promise(resolve => setTimeout(resolve, 60)); });
        await React.act(async () => { element.querySelector('button[aria-label="Применить атрибуты"]').click(); await new Promise(resolve => setTimeout(resolve, 60)); });
        assert.equal(applied, '<Card first="1" last="2" {...props} />');
    } finally { await React.act(async () => root.unmount()); element.remove(); }
});

test('undo restores a removed attribute with its live raw draft and its original position', async () => {
    const source = '<Card first="1" render={getTitle()} last="2" />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    let applied;
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, onApply: async (output) => { applied = output; }, onClose() {},
        })));
        const control = (label) => container.querySelector(`[aria-label="${label}"]`);
        await React.act(async () => changeEditor(control('Исходный текст: render'), 'getNewTitle()'));
        await React.act(async () => control('Удалить: render').click());
        assert.equal(control('Исходный текст: render'), null);
        await React.act(async () => document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', {
            key: 'z', ctrlKey: true, bubbles: true, cancelable: true,
        })));
        assert.equal(editorText(control('Исходный текст: render')), 'getNewTitle()');
        await React.act(async () => control('Применить атрибуты').click());
        assert.equal(applied, '<Card first="1" render={getNewTitle()} last="2" />');
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('raw value fields use JavaScript syntax and accept bare array, object and arrow function expressions', async () => {
    const { syntaxTree, foldable } = require('@codemirror/language');
    const source = '<Card list={items} data={getData()} onClick={handler} />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    let applied;
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, onApply: async (output) => { applied = output; }, onClose() {},
        })));
        const list = container.querySelector('[aria-label="Исходный текст: list"]');
        const data = container.querySelector('[aria-label="Исходный текст: data"]');
        const onClick = container.querySelector('[aria-label="Исходный текст: onClick"]');
        await React.act(async () => changeEditor(list, '[x,\ny,\nz]'));
        await React.act(async () => changeEditor(data, '{ x: 1,\ny: 2 }'));
        await React.act(async () => changeEditor(onClick, '(data) => {\nalert(data);\n}'));
        const state = EditorView.findFromDOM(onClick).state;
        assert.match(syntaxTree(state).toString(), /ArrowFunction/);
        assert.ok(foldable(state, 0, state.doc.line(1).to));
        await React.act(async () => container.querySelector('[aria-label="Применить атрибуты"]').click());
        assert.match(applied, /list=\{\[x, y, z\]\}/);
        assert.match(applied, /data=\{\{ x: 1, y: 2 \}\}/);
        assert.match(applied, /onClick=\{\(data\) => \{/);
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('new event handler uses raw JavaScript even when an old manifest says string', async () => {
    const source = '<Button />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    let applied;
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft,
            attributeDefinitions: [{ name: 'onTransitionEnd', type: 'string' }],
            onApply: async (output) => { applied = output; },
            onClose() {},
            controls: {
                add: ({ label, onChange }) => React.createElement('button', {
                    'aria-label': label, onClick: () => onChange('onTransitionEnd'),
                }),
            },
        })));
        await React.act(async () => container.querySelector('[aria-label="Добавить атрибут"]').click());
        const value = container.querySelector('[aria-label="JSX-значение: onTransitionEnd"]');
        assert.ok(value);
        assert.equal(editorText(value), '');
        assert.equal(container.querySelector('[aria-label="Флаг: onTransitionEnd"]'), null);
        await React.act(async () => changeEditor(value, 'handleTransition'));
        await React.act(async () => container.querySelector('[aria-label="Применить атрибуты"]').click());
        assert.equal(applied, '<Button onTransitionEnd={handleTransition} />');
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('dropping a handle over another value reorders rows without inserting text into the editor', async () => {
    const source = '<Card first="1" style={{ height: "12px" }} />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const transferred = new Map();
    let dragImage;
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, onApply: async () => {}, onClose() {},
        })));
        const css = container.querySelector('[aria-label="CSS: style"]');
        const handle = container.querySelector('[aria-label="Переместить: first"]');
        const row = css.closest('.mdx-attribute-row');
        row.getBoundingClientRect = () => ({ top: 0, height: 100 });
        const dispatch = (target, type) => {
            const event = new window.MouseEvent(type, { clientY: 75, bubbles: true, cancelable: true });
            Object.defineProperty(event, 'dataTransfer', {
                value: {
                    setData: (format, value) => transferred.set(format, value),
                    setDragImage: (element) => { dragImage = element; },
                },
            });
            target.dispatchEvent(event);
            return event;
        };
        await React.act(async () => dispatch(handle, 'dragstart'));
        assert.ok(dragImage === handle.closest('.mdx-attribute-row'), 'Drag preview uses the full row');
        assert.equal(transferred.has('text/plain'), false);
        await React.act(async () => assert.equal(dispatch(css, 'drop').defaultPrevented, true));
        assert.equal(editorText(css), 'height: 12px;');
        const opening = editorText(container.querySelector('[aria-label="Открывающий тег компонента"]'));
        assert.match(opening, /^<Card style=.+ first="1" \/>$/);
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('CSS field offers property and value completions in JSX style and ResponsiveStyle', async () => {
    const { startCompletion, currentCompletions } = require('@codemirror/autocomplete');
    const cases = [
        ['<Card style={{ color: "red" }} />', 'style', 'col', 'color', 'color: in', 'inherit'],
        ['<ResponsiveStyle S="a{color:red}" />', 'S', 'a{ col', 'color', 'a{ color: in', 'inherit'],
    ];
    for (const [source, field, propertyInput, property, valueInput, value] of cases) {
        const draft = await createAttributeDraft(source, source);
        const container = document.createElement('div');
        document.body.append(container);
        const root = createRoot(container);
        try {
            await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
                draft, onApply: async () => {}, onClose() {},
            })));
            const control = container.querySelector(`[aria-label="CSS: ${field}"]`);
            const view = EditorView.findFromDOM(control);
            for (const [input, option] of [[propertyInput, property], [valueInput, value]]) {
                await React.act(async () => {
                    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: input }, selection: { anchor: input.length } });
                    assert.equal(startCompletion(view), true);
                    await new Promise(resolve => setTimeout(resolve, 100));
                });
                assert.ok(currentCompletions(view.state).some(item => item.label === option), `${field}: ${option}`);
            }
        } finally {
            await React.act(async () => root.unmount());
            container.remove();
        }
    }
});

test('reopening a formatted ResponsiveStyle attribute keeps CSS block indentation', async () => {
    const source = '<ResponsiveStyle\n  S=".probe {\n  color: black;\n}"\n/>';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, onApply: async () => {}, onClose() {},
        })));
        assert.equal(editorText(container.querySelector('[aria-label="CSS: S"]')), '.probe {\n  color: black;\n}');
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('CodeMirror CSS inserts a line on Enter and Shift+Enter', async () => {
    const source = '<ResponsiveStyle S=".probe { color: black; }" />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, onApply: async () => {}, onClose() {},
        })));
        const field = container.querySelector('[aria-label="CSS: S"]');
        const view = EditorView.findFromDOM(field);
        view.dispatch({ selection: { anchor: '.probe {'.length } });
        for (const shiftKey of [false, true]) {
            const lines = view.state.doc.lines;
            await React.act(async () => field.dispatchEvent(new window.KeyboardEvent('keydown', {
                key: 'Enter', shiftKey, bubbles: true, cancelable: true,
            })));
            assert.ok(view.state.doc.lines > lines);
        }
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});

test('invalid CSS is marked in its field and never applies through the form or the opening tag', async () => {
    const { diagnosticCount, forceLinting } = require('@codemirror/lint');
    const source = '<ResponsiveStyle S=".probe { color: black; }" />';
    for (const editOpening of [false, true]) {
        const draft = await createAttributeDraft(source, source);
        const container = document.createElement('div');
        document.body.append(container);
        const root = createRoot(container);
        const applied = [];
        const notifications = [];
        try {
            await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
                draft,
                onApply: async (...parameters) => applied.push(parameters),
                onClose() {},
                controls: { notifyError: (message) => notifications.push(message) },
            })));
            const opening = container.querySelector('[aria-label="Открывающий тег компонента"]');
            const editor = () => container.querySelector('[aria-label="CSS: S"]');
            const apply = () => container.querySelector('button[aria-label="Применить атрибуты"]').click();
            await React.act(async () => changeEditor(editOpening ? opening : editor(),
                editOpening ? '<ResponsiveStyle S=".probe { color: black;" />' : '.probe { color: black;',
            ));
            await React.act(async () => apply());
            assert.equal(applied.length, 0);
            assert.equal(notifications.length, 1);
            assert.match(notifications[0], /CSS.*S/);
            const cssView = EditorView.findFromDOM(editor());
            await React.act(async () => forceLinting(cssView));
            assert.ok(diagnosticCount(cssView.state) > 0);

            await React.act(async () => changeEditor(editor(), '.probe { color: blue; }'));
            await React.act(async () => forceLinting(cssView));
            assert.equal(diagnosticCount(cssView.state), 0);
            await React.act(async () => apply());
            assert.equal(applied.length, 1);
            assert.match(applied[0][1], /color: blue/);
        } finally {
            await React.act(async () => root.unmount());
            container.remove();
        }
    }
});

test('the opening tag editor leaves scrolling to the containing dialog', async () => {
    const source = '<Card title="Simple tag" />';
    const draft = await createAttributeDraft(source, source);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, onApply: async () => {}, onClose() {},
        })));
        const opening = container.querySelector('[aria-label="Открывающий тег компонента"]');
        assert.equal(getComputedStyle(opening).overflow, 'visible');
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});
