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

test('карточки показывают название и число атрибутов без вычисления JSX', async () => {
    const source = '<Card enabled title="Текст" count={globalThis.cardTest()} bold={false} p={"2x"} />\n\nТекст <Badge {...props} /> рядом\n\n<Empty value={foo}></Empty>\n';
    const session = await createVisualSession(source);
    const element = document.createElement('div');
    const editor = new Editor({ element, extensions: visualExtensions, content: session.content });
    try {
        const cards = element.querySelectorAll('[data-mdx-component-card]');
        assert.equal(cards.length, 3);
        assert.deepEqual([...cards].map(card => card.textContent.trim()), ['Card · 5', 'Badge · 1', 'Empty · 1']);
        assert.deepEqual([...cards].map(card => card.querySelector('button[data-mdx-component-settings]').textContent), ['5', '1', '1']);
        assert.equal(cards[1].tagName, 'SPAN');
        assert.equal(element.querySelector('table, input'), null);
        assert.equal(session.serialize(editor.getJSON()), source);
    } finally { editor.destroy(); }
});

test('карточки и контейнеры показывают подписи из манифеста', async () => {
    const source = '<Card title="Текст" enabled />\n\n<Panel>Содержимое</Panel>\n\n<Empty title="Пусто"></Empty>\n\nТекст <Legacy /> рядом\n';
    const components = {
        Card: { title: 'Карточка', attributes: [{ name: 'title', description: 'Заголовок' }] },
        Panel: { title: 'Панель', attributes: [] },
        Empty: { title: 'Пустая карточка', attributes: [{ name: 'title', description: 'Заголовок' }] },
    };
    const session = await createVisualSession(source, [], components);
    const element = document.createElement('div');
    const editor = new Editor({ element, extensions: visualExtensions, content: session.content });
    try {
        const cardLabels = element.querySelectorAll('[data-mdx-component-card-label]');
        assert.deepEqual(Array.from(cardLabels, (label) => label.textContent), ['Card (Карточка)', 'Legacy']);
        const componentLabels = element.querySelectorAll('[data-mdx-component-label]');
        assert.match(componentLabels[0].textContent, /^Panel \(Панель\)\s/);
        assert.equal(componentLabels[0].getAttribute('aria-label'), 'Свернуть Panel (Панель)');
        assert.equal(componentLabels[1].textContent, 'Empty (Пустая карточка)');
        assert.equal(element.querySelector('[aria-label="Настройки компонента Legacy"]').textContent, '0');
        assert.equal(session.serialize(editor.getJSON()), source);

        const doc = editor.getJSON();
        doc.content.push(session.createComponent('Card', false));
        editor.commands.setContent(doc);
        assert.equal(Array.from(element.querySelectorAll('[data-mdx-component-card-label]')).at(-1).textContent, 'Card (Карточка)');
        assert.match(session.serialize(editor.getJSON()), /<Card \/>\s*$/);
    } finally { editor.destroy(); }
});
