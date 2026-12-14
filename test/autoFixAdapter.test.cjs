const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, filename);
const { createAutoFixAdapter } = require('../src/utils/autoFixAdapter.ts');
const { EditorState } = require('@codemirror/state');
const { highlightChanges, setChangesEffect } = require('../src/extensions/highlightChanges.ts');

test('адаптер отклоняет HTTP ошибки и некорректный ответ', async () => {
    const original = global.fetch;
    try {
        global.fetch = async () => ({ ok: false, status: 500, json: async () => ({ error: 'failed' }) });
        await assert.rejects(createAutoFixAdapter('/fix').fix('source'));
        global.fetch = async () => ({ ok: true, json: async () => ({ changes: [] }) });
        await assert.rejects(createAutoFixAdapter('/fix').fix('source'));
        global.fetch = async () => ({
            ok: true,
            json: async () => ({
                fixedSource: 'Source',
                changes: [{ from: 0, to: 1, fixedText: 'S', explanation: 'Исправил регистр' }],
            }),
        });
        await assert.rejects(createAutoFixAdapter('/fix').fix('source'), /Некорректный ответ/);
    } finally { global.fetch = original; }
});

test('подсветка выдерживает замену документа и недопустимые диапазоны', () => {
    let state = EditorState.create({ doc: 'abc', extensions: [highlightChanges] });
    const changes = [{ from: 0, to: 99, originalText: 'abc', fixedText: 'xy', explanation: '' }, { from: 2, to: 2, originalText: '', fixedText: '', explanation: '' }];
    state = state.update({ changes: { from: 0, to: 3, insert: 'xy' }, effects: setChangesEffect.of(changes) }).state;
    let count = 0;
    state.field(highlightChanges).between(0, 2, () => count++);
    assert.ok(count > 0);
});

