const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename, compilerOptions: { module: ts.ModuleKind.Node16 },
}).outputText, filename);
const target = path.join(__dirname, '../src/components/VisualEditor/attributeSource.ts');
async function draft(source, opening, occurrence) {
    const create = fs.existsSync(target) && require(target).createAttributeDraft;
    assert.equal(typeof create, 'function', 'Должно быть доступно редактирование исходного открывающего тега');
    return create(source, opening, occurrence);
}

test('заменяет только выбранный исходный тег среди вложенных дубликатов и сохраняет CRLF', async () => {
    const source = '# Заголовок\r\n\r\n<Outer>\r\n  <Card x={pick(">")}>один <Card x={pick(">")}>два</Card></Card>\r\n  <Atom a="x" />\r\n</Outer>\r\n\r\nТекст';
    const opening = '<Card x={pick(">")}>';
    const item = await draft(source, opening, 1);
    assert.equal(item.name, 'Card');
    assert.equal(item.opening, opening);
    const candidate = '<Card x={{ nested: [1, 2] }} {...props} title="новый">';
    assert.deepEqual(item.diagnostics(candidate), []);
    const offset = source.lastIndexOf(opening);
    assert.equal(item.apply(candidate), source.slice(0, offset) + candidate + source.slice(offset + opening.length));
    assert.equal(await draft(source, opening, 2), undefined);
    assert.equal((await draft(source, '<Atom a="x" />')).name, 'Atom');
    assert.equal(await draft(source, '<>'), undefined);
});

test('отклоняет некорректный кандидат, смену имени, класса и внедрение тела или тега', async () => {
    const item = await draft('До <Card a="1">тело</Card> после', '<Card a="1">');
    for (const candidate of ['<Card a={}>', '<Other a="1">', '<Card />', '<Card>внедрено', '<Card><Other />', '<Card a="1" a="2">']) {
        assert.ok(item.diagnostics(candidate).length, candidate);
        assert.throws(() => item.apply(candidate), candidate);
    }
    assert.deepEqual(item.diagnostics('<Card a={foo({x: ">"})} {...props} disabled>'), []);
});

test('редактирует многострочные атрибуты JSX внутри Markdown-цитаты', async () => {
    const source = '> <Card\r\n>   value={pick("x > y")}\r\n>   title="Старый"\r\n> >\r\n>\r\n> Вложенный текст\r\n> </Card>\r\n';
    const opening = '<Card\r\n>   value={pick("x > y")}\r\n>   title="Старый"\r\n> >';
    const item = await draft(source, opening);
    assert.ok(item);
    const candidate = opening.replace('Старый', 'Новый').replace('pick("x > y")', 'make({ value: [1, 2] })');
    assert.deepEqual(item.diagnostics(candidate), []);
    assert.equal(item.apply(candidate), source.replace(opening, candidate));
});
