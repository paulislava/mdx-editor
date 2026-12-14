const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
for (const name of ['window', 'document', 'navigator', 'MutationObserver', 'DOMParser', 'HTMLElement', 'Node', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.Node16, esModuleInterop: true } }).outputText, filename);
const { Editor } = require('@tiptap/core');
const { visualExtensions } = require('../src/components/VisualEditor/extensions.ts');
const { createVisualSession } = require('../src/components/VisualEditor/model.ts');

test('карточки содержат таблицы атрибутов без вычисления JSX и сохраняют inline HTML', async () => {
    const source = '<Card enabled title="Текст" count={globalThis.cardTest()} bold={false} p={"2x"} />\n\nТекст <Badge {...props} /> рядом\n\n<Empty value={foo}></Empty>\n';
    const session = await createVisualSession(source);
    const element = document.createElement('div');
    const editor = new Editor({ element, extensions: visualExtensions, content: session.content });
    try {
        const cards = element.querySelectorAll('[data-mdx-component-card]');
        assert.equal(cards.length, 3);
        assert.equal(cards[0].querySelector('[data-mdx-component-card-label]').textContent, 'Card');
        assert.equal(cards[0].querySelector('table').rows.length, 5);
        const values = cards[0].querySelectorAll('[data-mdx-attribute-value]');
        assert.equal(values[1].textContent, 'Текст');
        assert.equal(values[4].textContent, '2x');
        for (const [cell, checked] of [[values[0], true], [values[3], false]]) {
            const checkbox = cell.querySelector('input[type="checkbox"]');
            assert.ok(checkbox?.disabled);
            assert.equal(checkbox.checked, checked);
        }
        assert.equal(cards[0].querySelectorAll('[data-mdx-attribute-value]')[2].textContent, '{globalThis.cardTest()}');
        assert.equal(cards[1].querySelector('[role=table]').tagName, 'SPAN');
        assert.equal(cards[1].querySelector('[role=cell]').textContent, '...');
        assert.equal(cards[2].querySelector('table').rows.length, 1);
        assert.equal(session.serialize(editor.getJSON()), source);
    } finally { editor.destroy(); }
});

test('карточки и контейнеры показывают подписи из манифеста и сохраняют технический JSX', async () => {
    const source = '<Card title="Текст" enabled />\n\n<Panel>Содержимое</Panel>\n\n<Empty title="Пусто"></Empty>\n\nТекст <Legacy value="да" /> рядом\n';
    const components = {
        Card: { description: 'Карточка', attributes: [{ name: 'title', description: 'Заголовок' }] },
        Panel: { description: 'Панель', attributes: [] },
        Empty: { description: 'Пустая карточка', attributes: [{ name: 'title', description: 'Заголовок' }] },
        Legacy: [{ name: 'value' }],
    };
    const session = await createVisualSession(source, [], components);
    const element = document.createElement('div');
    const editor = new Editor({ element, extensions: visualExtensions, content: session.content });
    try {
        const cardLabels = element.querySelectorAll('[data-mdx-component-card-label]');
        assert.deepEqual(Array.from(cardLabels, (label) => label.textContent), ['Карточка', 'Legacy']);
        const componentLabels = element.querySelectorAll('[data-mdx-component-label]');
        assert.match(componentLabels[0].textContent, /^Панель\s/);
        assert.equal(componentLabels[0].getAttribute('aria-label'), 'Свернуть Панель');
        assert.equal(componentLabels[1].textContent, 'Пустая карточка');
        assert.deepEqual(Array.from(element.querySelectorAll('[data-mdx-attribute-name]'), (name) => name.textContent),
            ['Заголовок', 'enabled', 'Заголовок', 'value']);
        assert.equal(session.serialize(editor.getJSON()), source);
        assert.deepEqual(session.attributeRows('<Card title="Новый" enabled />'), [
            { name: 'Заголовок', value: 'Новый' },
            { name: 'enabled', value: true },
        ]);

        const doc = editor.getJSON();
        doc.content.push(session.createComponent('Card', false));
        editor.commands.setContent(doc);
        assert.equal(Array.from(element.querySelectorAll('[data-mdx-component-card-label]')).at(-1).textContent, 'Карточка');
        assert.match(session.serialize(editor.getJSON()), /<Card \/>\s*$/);
    } finally { editor.destroy(); }
});

test('карточка показывает подписи enum для пустой строки, числа и строки из JSX', async () => {
    const source = '<Card mode={\'outline\'} density={0} icon="" />\n';
    const components = { Card: [
        { name: 'mode', valueDescriptions: [{ value: 'outline', description: 'С рамкой' }] },
        { name: 'density', valueDescriptions: [{ value: 0, description: 'Без отступа' }] },
        { name: 'icon', valueDescriptions: [{ value: '', description: 'Без иконки' }] },
    ] };
    const session = await createVisualSession(source, [], components);
    const element = document.createElement('div');
    const editor = new Editor({ element, extensions: visualExtensions, content: session.content });
    try {
        assert.deepEqual(
            [...element.querySelectorAll('[data-mdx-attribute-value]')].map(value => value.textContent),
            ['С рамкой', 'Без отступа', 'Без иконки'],
        );
        assert.equal(session.serialize(editor.getJSON()), source);
    } finally { editor.destroy(); }
});
