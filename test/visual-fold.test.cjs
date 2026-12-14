const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const ts = require('typescript');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
for (const name of ['window', 'document', 'navigator', 'MutationObserver', 'DOMParser', 'HTMLElement', 'Node', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
    Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
}).outputText, filename);
const { Editor } = require('@tiptap/core');
const { visualExtensions } = require('../src/components/VisualEditor/extensions.ts');

test('nested block and inline JSX containers fold independently without editing document or history', () => {
    const element = document.createElement('div');
    document.body.append(element);
    let updates = 0;
    const editor = new Editor({ element, extensions: visualExtensions, onUpdate: () => updates++, content: {
        type: 'doc', content: [{ type: 'mdxComponent', attrs: { name: 'Panel' }, content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Before ' }, { type: 'mdxInlineComponent', attrs: { name: 'Badge' }, content: [{ type: 'text', text: 'inside' }] }] },
        ] }, { type: 'paragraph', content: [{ type: 'text', text: 'After' }] }],
    } });
    try {
        const before = editor.getJSON();
        const controls = element.querySelectorAll('button[data-mdx-component-label]');
        assert.equal(controls.length, 2);
        const [outer, inner] = controls;
        const componentContent = (button) => button.closest('[data-mdx-component]').querySelector(':scope > [data-mdx-component-content]');
        const innerContent = componentContent(inner);
        const outerContent = componentContent(outer);
        assert.equal(inner.getAttribute('aria-expanded'), 'true');
        assert.ok(inner.title);
        let innerPosition;
        editor.state.doc.descendants((node, pos) => { if (node.type.name === 'mdxInlineComponent') innerPosition = pos; });
        editor.commands.setTextSelection(innerPosition + 2);
        inner.click();
        assert.ok(editor.state.selection.from >= innerPosition + editor.state.doc.nodeAt(innerPosition).nodeSize);
        assert.equal(inner.getAttribute('aria-expanded'), 'false');
        assert.equal(innerContent.hidden, true);
        outer.click();
        assert.equal(outerContent.hidden, true);
        outer.click();
        assert.equal(outerContent.hidden, false);
        assert.equal(innerContent.hidden, true);
        inner.click();
        assert.equal(innerContent.hidden, false);
        assert.deepEqual(editor.getJSON(), before);
        assert.equal(updates, 0);
        assert.equal(editor.can().undo(), false);
        editor.commands.setTextSelection(innerPosition + 2);
        editor.commands.insertContent('X');
        assert.match(editor.getText(), /iXnside/);
        assert.equal(editor.can().undo(), true);
    } finally { editor.destroy(); element.remove(); }
});

test('folding the last block does not create a trailing paragraph or an undo entry', () => {
    const element = document.createElement('div');
    let updates = 0;
    const editor = new Editor({ element, extensions: visualExtensions, onUpdate: () => updates++, content: {
        type: 'doc', content: [{ type: 'mdxComponent', attrs: { name: 'Panel' }, content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Inside' }] },
        ] }],
    } });
    try {
        const before = editor.getJSON();
        // The React content host resets direct node views while it reattaches the editor.
        editor.view.setProps({ nodeViews: {} });
        element.querySelector('button[data-mdx-component-label]').click();
        assert.deepEqual(editor.getJSON(), before);
        assert.equal(updates, 0);
        assert.equal(editor.can().undo(), false);
    } finally { editor.destroy(); }
});
