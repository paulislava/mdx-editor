const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText, filename);
const { getMdxDiagnostics, getMdxAutofixErrors } = require('../src/utils/mdxLinter.ts');
const eyo = require('../src/utils/eyo').default;
eyo.dictionary.addWord('ёлка');

test('автоисправление объединяет ошибки текущего текста и предпросмотра без подсказок', () => {
    const source = '<div>текст</span>\nелка';
    const errors = getMdxAutofixErrors(source, [
        { message: 'Ошибка предпросмотра', line: 2, column: 1 },
        { message: 'Ошибка предпросмотра', line: 2, column: 1 },
        { message: 'Подсказка предпросмотра', type: 'hint' },
    ]);
    assert.ok(errors.some((error) => error.line === 1 && error.column > 0));
    assert.deepEqual(errors.filter((error) => error.message === 'Ошибка предпросмотра'), [
        { message: 'Ошибка предпросмотра', line: 2, column: 1 },
    ]);
    assert.ok(!errors.some((error) => /Возможно|Подсказка/.test(error.message)));
    assert.deepEqual(getMdxAutofixErrors('елка', []), []);
    assert.equal(getMdxAutofixErrors('елка', Array.from({ length: 23 }, (_, index) => ({
        message: 'Ошибка ' + index,
    }))).length, 20);
    const manyErrors = getMdxAutofixErrors('<div title="a" title="b"></div>\n'.repeat(20), [
        { message: 'Ошибка предпросмотра' },
    ]);
    assert.equal(manyErrors.length, 20);
    assert.ok(manyErrors.some((error) => error.message === 'Ошибка предпросмотра'));
});

test('исправление синтаксической ошибки передаёт диагностику; подсказки ё не предлагают исправление', () => {
    let received;
    const diagnostics = getMdxDiagnostics('<div>текст</span>\nелка', (error) => { received = error; });
    const syntax = diagnostics.find((item) => item.actions?.some((action) => action.name.includes('Исправить')));
    assert.ok(syntax);
    syntax.actions[0].apply();
    assert.equal(received.message, syntax.message);
    assert.equal(received.line, 1);
    assert.ok(received.column > 0);
    const hint = diagnostics.find((item) => item.message.startsWith('Возможно:'));
    assert.ok(hint);
    assert.ok(!hint.actions?.length);
    assert.ok(getMdxDiagnostics('<div>текст</span>')[0].actions === undefined);
});
