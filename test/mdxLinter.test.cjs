const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText, filename);
const { getMdxDiagnostics, getMdxAutofixErrors } = require('../src/utils/mdxLinter.ts');
const eyo = require('../src/utils/eyo').default;
eyo.dictionary.addWord('ёлка');

test('многострочный JSX style не вызывает ложную ошибку закрывающего тега', async () => {
    const source = [
        '<div',
        '  style={{',
        '    backgroundColor: "rgba(8, 8, 8, 0.06)",',
        '    borderRadius: "16px",',
        '  }}',
        '>',
        '  <Grid columns={12}>',
        '    <Cell width={5}>',
        '      <p',
        '        style={{',
        '          listStyle: "decimal",',
        '          color: "rgba(8, 8, 8, 0.8)",',
        '          fontSize: "16px",',
        '        }}',
        '      >',
        '        Текст',
        '      </p>',
        '    </Cell>',
        '  </Grid>',
        '</div>',
    ].join('\n');
    assert.deepEqual(await getMdxAutofixErrors(source, []), []);
    assert.ok(!(await getMdxDiagnostics(source)).some(({severity}) => severity === 'error'));
    assert.ok((await getMdxAutofixErrors(source.replace('</p>', '</h2>'), [])).length > 0);
});

test('автоисправление объединяет ошибки текущего текста и предпросмотра без подсказок', async () => {
    const source = '<div>текст</span>\nелка';
    const errors = await getMdxAutofixErrors(source, [
        { message: 'Ошибка предпросмотра', line: 2, column: 1 },
        { message: 'Ошибка предпросмотра', line: 2, column: 1 },
        { message: 'Подсказка предпросмотра', type: 'hint' },
    ]);
    assert.ok(errors.some((error) => error.line === 1 && error.column > 0));
    assert.deepEqual(errors.filter((error) => error.message === 'Ошибка предпросмотра'), [
        { message: 'Ошибка предпросмотра', line: 2, column: 1 },
    ]);
    assert.ok(!errors.some((error) => /Возможно|Подсказка/.test(error.message)));
    assert.deepEqual(await getMdxAutofixErrors('елка', []), []);
    assert.equal((await getMdxAutofixErrors('елка', Array.from({ length: 23 }, (_, index) => ({
        message: 'Ошибка ' + index,
    })))).length, 20);
    const manyErrors = await getMdxAutofixErrors('<div title="a" title="b"></div>\n'.repeat(20), [
        { message: 'Ошибка предпросмотра' },
    ]);
    assert.equal(manyErrors.length, 20);
    assert.ok(manyErrors.some((error) => error.message === 'Ошибка предпросмотра'));
});

test('исправление синтаксической ошибки передаёт диагностику; подсказки ё не предлагают исправление', async () => {
    let received;
    const diagnostics = await getMdxDiagnostics('<div>текст</span>\nелка', (error) => { received = error; });
    const syntax = diagnostics.find((item) => item.actions?.some((action) => action.name.includes('Исправить')));
    assert.ok(syntax);
    syntax.actions[0].apply();
    assert.equal(received.message, syntax.message);
    assert.equal(received.line, 1);
    assert.ok(received.column > 0);
    const hint = diagnostics.find((item) => item.message.startsWith('Возможно:'));
    assert.ok(hint);
    assert.ok(!hint.actions?.length);
    assert.ok((await getMdxDiagnostics('<div>текст</span>'))[0].actions === undefined);
});
