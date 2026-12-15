const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => module._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.Node16, esModuleInterop: true },
    }).outputText,
    filename,
);

const { createVisualSession } = require('../src/components/VisualEditor/model.ts');
const { visualExtensions } = require('../src/components/VisualEditor/extensions.ts');
const { getSchema } = require('@tiptap/core');
const { toggleMark } = require('@tiptap/pm/commands');
const { EditorState, TextSelection } = require('@tiptap/pm/state');
const descendants = (node) => [node, ...(node.content ?? []).flatMap(descendants)];

test('вложенный многострочный JSX-заголовок и ссылка редактируются с сохранением исходной разметки', async () => {
    for (const eol of ['\n', '\r\n']) {
        const source = [
            '<Grid>',
            '    <Cell>',
            "        <h4 color='rgba(0, 0, 0, 0.56)'>Для старта подключите",
            "          <a href='/pricing?code=TEST&lang=ru'",
            "             target='_blank' style={{color: 'green'}}> ",
            '            Профессиональный тариф</a>',
            '        </h4>',
            '        <img src="/illustration.png" />',
            '    </Cell>',
            '</Grid>',
        ].join(eol);

        const session = await createVisualSession(source);
        const edited = structuredClone(session.content);
        const heading = descendants(edited).find((node) => node.attrs?.name === 'h4');
        assert.ok(heading, 'Заголовок должен быть доступен в визуальном режиме');
        const link = descendants(heading).find((node) => node.attrs?.name === 'a');
        assert.ok(link, 'Оформленная JSX-ссылка должна сохранить свои атрибуты');
        assert.equal(session.serialize(session.content), source);

        const intro = descendants(heading).find((node) => node.type === 'text' && node.text.includes('Для старта'));
        const label = descendants(link).find((node) => node.type === 'text' && node.text.includes('Профессиональный'));
        intro.text = intro.text.replace('Для старта', 'Для начала');
        label.text = label.text.replace('Профессиональный', 'Корпоративный');
        assert.equal(
            session.serialize(edited),
            source.replace('Для старта', 'Для начала').replace('Профессиональный', 'Корпоративный'),
        );
    }
});

test('форматирование части текста восстановленного JSX-заголовка сохраняет соседний MDX', async () => {
    const schema = getSchema(visualExtensions);
    const source = [
        '<Grid>',
        '    <Cell>',
        "        <h4 color='rgba(0, 0, 0, 0.56)'>Для старта подключите &amp; настройте",
        "          <a href='/pricing?code=TEST&lang=ru'",
        "             target='_blank' style={{color: 'green'}}> ",
        '            Профессиональный тариф</a>',
        '        </h4>',
        '        <img src="/illustration.png" />',
        '    </Cell>',
        '</Grid>',
    ].join('\r\n');

    for (const [mark, tag, selected] of [
        ['bold', 'strong', 'старта'],
        ['italic', 'em', 'Профессиональный'],
        ['underline', 'u', 'старта'],
        ['strike', 'del', 'старта'],
    ]) {
        const session = await createVisualSession(source);
        const doc = schema.nodeFromJSON(session.content);
        let from;
        doc.descendants((node, position) => {
            if (node.isText && node.text.includes(selected)) from = position + node.text.indexOf(selected);
        });
        assert.equal(typeof from, 'number');
        const state = EditorState.create({ doc, selection: TextSelection.create(doc, from, from + selected.length) });
        let edited;
        assert.equal(toggleMark(schema.marks[mark])(state, (transaction) => { edited = transaction.doc; }), true);
        const result = session.serialize(edited.toJSON());
        assert.equal(result, source.replace(selected, `<${tag}>${selected}</${tag}>`));

        const reopened = await createVisualSession(result);
        const cleared = structuredClone(reopened.content);
        const formatted = descendants(cleared).find((node) => node.type === 'text' && node.text === selected);
        assert.ok(formatted.marks.some((item) => item.type === mark));
        assert.equal(reopened.serialize(reopened.content), result);
        formatted.marks = formatted.marks.filter((item) => item.type !== mark);
        assert.equal(reopened.serialize(cleared), source);
    }
});
