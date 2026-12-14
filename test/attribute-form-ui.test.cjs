const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
for (const name of ['window', 'document', 'navigator', 'MutationObserver', 'DOMParser', 'HTMLElement', 'Node', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
for (const ext of ['.ts', '.tsx']) require.extensions[ext] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.Node16, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText, filename);
const React = require('react');
const { createRoot } = require('react-dom/client');
const { createAttributeDraft } = require('../src/components/VisualEditor/attributeSource.ts');
const { VisualAttributesEditor } = require('../src/components/VisualEditor/VisualAttributesEditor.tsx');
dom.window.Range.prototype.getClientRects = () => [];
dom.window.Range.prototype.getBoundingClientRect = () => new dom.window.DOMRect();
test('форма атрибутов меняет enum и checkbox и применяет валидный открывающий тег', async () => {
    const source = `<Card kind='one' active={false} {...props} />`;
    const draft = await createAttributeDraft(source, source);
    const definitions = [{ name: 'kind', type: 'string', possibleValues: ['one', 'two'], valueDescriptions: [{ value: 'two', description: 'Контурный' }], description: 'Вид' }, { name: 'active', type: 'boolean', description: 'Включено' }];
    const element = document.createElement('div'); document.body.append(element); const root = createRoot(element); let applied;
    try {
        await React.act(async () => { root.render(React.createElement(VisualAttributesEditor, { draft, attributeDefinitions: definitions, onApply: async (_source, opening) => { applied = opening; }, onClose() {} })); await new Promise(resolve => setTimeout(resolve, 30)); });
        await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
        const select = element.querySelector('select'); const checkbox = element.querySelector('input[type=checkbox]');
        assert.ok(select && checkbox); assert.match(element.textContent, /Вид/); assert.equal(select.value, '"one"'); assert.equal(select.options[2].textContent, 'Контурный'); assert.equal(checkbox.checked, false);
        await React.act(async () => { select.value = '"two"'; select.dispatchEvent(new dom.window.Event('change', { bubbles: true })); checkbox.click(); await new Promise(resolve => setTimeout(resolve, 30)); });
        await React.act(async () => { element.querySelector('button[aria-label="Применить атрибуты"]').click(); await new Promise(resolve => setTimeout(resolve, 30)); });
        assert.equal(applied, '<Card kind={"two"} active={true} {...props} />');
    } finally { await React.act(async () => root.unmount()); element.remove(); }
});

test('атрибуты без метаданных и spread доступны для редактирования; ошибка ввода не теряется', async () => {
    const source = '<Card custom={getValue()} title="x" {...props} />';
    const draft = await createAttributeDraft(source, source);
    const element = document.createElement('div'); document.body.append(element); const root = createRoot(element); let applied;
    const change = async (control, text) => React.act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(control, text); control.dispatchEvent(new dom.window.Event('input', { bubbles: true })); });
    try {
        await React.act(async () => { root.render(React.createElement(VisualAttributesEditor, { draft, onApply: async (_source, opening) => { applied = opening; }, onClose() {} })); await new Promise(resolve => setTimeout(resolve, 60)); });
        await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });
        const custom = element.querySelector('[aria-label="Исходный текст: custom"]');
        const spread = element.querySelector('[aria-label="Исходный текст: ...#1"]');
        assert.ok(custom && spread);
        await change(custom, 'custom={broken(');
        await React.act(async () => { element.querySelector('button[aria-label="Применить атрибуты"]').click(); await new Promise(resolve => setTimeout(resolve, 20)); });
        assert.equal(applied, undefined); assert.equal(custom.value, 'custom={broken('); assert.ok(element.querySelector('[role="alert"]'));
        await change(custom, 'custom={next()}'); await change(spread, '{...other}');
        await React.act(async () => { element.querySelector('button[aria-label="Применить атрибуты"]').click(); await new Promise(resolve => setTimeout(resolve, 20)); });
        assert.equal(applied, '<Card custom={next()} title="x" {...other} />');
    } finally { await React.act(async () => root.unmount()); element.remove(); }
});


test('перечисления и добавление атрибута используют контролы приложения', async () => {
    const source = '<Card variant="one" />';
    const draft = await createAttributeDraft(source, source);
    const attributeDefinitions = [
        { name: 'variant', type: 'string', possibleValues: ['one', 'two'], description: 'Вариант' },
        { name: 'active', type: 'boolean', description: 'Включено' },
    ];
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await React.act(async () => root.render(React.createElement(VisualAttributesEditor, {
            draft, attributeDefinitions, onApply: async () => {}, onClose() {},
            controls: {
                add: ({ label, options, onChange }) => React.createElement('button', {
                    type: 'button', role: 'combobox', 'aria-label': label,
                    onClick: () => onChange(options.at(-1).value),
                }),
                select: ({ label, options, onChange }) => React.createElement('button', {
                    type: 'button', role: 'combobox', 'aria-label': label,
                    onClick: () => onChange(options.at(-1).value),
                }),
            },
        })));
        const add = container.querySelector('[role="combobox"][aria-label="Добавить атрибут"]');
        assert.ok(container.querySelector('[role="combobox"][aria-label="Вариант"]'));
        assert.ok(add);
        assert.equal(container.querySelector('select'), null);
        await React.act(async () => add.click());
        assert.ok(container.querySelector('input[type="checkbox"]'));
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
        assert.equal(container.querySelector('[aria-label="Исходный текст: active"]').value, 'active={false}');
        await React.act(async () => container.querySelector('[aria-label="Удалить: old"]').click());
        await React.act(async () => container.querySelector('[role="combobox"][aria-label="Добавить атрибут"]').click());
        const value = container.querySelector('[aria-label="JSX-значение: data-custom"]');
        assert.ok(value);
        await React.act(async () => {
            Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(value, '{config.value}');
            value.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        });
        await React.act(async () => container.querySelector('[aria-label="Применить атрибуты"]').click());
        assert.match(applied, /^<Card active=\{false\}\s+data-custom=\{config.value\}\s*\/>$/);
    } finally {
        await React.act(async () => root.unmount());
        container.remove();
    }
});
