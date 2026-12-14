const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const React = require('react');
const { createRoot } = require('react-dom/client');
const { JSDOM } = require('jsdom');
const { EditorState } = require('@codemirror/state');
const { EditorView } = require('@uiw/react-codemirror');
const { forceLinting, forEachDiagnostic } = require('@codemirror/lint');

require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, filename);

const { useMdxRenderLinter } = require('../src/hooks/useMdxRenderLinter.ts');

test('preview diagnostics belong to the current article and keep distinct positions', async () => {
    const dom = new JSDOM('<div id="root"></div><iframe></iframe>', { pretendToBeVisual: true });
    global.window = dom.window;
    global.document = dom.window.document;
    global.MutationObserver = window.MutationObserver;
    global.IS_REACT_ACT_ENVIRONMENT = true;
    const root = createRoot(document.getElementById('root'));
    const source = '<Missing />\n\n<Missing />';
    const warning = (line) => ({ message: 'Компонент "Missing" не найден', type: 'warning', ruleId: 'missing-component', line, column: 1 });
    const first = warning(1);
    const second = warning(3);
    const previewRef = { current: document.querySelector('iframe') };
    let errors;
    let extension;
    function Editor({ value }) {
        ({ renderErrors: errors, renderLinter: extension } = useMdxRenderLinter(value, previewRef));
        return null;
    }
    const send = (data, sender = previewRef.current.contentWindow) => {
        const event = new window.MessageEvent('message', { data });
        Object.defineProperty(event, 'source', { value: sender });
        window.dispatchEvent(event);
    };
    try {
        await React.act(async () => root.render(React.createElement(Editor, { value: source })));
        await React.act(async () => {
            send({ mdxError: JSON.stringify(first) });
            send({ mdxError: JSON.stringify(first) });
            send({ mdxError: JSON.stringify(second) });
            send({ mdxError: JSON.stringify({ ...first, message: 'Компонент "H1" не найден' }) });
        });
        assert.deepEqual(errors, [first, second]);
        const view = new EditorView({ state: EditorState.create({ doc: source, extensions: [extension] }) });
        try {
            forceLinting(view);
            await new Promise((resolve) => setTimeout(resolve, 15));
            const ranges = [];
            forEachDiagnostic(view.state, (_diagnostic, from, to) => ranges.push([from, to]));
            assert.deepEqual(ranges, [[0, 11], [13, 24]]);
        } finally {
            view.destroy();
        }

        await React.act(async () => {
            send({ mdxSource: source, mdxDiagnostics: [warning(8)] }, window);
            send({ mdxSource: 'другой текст', mdxDiagnostics: [warning(9)] });
        });
        assert.deepEqual(errors, [first, second]);

        await React.act(async () => send({ mdxSource: source, mdxDiagnostics: [second, second] }));
        assert.deepEqual(errors, [second]);

        await React.act(async () => send({ mdxSource: source, mdxDiagnostics: [] }));
        assert.deepEqual(errors, []);
        await React.act(async () => send({ mdxError: null }));
        assert.deepEqual(errors, []);
    } finally {
        await React.act(async () => root.unmount());
        dom.window.close();
        delete global.window;
        delete global.document;
        delete global.MutationObserver;
        delete global.IS_REACT_ACT_ENVIRONMENT;
    }
});

test('changing Storybook clears diagnostics from the former renderer', async () => {
    const dom = new JSDOM('<div id="root"></div><iframe></iframe>', { url: 'https://strapi.example' });
    global.window = dom.window;
    global.document = dom.window.document;
    global.IS_REACT_ACT_ENVIRONMENT = true;
    const root = createRoot(document.getElementById('root'));
    const previewRef = { current: document.querySelector('iframe') };
    const source = '<Article />';
    const oldOrigin = 'https://old-story.example';
    const newOrigin = 'https://new-story.example';
    let diagnostics;

    function Editor({ previewUrl }) {
        ({ renderErrors: diagnostics } = useMdxRenderLinter(source, previewRef, undefined, previewUrl));
        return null;
    }

    const render = origin => React.act(async () => root.render(React.createElement(Editor, { previewUrl: origin + '/iframe.html' })));
    const send = origin => React.act(async () => window.dispatchEvent(new window.MessageEvent('message', {
        data: { mdxSource: source, mdxDiagnostics: [{ message: 'Ошибка компонента' }] },
        source: previewRef.current.contentWindow,
        origin,
    })));
    try {
        await render(oldOrigin);
        await send(oldOrigin);
        assert.equal(diagnostics.length, 1);
        await render(newOrigin);
        assert.deepEqual(diagnostics, []);
        await send(oldOrigin);
        assert.deepEqual(diagnostics, []);
        await send(newOrigin);
        assert.equal(diagnostics.length, 1);
    } finally {
        await React.act(async () => root.unmount());
        dom.window.close();
        delete global.window;
        delete global.document;
        delete global.IS_REACT_ACT_ENVIRONMENT;
    }
});

test('preview diagnostics match expanded source and map back to the editor', async () => {
    const dom = new JSDOM('<div id="root"></div><iframe></iframe>');
    global.window = dom.window; global.document = dom.window.document; global.IS_REACT_ACT_ENVIRONMENT = true;
    const root = createRoot(document.getElementById('root'));
    const previewRef = { current: document.querySelector('iframe') };
    const source = 'marker';
    let errors;
    const preview = { source: 'expanded', remapError: (error) => ({ ...error, line: 1, column: 1 }) };
    function Editor() { ({ renderErrors: errors } = useMdxRenderLinter(source, previewRef, undefined, undefined, preview)); return null; }
    const send = (data) => { const event = new window.MessageEvent('message', { data }); Object.defineProperty(event, 'source', { value: previewRef.current.contentWindow }); window.dispatchEvent(event); };
    try {
        await React.act(async () => root.render(React.createElement(Editor)));
        await React.act(async () => send({ mdxSource: 'expanded', mdxDiagnostics: [{ message: 'bad', line: 3, column: 2 }] }));
        assert.deepEqual(errors, [{ message: 'bad', line: 1, column: 1 }]);
        await React.act(async () => send({ mdxSource: source, mdxDiagnostics: [{ message: 'stale' }] }));
        assert.deepEqual(errors, [{ message: 'bad', line: 1, column: 1 }]);
    } finally { await React.act(async () => root.unmount()); dom.window.close(); delete global.window; delete global.document; delete global.IS_REACT_ACT_ENVIRONMENT; }
});
