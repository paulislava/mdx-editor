const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { JSDOM } = require('jsdom');

const compilerOptions = {
    module: ts.ModuleKind.Node16,
    target: ts.ScriptTarget.ES2020,
    jsx: ts.JsxEmit.React,
    esModuleInterop: true,
};
function compileSource(module, filename) {
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions, fileName: filename });
    return module._compile(outputText, filename);
}
require.extensions['.ts'] = compileSource;
require.extensions['.tsx'] = compileSource;
require.extensions['.css'] = () => {};
const loadJs = require.extensions['.js'];
require.extensions['.js'] = (module, filename) => {
    if (filename.includes('/src/utils/prettier/')) {
        const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS },
        });
        return module._compile(outputText, filename);
    }
    return loadJs(module, filename);
};

const { App } = require('./EditorDemo.tsx');

test('the public page opens with editor controls and an effective service', async (t) => {
    const { window } = new JSDOM('<!doctype html><div id="root"></div>', {
        url: 'https://example.test/mdx-editor/',
        pretendToBeVisual: true,
    });
    const globals = ['window', 'document', 'navigator', 'MutationObserver', 'DOMParser', 'HTMLElement',
        'Element', 'Node', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'localStorage'];
    for (const name of globals) {
        Object.defineProperty(globalThis, name, { configurable: true, value: name === 'window' ? window : window[name] });
    }
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    window.Range.prototype.getClientRects = () => [];
    window.Range.prototype.getBoundingClientRect = () => new window.DOMRect();

    const { createRoot } = require('react-dom/client');
    const act = React.act ?? require('react-dom/test-utils').act;
    const content = window.document.getElementById('root');
    const root = createRoot(content);
    t.after(async () => {
        await act(async () => root.unmount());
        window.close();
    });
    await act(async () => root.render(React.createElement(App)));

    const serviceSelect = content.querySelector('[role="combobox"][aria-label="Сервис предпросмотра"]');
    assert.ok(serviceSelect, 'service combobox is available');
    assert.match(content.textContent, /Черновик статьи/);
    assert.ok(content.querySelector('iframe[src="./index.html?preview=guide"]'));
    for (const name of ['Предпросмотр', 'Фрагменты', 'Исправить']) {
        assert.ok(content.querySelector(`button[aria-label="${name}"]`));
    }
    assert.match(content.textContent, /Настроить предпросмотр PR/);
});

test('the local preview expands a linked fragment and fixes the demo attribute', async () => {
    const { demoAutoFix, demoCatalogues, demoFragments, demoSource, inspectDemo } =
        require('./demo.ts');
    const { renderDemoNode } = require('./DemoPreview.tsx');
    const { expandFragmentPreview } = require('../src/utils/fragmentPreview.ts');
    for (const catalogue of demoCatalogues) {
        const source = demoSource(catalogue);
        const preview = await expandFragmentPreview(source, demoFragments);
        const report = await inspectDemo(preview.source, catalogue);
        assert.equal(report.diagnostics.length, 1);
        assert.match(report.diagnostics[0].message, /neutral или accent/);
        const { window } = new JSDOM(renderToStaticMarkup(renderDemoNode(report.tree, catalogue)));
        assert.equal(window.document.querySelector('li').textContent, 'Проверьте заголовок.');
        window.close();

        const applied = await demoAutoFix(catalogue).fix(source);
        assert.deepEqual(applied.changes.map(({ originalText, fixedText }) => [originalText, fixedText]), [
            ['tone="info"', 'tone="accent"'],
        ]);
        assert.match(applied.fixedSource, /mdx-fragment:demo-checklist/);
        assert.deepEqual((await inspectDemo(applied.fixedSource, catalogue)).diagnostics, []);
    }
});

test('the selected PR exposes a synthetic component and previews MDX without evaluating expressions', async () => {
    const { demoCatalogues, demoComponents, demoPrNumber, inspectDemo } =
        require('./demo.ts');
    const { renderDemoNode } = require('./DemoPreview.tsx');
    const main = demoCatalogues[0];
    const pr = { ...main, pr: demoPrNumber('42') };
    const component = 'NoticePreview';
    const source = [
        `<${component} tone="accent">Локальный PR</${component}>`,
        '<script>ignored</script>',
        '{(() => { throw Error("must not run") })()}',
    ].join('\n\n');

    assert.equal(demoPrNumber('1e3'), undefined);
    assert.equal(demoPrNumber('0'), undefined);
    assert.equal(demoPrNumber('42'), '42');
    assert.equal(demoComponents(main)[component], undefined);
    assert.match(demoComponents(pr)[component].description, /PR #42/);
    assert.match((await inspectDemo(source, main)).diagnostics[0].message, /NoticePreview/);

    const report = await inspectDemo(source, pr);
    assert.equal(report.diagnostics.length, 1);
    assert.match(report.diagnostics[0].message, /script/);
    const html = renderToStaticMarkup(renderDemoNode(report.tree, pr));
    assert.match(html, /Локальный PR/);
    assert.doesNotMatch(html, /<script|ignored|must not run/);
});
