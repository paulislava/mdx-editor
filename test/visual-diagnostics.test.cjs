const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const ts = require('typescript');
const { JSDOM } = require('jsdom');

const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
for (const name of ['window', 'document', 'navigator', 'MutationObserver', 'DOMParser', 'HTMLElement',
    'Node', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
    Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
dom.window.HTMLElement.prototype.scrollIntoView = function () {};

require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.Node16, esModuleInterop: true },
}).outputText, filename);

const { Editor } = require('@tiptap/core');
const { visualExtensions } = require('../src/components/VisualEditor/extensions.ts');
const { createVisualSession } = require('../src/components/VisualEditor/model.ts');
const diagnostics = require('../src/components/VisualEditor/diagnostics.ts');

const warning = (line, column) => ({
    message: 'Компонент "Same" не найден', type: 'warning', ruleId: 'missing-component', line, column,
});

async function open(source, run) {
    const session = await createVisualSession(source);
    const element = document.createElement('div');
    document.body.append(element);
    const extensions = [...visualExtensions, diagnostics.visualDiagnosticsExtension];
    let updates = 0;
    const editor = new Editor({ element, extensions, content: session.content, onUpdate: () => updates++ });
    const diagnose = (errors) => {
        const current = session.serialize(editor.getJSON());
        const targets = diagnostics.resolveVisualDiagnosticTargets(
            current, errors, session.projectDiagnosticSource(current), editor.state.doc,
        );
        diagnostics.setVisualDiagnostics(editor, targets);
        return targets;
    };
    try {
        await run({ editor, element, diagnose, updates: () => updates });
    } finally {
        editor.destroy();
        element.remove();
    }
}

test('позиционная диагностика выделяет нужный повторяющийся компонент и не правит документ', async () => {
    const source = '<Outer>\r\n\r\nТекст <Same /> и <Same />.\r\n\r\n</Outer>\r\n\r\nКонец.';
    await open(source, ({ editor, element, diagnose, updates }) => {
        const before = editor.getJSON();
        const outer = element.querySelector('[data-mdx-component-label]');
        outer.click();
        const targets = diagnose([warning(3, 18)]);
        const [first, second] = element.querySelectorAll('[data-mdx-opaque]');
        assert.equal(second.getAttribute('data-mdx-diagnostic'), 'warning');
        assert.equal(first.hasAttribute('data-mdx-diagnostic'), false);
        diagnostics.revealVisualDiagnostic(editor, targets[0]);
        assert.equal(outer.getAttribute('aria-expanded'), 'true');
        assert.equal(editor.state.selection.from, targets[0].from);
        assert.deepEqual(editor.getJSON(), before);
        assert.equal(updates(), 0);
        assert.equal(editor.can().undo(), false);
    });
});

test('диагностика следует за тем же компонентом при правке и исчезает при его удалении', async () => {
    const source = 'Первый абзац\n\n<Same />\n\n<Same />\n';
    await open(source, ({ editor, element, diagnose }) => {
        editor.commands.insertContentAt(0, { type: 'paragraph', content: [{ type: 'text', text: 'Новый абзац' }] });
        diagnose([warning(7, 1)]);
        const [first, second] = element.querySelectorAll('[data-mdx-opaque]');
        assert.equal(second.getAttribute('data-mdx-diagnostic'), 'warning');
        assert.equal(first.hasAttribute('data-mdx-diagnostic'), false);
        editor.commands.insertContentAt(1, 'длинный ');
        assert.equal(second.getAttribute('data-mdx-diagnostic'), 'warning');
        assert.equal(first.hasAttribute('data-mdx-diagnostic'), false);
        const position = editor.view.posAtDOM(second, 0);
        const node = editor.state.doc.nodeAt(position);
        assert.ok(node);
        editor.view.dispatch(editor.state.tr.delete(position, position + node.nodeSize));
        assert.equal(element.querySelector('[data-mdx-diagnostic]'), null);
        assert.equal(first.isConnected, true);
        assert.equal(editor.can().undo(), true);
    });
});

test('выделение концевого компонента не добавляет абзац и не создаёт запись отмены', async () => {
    await open('<Same />', ({ editor, element, diagnose, updates }) => {
        const before = editor.getJSON();
        const targets = diagnose([warning(1, 1)]);
        assert.ok(element.querySelector('[data-mdx-diagnostic="warning"]'));
        diagnostics.revealVisualDiagnostic(editor, targets[0]);
        assert.deepEqual(editor.getJSON(), before);
        assert.equal(updates(), 0);
        assert.equal(editor.can().undo(), false);
    });
});

test('ошибки без точных координат и позиции между блоками доступны без визуального выделения', async () => {
    await open('<Same />\r\n\r\n<Same />', ({ element, diagnose }) => {
        const errors = [
            { message: 'Ошибка исполнения' },
            { ...warning(1, 1), column: undefined },
            warning(1, 99),
            warning(2, 1),
        ];
        const targets = diagnose(errors);
        assert.deepEqual(targets?.map(({ error }) => error), errors);
        assert.equal(targets.some(({ from }) => from !== undefined), false);
        assert.equal(element.querySelector('[data-mdx-diagnostic]'), null);
    });
});

test('подсвеченная карточка Badge показывает все сообщения и обновляет подсказку при той же серьёзности', async () => {
    await open('<Badge />', ({ element, diagnose }) => {
        const warning = { type: 'warning', line: 1, column: 1, message: 'Укажите цвет' };
        const error = { type: 'error', line: 1, column: 1, reason: 'Обязательный атрибут отсутствует' };
        const badge = () => element.querySelector('[data-mdx-component-card]');
        diagnose([warning, error]);
        assert.equal(badge()?.getAttribute('data-mdx-diagnostic'), 'error');
        assert.equal(badge()?.getAttribute('title'), 'Укажите цвет\nОбязательный атрибут отсутствует');
        diagnose([{ ...warning, message: 'Выберите допустимый цвет' }, error]);
        assert.equal(badge()?.getAttribute('data-mdx-diagnostic'), 'error');
        assert.equal(badge()?.getAttribute('title'), 'Выберите допустимый цвет\nОбязательный атрибут отсутствует');
        diagnose([]);
        assert.equal(badge()?.hasAttribute('title'), false);
    });
});