test('hook не применяет устаревший или некорректный ответ и показывает ошибку', async () => {
    const Module = require('node:module');
    const originalLoad = Module._load;
    const slots = []; let index = 0;
    const hooks = {
        useState(initial) { const i = index++; if (!(i in slots)) slots[i] = initial; return [slots[i], (v) => { slots[i] = v; }]; },
        useRef(initial) { const i = index++; return slots[i] || (slots[i] = { current: initial }); },
        useCallback(fn) { return fn; },
    };
    let useAutoFix;
    try {
        Module._load = function(name, ...rest) { return name === 'react' ? hooks : originalLoad.call(this, name, ...rest); };
        if (process.env.ORIGINAL_HOOK) {
            const filename = require.resolve('../src/hooks/useAutoFix.ts');
            const mod = new Module(filename, module);
            mod.filename = filename; mod.paths = module.paths;
            mod._compile(ts.transpileModule(fs.readFileSync(process.env.ORIGINAL_HOOK, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, filename);
            useAutoFix = mod.exports.useAutoFix;
        } else {
            useAutoFix = require('../src/hooks/useAutoFix.ts').useAutoFix;
        }
    } finally { Module._load = originalLoad; }
    let resolve; let applied = []; let errors = [];
    const adapter = { fix: () => new Promise((r) => { resolve = r; }) };
    const viewRef = { current: null };
    const render = (value) => { index = 0; return useAutoFix(adapter, value, (v) => applied.push(v), viewRef, (e) => errors.push(e.message)); };
    const pending = render('old').fixAll();
    render('edited');
    resolve({ fixedSource: 'fixed', changes: [] });
    assert.equal(await pending, undefined);
    assert.deepEqual(applied, []);
    assert.match(errors[0], /изменился/);
    const invalid = render('edited').fixAll();
    resolve(undefined);
    await invalid;
    assert.deepEqual(applied, []);
    assert.match(render('edited').error, /Некорректный ответ/);
    render('edited').dismissError();
    assert.equal(render('edited').error, null);
});


test('hook применяет вставку и удаление одной транзакцией CodeMirror', async () => {
    const Module = require('node:module'); const originalLoad = Module._load;
    const hooks = { useState: (v) => [v, () => {}], useRef: (v) => ({ current: v }), useCallback: (fn) => fn };
    delete require.cache[require.resolve('../src/hooks/useAutoFix.ts')];
    let useAutoFix;
    try { Module._load = function(name, ...rest) { return name === 'react' ? hooks : originalLoad.call(this, name, ...rest); }; useAutoFix = require('../src/hooks/useAutoFix.ts').useAutoFix; }
    finally { Module._load = originalLoad; }
    const { changesDataField } = require('../src/extensions/changesHoverTooltip.ts');
    for (const [source, fixed] of [['abc', 'aXYZbc'], ['abc', 'ac']]) {
        let state = EditorState.create({ doc: source, extensions: [highlightChanges, changesDataField] });
        const view = { get state() { return state; }, dispatch(spec) { state = state.update(spec).state; } };
        const adapter = { fix: async () => ({ fixedSource: fixed, changes: [{ from: 999, to: 1000, originalText: '', fixedText: '', explanation: 'правка' }] }) };
        assert.equal(await useAutoFix(adapter, source, () => {}, { current: { view } }).fixAll(), true);
        assert.equal(state.doc.toString(), fixed);
        let count = 0; state.field(highlightChanges).between(0, fixed.length, () => count++);
        assert.equal(count, 1);
        assert.equal(state.field(changesDataField)[0].explanation, 'правка');
    }
});

test('hook применяет исправленный MDX, когда в описании вставки нет originalText', async () => {
    const Module = require('node:module');
    const originalLoad = Module._load;
    const hooks = { useState: (v) => [v, () => {}], useRef: (v) => ({ current: v }), useCallback: (fn) => fn };
    delete require.cache[require.resolve('../src/hooks/useAutoFix.ts')];
    let useAutoFix;
    try {
        Module._load = function(name, ...rest) {
            return name === 'react' ? hooks : originalLoad.call(this, name, ...rest);
        };
        useAutoFix = require('../src/hooks/useAutoFix.ts').useAutoFix;
    } finally {
        Module._load = originalLoad;
    }

    const source = '<Admonition type="tip">\n<div>\n<p>\nтекст\n</div>\n</p>\n</Admonition>';
    const fixedSource = '<Admonition type="tip">\n<div>\n<p>\nтекст\n</p>\n</div>\n</Admonition>';
    const replacement = 'Закрыл тег p';
    const insertion = 'Добавил закрывающий тег div';
    const response = {
        fixedSource,
        changes: [
            { from: 29, to: 32, originalText: '</div>', fixedText: '</p>', explanation: replacement },
            { from: 37, to: 37, fixedText: '\n</div>', explanation: insertion },
        ],
    };
    const { changesDataField } = require('../src/extensions/changesHoverTooltip.ts');
    let state = EditorState.create({ doc: source, extensions: [highlightChanges, changesDataField] });
    const view = { get state() { return state; }, dispatch(spec) { state = state.update(spec).state; } };
    const errors = [];
    const adapter = { fix: async () => response };

    for (const trailingLineBreak of ['', '\n']) {
        const input = source + trailingLineBreak;
        state = EditorState.create({ doc: input, extensions: [highlightChanges, changesDataField] });
        const format = async (corrected) => {
            assert.equal(corrected, fixedSource);
            return corrected + '\n';
        };

        await useAutoFix(adapter, input, () => {}, { current: { view } }, (error) => errors.push(error.message), false, format).fixAll();

        assert.deepEqual(errors, []);
        assert.equal(state.doc.toString(), fixedSource + '\n');
        assert.equal(state.field(changesDataField)[0].explanation, [replacement, insertion].join('\n'));
    }
});

test('подсветка подключена к декорациям редактора', () => {
    const { EditorView } = require('@codemirror/view');
    let state = EditorState.create({ doc: 'abc', extensions: [highlightChanges] });
    state = state.update({ effects: setChangesEffect.of([{ from: 0, to: 1, originalText: 'a', fixedText: 'b', explanation: '' }]) }).state;
    const decorations = state.facet(EditorView.decorations).map((entry) => typeof entry === 'function' ? entry({ state }) : entry);
    let count = 0;
    for (const set of decorations) set.between(0, 3, () => count++);
    assert.equal(count, 1);
});

test('hook не запускает автоисправление отключённого редактора', async () => {
    const Module = require('node:module'); const originalLoad = Module._load;
    const hooks = { useState: (v) => [v, () => {}], useRef: (v) => ({ current: v }), useCallback: (fn) => fn };
    delete require.cache[require.resolve('../src/hooks/useAutoFix.ts')];
    let useAutoFix;
    try { Module._load = function(name, ...rest) { return name === 'react' ? hooks : originalLoad.call(this, name, ...rest); }; useAutoFix = require('../src/hooks/useAutoFix.ts').useAutoFix; }
    finally { Module._load = originalLoad; }
    let calls = 0;
    const adapter = { fix: async () => { calls++; return { fixedSource: 'x', changes: [] }; }, fixError: async () => { calls++; return { fixedSource: 'x', changes: [] }; } };
    const hook = useAutoFix(adapter, 'a', () => {}, { current: null }, undefined, true);
    await hook.fixAll(); await hook.fixError({ message: 'error' });
    assert.equal(calls, 0);
});

test('hook использует нормализованный текст редактора и не переписывает неизменённый документ', async () => {
    const Module = require('node:module'); const originalLoad = Module._load;
    const hooks = { useState: (v) => [v, () => {}], useRef: (v) => ({ current: v }), useCallback: (fn) => fn };
    delete require.cache[require.resolve('../src/hooks/useAutoFix.ts')];
    let useAutoFix;
    try { Module._load = function(name, ...rest) { return name === 'react' ? hooks : originalLoad.call(this, name, ...rest); }; useAutoFix = require('../src/hooks/useAutoFix.ts').useAutoFix; }
    finally { Module._load = originalLoad; }
    const state = EditorState.create({ doc: 'a\r\nb', extensions: [highlightChanges] });
    let sent; let dispatches = 0; let errors = [];
    const view = { state, dispatch() { dispatches++; } };
    const adapter = { fix: async (source) => { sent = source; return { fixedSource: source, changes: [] }; } };
    let formattingCalls = 0;
    const format = async (source) => {
        formattingCalls++;
        return source + '\n';
    };
    await useAutoFix(adapter, 'a\r\nb', () => {}, { current: { view } }, (e) => errors.push(e), false, format).fixAll();
    assert.equal(sent, 'a\nb');
    assert.equal(dispatches, 0);
    assert.equal(formattingCalls, 0);
    assert.deepEqual(errors, []);
});

test('hook не применяет ответ к другому экземпляру редактора', async () => {
    const Module = require('node:module'); const originalLoad = Module._load;
    const hooks = { useState: (v) => [v, () => {}], useRef: (v) => ({ current: v }), useCallback: (fn) => fn };
    delete require.cache[require.resolve('../src/hooks/useAutoFix.ts')];
    let useAutoFix;
    try { Module._load = function(name, ...rest) { return name === 'react' ? hooks : originalLoad.call(this, name, ...rest); }; useAutoFix = require('../src/hooks/useAutoFix.ts').useAutoFix; }
    finally { Module._load = originalLoad; }
    const state = EditorState.create({ doc: 'abc' });
    let resolve; let dispatches = 0;
    const ref = { current: { view: { state, dispatch() { dispatches++; } } } };
    const adapter = { fix: () => new Promise((r) => { resolve = r; }) };
    const pending = useAutoFix(adapter, 'abc', () => {}, ref).fixAll();
    ref.current = { view: { state, dispatch() { dispatches++; } } };
    resolve({ fixedSource: 'xyz', changes: [] });
    await pending;
    assert.equal(dispatches, 0);
});

test('hook отдельно подсвечивает два согласованных изменения с учётом смещения', async () => {
    const Module = require('node:module'); const originalLoad = Module._load;
    const hooks = { useState: (v) => [v, () => {}], useRef: (v) => ({ current: v }), useCallback: (fn) => fn };
    delete require.cache[require.resolve('../src/hooks/useAutoFix.ts')];
    let useAutoFix;
    try { Module._load = function(name, ...rest) { return name === 'react' ? hooks : originalLoad.call(this, name, ...rest); }; useAutoFix = require('../src/hooks/useAutoFix.ts').useAutoFix; }
    finally { Module._load = originalLoad; }
    const { changesDataField } = require('../src/extensions/changesHoverTooltip.ts');
    let state = EditorState.create({ doc: 'abc def ghi', extensions: [highlightChanges, changesDataField] });
    const view = { get state() { return state; }, dispatch(spec) { state = state.update(spec).state; } };
    const adapter = { fix: async () => ({ fixedSource: 'ABCDE def X', changes: [
        { from: 0, to: 3, originalText: 'abc', fixedText: 'ABCDE', explanation: 'first' },
        { from: 8, to: 11, originalText: 'ghi', fixedText: 'X', explanation: 'second' },
    ] }) };
    await useAutoFix(adapter, 'abc def ghi', () => {}, { current: { view } }).fixAll();
    assert.equal(state.doc.toString(), 'ABCDE def X');
    assert.deepEqual(state.field(changesDataField).map(({from, to, explanation}) => [from, to, explanation]), [[0, 5, 'first'], [10, 11, 'second']]);
});

test('адаптер отправляет оба варианта запроса на указанный URL', async () => {
    const original = global.fetch; const calls = [];
    try {
        global.fetch = async (url, options) => { calls.push([url, options.method, JSON.parse(options.body)]); return { ok: true, json: async () => ({ fixedSource: 'ok', changes: [] }) }; };
        const adapter = createAutoFixAdapter('/auto-fix');
        const error = { message: 'ошибка' };
        assert.deepEqual(await adapter.fix('source', [error]), { fixedSource: 'ok', changes: [] });
        await adapter.fixError('source', error);
        assert.deepEqual(calls, [
            ['/auto-fix', 'POST', { source: 'source', errors: [error] }],
            ['/auto-fix', 'POST', { source: 'source', singleError: error }],
        ]);
    } finally { global.fetch = original; }
});

test('автоисправление сохраняет CRLF и сопоставляет подсветку с документом CodeMirror', async () => {
    const Module = require('node:module');
    const originalLoad = Module._load;
    const hooks = { useState: (value) => [value, () => {}], useRef: (value) => ({ current: value }), useCallback: (fn) => fn };
    delete require.cache[require.resolve('../src/hooks/useAutoFix.ts')];
    let useAutoFix;
    let canonicalAutoFix;
    try {
        Module._load = function (name, ...rest) {
            return name === 'react' ? hooks : originalLoad.call(this, name, ...rest);
        };
        ({ useAutoFix, canonicalAutoFix } = require('../src/hooks/useAutoFix.ts'));
    } finally {
        Module._load = originalLoad;
    }
    const original = 'Заголовок\r\n\r\n<Badge>\r\n';
    const fixedSource = original.replace('<Badge>', '<Badge />');
    const changesDataField = require('../src/extensions/changesHoverTooltip.ts').changesDataField;
    let state = EditorState.create({ doc: original, extensions: [highlightChanges, changesDataField] });
    const emitted = [];
    const view = {
        get state() { return state; },
        dispatch(spec) {
            const transaction = state.update(spec);
            assert.equal(transaction.annotation(canonicalAutoFix), true);
            state = transaction.state;
        },
    };
    const adapter = {
        async fix(source) {
            assert.equal(source, original);
            const from = source.indexOf('<Badge>');
            return {
                fixedSource,
                changes: [{ from, to: from + 7, originalText: '<Badge>', fixedText: '<Badge />', explanation: 'Закрыть тег' }],
            };
        },
    };
    const editor = useAutoFix(adapter, original, (value) => emitted.push(value), { current: { view } }, undefined, false, undefined, true);

    assert.equal(await editor.fixAll(), true);
    assert.deepEqual(emitted, [fixedSource]);
    const [highlight] = state.field(changesDataField);
    assert.equal(state.doc.sliceString(highlight.from, highlight.to), '<Badge />');
});
