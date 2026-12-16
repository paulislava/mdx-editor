const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => module._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.Node16, esModuleInterop: true },
    }).outputText,
    filename,
);

const modelPath = path.join(__dirname, '../src/components/VisualEditor/model.ts');
const extensionsPath = path.join(__dirname, '../src/components/VisualEditor/extensions.ts');
const open = (source) => {
    const createSession = fs.existsSync(modelPath) && require(modelPath).createVisualSession;
    assert.equal(typeof createSession, 'function', 'MDX должен открываться как редактируемый документ');
    return createSession(source);
};

const nodes = (node) => [node, ...(node.content ?? []).flatMap(nodes)];
const edit = (doc, before, after) => {
    const target = nodes(doc).find((node) => node.type === 'text' && node.text.includes(before));
    assert.ok(target, `Текст «${before}» должен быть доступен для редактирования`);
    target.text = target.text.replace(before, after);
};

const source = [
    '',
    '## Начало {#start}',
    '',
    '<Outer title={pick("x > y") } {...props} debug>',
    '  <Inner label=\'точная запись\'>',
    '',
    '    Стена  __важно__ и {globalThis.trigger()} <!-- старый комментарий -->.',
    '',
    '  </Inner>',
    '</Outer>',
    '',
    '{/*  скрытый комментарий  */}',
    '',
    '| Колонка | Ещё |',
    '| :---- | ----: |',
    '| старое  |  готово |',
    '',
    '![Текст](/picture.png "Описание")',
    '',
].join('\r\n');

test('MDX сохраняет исходные байты после открытия в схеме редактора, показывает вложенные блоки и изображения', async () => {
    const session = await open(source);
    const { getSchema } = require('@tiptap/core');
    const { visualExtensions } = require(extensionsPath);
    const document = getSchema(visualExtensions).nodeFromJSON(session.content);
    document.check();
    const json = document.toJSON();
    assert.equal(session.serialize(json), source);
    const kinds = nodes(json);
    assert.ok(kinds.some((node) => node.type === 'mdxComponent' && node.attrs.name === 'Outer'
        && nodes(node).some((child) => child.type === 'mdxComponent' && child.attrs.name === 'Inner')));
    assert.ok(kinds.some((node) => node.type === 'image' && node.attrs.src === '/picture.png'));
    assert.ok(kinds.some((node) => node.type === 'tableCell'));
});

test('имя самостоятельной JSX-карточки сохраняется отдельным связанным комментарием', async () => {
    const { getSchema } = require('@tiptap/core');
    const { EditorState } = require('@tiptap/pm/state');
    const { visualExtensions } = require(extensionsPath);
    const source = "<img src='/illustration.png' />";
    const session = await open(source);
    const doc = getSchema(visualExtensions).nodeFromJSON(session.content);
    let position;
    doc.descendants((node, offset) => { if (node.attrs.label === 'img') position = offset; });
    assert.equal(typeof position, 'number');
    const result = session.setComponentName(EditorState.create({ doc }).tr, position, 'Рисунок');
    assert.equal(result, `{/* Рисунок */}\n${source}`);
    const reopened = await open(result);
    assert.equal(nodes(reopened.content).find((node) => node.attrs?.label === 'img').attrs.commentLabel, 'Рисунок');
});

test('правка текста компонента и ячейки таблицы меняет только соответствующие диапазоны', async () => {
    const session = await open(source);
    const doc = structuredClone(session.content);
    edit(doc, 'Стена', 'Крыша');
    edit(doc, 'старое', 'новое');
    assert.equal(session.serialize(doc), source.replace('Стена', 'Крыша').replace('старое', 'новое'));
});

test('блок вне визуальной схемы сохраняется карточкой, а соседний текст остаётся редактируемым', async () => {
    const input = 'Первый абзац\r\n\r\n>\r\n>\r\n\r\nПоследний абзац\r\n';
    const session = await open(input);
    const doc = structuredClone(session.content);
    assert.ok(nodes(doc).some((node) => node.type === 'mdxBlock' && node.attrs.raw === '>\r\n>'));
    assert.equal(session.serialize(doc), input);
    edit(doc, 'Последний абзац', 'Новый абзац');
    assert.equal(session.serialize(doc), input.replace('Последний абзац', 'Новый абзац'));
});

test('правка текста внутри вложенного h2 сохраняет перенос и вложенные теги', async () => {
    for (const heading of [
        '<h2>70+ миллионов<br />пользователей</h2>',
        '<h2>\n\n70+ миллионов<br />\n\nпользователей\n\n</h2>',
    ]) {
        const input = '<Grid>\n\n<Cell width={5} left={2}>\n\n' + heading + '\n\n</Cell>\n\n</Grid>';
        const session = await open(input);
        const doc = structuredClone(session.content);
        edit(doc, 'миллионов', 'миллиона');
        assert.equal(session.serialize(doc), input.replace('миллионов', 'миллиона'));
    }
});

test('изменение вложенного текста не меняет атрибуты, комментарии и соседние разметки', async () => {
    const input = 'Перед <Card a={foo({ value: ">" })} title=\'x\'>a &amp; старое <Badge/> b</Card> и __текст__.\n';
    const session = await open(input);
    const doc = structuredClone(session.content);
    edit(doc, 'старое', 'новое');
    assert.equal(session.serialize(doc), input.replace('старое', 'новое'));
});

test('обычный MDX-комментарий подписывает только ближайший компонент того же родительского узла', async () => {
    const input = [
        '{/* Первая метка */}',
        '<Badge tone="green" />',
        '',
        'До {/* Вторая',
        ' метка */} <Badge tone="blue" /> и <Badge /> после.',
        '',
        '<Panel>',
        '  {/* Кнопка в панели */}',
        '  <Button>',
        '',
        '  Исходный текст',
        '',
        '  </Button>',
        '  {/* Комментарий внутри панели */}',
        '</Panel>',
        '',
        '<Badge />',
        '',
        '{/* Отдельная заметка */}',
        '',
        'Обычный текст.',
        '',
        '<Badge />',
        '',
        '{/* Два комментария */ /* не название */}',
        '<Badge />',
        '',
        'До {/* mdx-fragment:example */}<Badge /> после.',
        '',
    ].join('\r\n');
    const session = await open(input);
    const all = nodes(session.content);
    assert.deepEqual(
        all.filter((node) => node.attrs?.label === 'Badge' || node.attrs?.name === 'Button')
            .map((node) => node.attrs.commentLabel),
        ['Первая метка', 'Вторая метка', null, 'Кнопка в панели', null, null, null, null],
    );
    assert.equal(all.filter((node) => node.attrs?.label === 'Комментарий MDX').length, 7);
    assert.equal(session.serialize(session.content), input);
    const doc = structuredClone(session.content);
    edit(doc, 'Исходный текст', 'Изменённый текст');
    assert.equal(session.serialize(doc), input.replace('Исходный текст', 'Изменённый текст'));
});

test('setComponentName creates an ordinary block comment beside a nested component', async () => {
    const { getSchema } = require('@tiptap/core');
    const { EditorState } = require('@tiptap/pm/state');
    const { visualExtensions } = require(extensionsPath);
    const input = 'Снаружи __точно__\n\n<Panel>\n\nДо\n\n<Badge />\n\nПосле\n\n</Panel>\n';
    const session = await open(input);
    const doc = getSchema(visualExtensions).nodeFromJSON(session.content);
    const state = EditorState.create({ doc });
    let position;
    doc.descendants((node, offset) => {
        if (node.attrs.label === 'Badge') position = offset;
    });
    assert.throws(() => session.setComponentName(state.tr, position, 'Ошибка */ вне комментария'), /не может содержать/);
    const named = session.setComponentName(state.tr, position, 'В панели');
    assert.equal(named, input.replace('<Badge />', '{/* В панели */}\n<Badge />'));
    const reopened = await open(named);
    assert.equal(nodes(reopened.content).find((node) => node.attrs?.label === 'Badge').attrs.commentLabel, 'В панели');
});

test('component titles in a Markdown list preserve markers and formatting of other items', async () => {
    const { getSchema } = require('@tiptap/core');
    const { EditorState } = require('@tiptap/pm/state');
    const { visualExtensions } = require(extensionsPath);
    const original = '> 7. До __точно__\r\n> 8. <Badge />\r\n> 9. После\r\n';
    const expected = original.replace('<Badge />', '{/* Метка */}\r\n>    <Badge />');
    const rename = async (source, name) => {
        const session = await open(source);
        const doc = getSchema(visualExtensions).nodeFromJSON(session.content);
        let position;
        doc.descendants((node, offset) => {
            if (node.attrs.label === 'Badge') position = offset;
        });
        return session.setComponentName(EditorState.create({ doc }).tr, position, name);
    };
    assert.equal(await rename(original, 'Метка'), expected);
    assert.equal(await rename(expected, ''), original);
});

test('clearing a title does not associate an earlier comment separated by an empty line', async () => {
    const { getSchema } = require('@tiptap/core');
    const { EditorState } = require('@tiptap/pm/state');
    const { visualExtensions } = require(extensionsPath);
    const input = '{/* Комментарий про весь раздел */}\r\n\r\n{/* Имя */}\r\n<Badge />';
    const session = await open(input);
    const doc = getSchema(visualExtensions).nodeFromJSON(session.content);
    let position;
    doc.descendants((node, offset) => {
        if (node.attrs.label === 'Badge') position = offset;
    });
    const cleared = session.setComponentName(EditorState.create({ doc }).tr, position, '');
    assert.equal(cleared, input.replace('{/* Имя */}\r\n', ''));
    const reopened = await open(cleared);
    assert.equal(nodes(reopened.content).find((node) => node.attrs?.label === 'Badge').attrs.commentLabel, null);
});

test('attributes remain editable after adding children to a self-closing component', async () => {
    const source = '- Первый\n- <Card title="old" />\n- Последний __текст__';
    const components = { Card: [{ name: 'children', type: 'ReactNode' }] };
    const session = await require(modelPath).createVisualSession(source, [], components);
    const doc = structuredClone(session.content);
    const card = nodes(doc).find((node) => node.attrs?.label === 'Card');
    const { sourceId } = card.attrs;
    session.addComponentChild(sourceId, doc, (node) => Object.assign(card, node));
    const opening = '<Card title="new">';
    const edited = source.replace('<Card title="old" />', opening + '</Card>');
    card.attrs.opening = opening;
    session.acceptAttributeEdit(sourceId, opening, doc, edited);
    assert.equal(session.serialize(doc), edited);
});

test('Enter and Shift+Enter before inline JSX preserve the component and neighboring source', async () => {
    const { getSchema } = require('@tiptap/core');
    const { EditorState } = require('@tiptap/pm/state');
    const { visualExtensions } = require(extensionsPath);
    const schema = getSchema(visualExtensions);
    const adjacent = 'Перед <Badge flag />';
    const trailing = '\n\nНетронутый __текст__.\n';

    for (const component of ['<a href="/doc" className="test">ссылка</a>', '<Card tone={pick({ size: 2 })} />']) {
        const session = await open(adjacent + component + trailing);
        const doc = schema.nodeFromJSON(session.content);
        const state = EditorState.create({ doc });
        let before;
        doc.descendants((node, position) => {
            if (node.attrs.name === 'a' || node.attrs.label === 'Card') before = position;
        });
        assert.ok(Number.isInteger(before));
        assert.equal(session.serialize(state.tr.split(before).doc.toJSON()), adjacent + '\n\n' + component + trailing);
        assert.equal(
            session.serialize(state.tr.insert(before, schema.nodes.hardBreak.create()).doc.toJSON()),
            adjacent + '<br />' + component + trailing,
        );
    }
});

test('новые форматирования, блоки и спецсимволы сериализуются в валидный MDX', async () => {
    const session = await open('Исходный текст');
    const doc = {
        type: 'doc',
        content: [
            { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Заголовок' }] },
            { type: 'paragraph', content: [
                { type: 'text', text: 'Подчёркивание', marks: [{ type: 'underline' }] },
                { type: 'text', text: ' {текст} ' },
                { type: 'text', text: 'Ссылка', marks: [{ type: 'link', attrs: { href: '/doc' } }] },
            ] },
            { type: 'bulletList', content: [{ type: 'listItem', content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'Пункт' }] },
            ] }] },
            { type: 'codeBlock', attrs: { language: 'js' }, content: [{ type: 'text', text: '<Code />' }] },
        ],
    };
    const result = session.serialize(doc);
    assert.match(result, /## Заголовок/);
    assert.match(result, /<u>Подчёркивание<\/u>/);
    assert.match(result, /\[Ссылка\]\(\/doc\)/);
    const reopened = await open(result);
    assert.ok(nodes(reopened.content).some((node) => node.type === 'text' && node.text === ' {текст} '));
    assert.ok(nodes(reopened.content).some((node) => node.type === 'bulletList'));
    assert.ok(nodes(reopened.content).some((node) => node.type === 'codeBlock' && node.attrs.language === 'js'));
});

test('при ошибке синтаксиса визуальный документ не создаётся', async () => {
    await assert.rejects(async () => open('<Cards><Card></Cards>'), /closing tag|закрыва/i);
});

test('код внутри форматирования остаётся редактируемым и сохраняет исходные разделители', async () => {
    const input = 'До __`старое`__ после.\n';
    const session = await open(input);
    const doc = structuredClone(session.content);
    edit(doc, 'старое', 'новое');
    assert.equal(session.serialize(doc), 'До __`новое`__ после.\n');
});

test('ссылочный Markdown и статический JSX показывают изображения без вычисления выражений', async () => {
    const input = '![Схема][scheme]\n\n[scheme]: /scheme.png "Подпись"\n\n<img src="/jsx.png" alt="JSX" />\n';
    const session = await open(input);
    const images = nodes(session.content).filter((node) => node.type === 'image');
    assert.deepEqual(images.map((node) => node.attrs.src), ['/scheme.png']);
    const card = nodes(session.content).find((node) => node.attrs?.label === 'img');
    assert.deepEqual(card.attrs.imagePreview, { src: '/jsx.png', alt: 'JSX' });
    assert.equal(session.serialize(session.content), input);
});

test('пустая ячейка редактируется без переписывания таблицы', async () => {
    const input = '| A |  B  |\n| --- | --- |\n|   |  b  |\n';
    const session = await open(input);
    const doc = structuredClone(session.content);
    const cell = nodes(doc).find((node) => node.type === 'tableCell' && !node.content);
    assert.ok(cell);
    cell.content = [{ type: 'text', text: 'a|x' }];
    assert.equal(session.serialize(doc), input.replace('|   |  b', '| a\\|x  |  b'));
});

test('жирное форматирование выделения через зачёркивание сохраняется после повторного открытия', async () => {
    const input = '~~Было~~ после\n\nСоседний __текст__';
    const session = await open(input);
    const { getSchema } = require('@tiptap/core');
    const { EditorState } = require('@tiptap/pm/state');
    const { visualExtensions } = require(extensionsPath);
    const schema = getSchema(visualExtensions);
    const state = EditorState.create({ doc: schema.nodeFromJSON(session.content), schema });
    const changed = state.tr.addMark(1, 'Было после'.length + 1, schema.marks.bold.create());
    const serialized = session.serialize(changed.doc.toJSON());
    const reopened = await open(serialized);
    const firstParagraph = reopened.content.content[0].content;
    assert.equal(firstParagraph.map((node) => node.text).join(''), 'Было после');
    assert.ok(firstParagraph.every((node) => node.marks.some((mark) => mark.type === 'bold')));
    assert.ok(firstParagraph[0].marks.some((mark) => mark.type === 'strike'));
    assert.ok(serialized.endsWith('\n\nСоседний __текст__'));
});

test('визуальный документ защищает выражения, JSX и комментарии от потери при смене формата блока', async () => {
    const input = 'До {someValue} после <Badge tone="green" />.\n\n{/* комментарий */}';
    const session = await open(input);
    const doc = { type: 'doc', content: [{ type: 'codeBlock', content: [{ type: 'text', text: 'До после.' }] }] };
    assert.throws(() => session.serialize(doc), /исходном MDX/);
});

test('код не поглощает выражения или компоненты в выделении', async () => {
    const session = await open('До {someValue} после <Badge tone="green" />.');
    const doc = structuredClone(session.content);
    doc.content[0].content.forEach((node) => node.marks.push({ type: 'code' }));
    assert.throws(() => session.serialize(doc), /исходном MDX/);
});

test('параметры ссылки сохраняются в MDX и доступны после повторного открытия', async () => {
    const source = '[Ссылка **жирным**](/old "Исходный заголовок")';
    const session = await open(source);
    const doc = structuredClone(session.content);
    const attributes = {
        href: '/new?a=1&b="quoted"|tail',
        title: 'Текст "в кавычках" & <ссылка>',
        target: '_blank',
        rel: 'nofollow noopener sponsored',
    };
    const links = (document) => nodes(document)
        .flatMap((node) => node.marks ?? [])
        .filter((mark) => mark.type === 'link');

    links(doc).forEach((mark) => Object.assign(mark.attrs, attributes));
    const saved = session.serialize(doc);
    assert.match(saved, /^<a href=.* target="_blank" rel="nofollow noopener sponsored">.*<\/a>$/);
    const reopened = await open(saved);
    const reopenedLinks = links(reopened.content);
    assert.equal(reopenedLinks.length, 2);
    reopenedLinks.forEach(({ attrs: { href, title, target, rel } }) => {
        assert.deepEqual({ href, title, target, rel }, attributes);
    });
    assert.equal(reopened.serialize(reopened.content), saved);

    const edited = structuredClone(reopened.content);
    links(edited).forEach((mark) => Object.assign(mark.attrs, {
        href: '/plain', title: attributes.title, target: null, rel: null,
    }));
    const plain = reopened.serialize(edited);
    assert.match(plain, /^\[Ссылка \*\*жирным\*\*\]\(\/plain /);
    const plainLinks = links((await open(plain)).content);
    assert.equal(plainLinks.length, 2);
    plainLinks.forEach((mark) => {
        assert.equal(mark.attrs.href, '/plain');
        assert.equal(mark.attrs.title, attributes.title);
    });
});

test('простая JSX-ссылка с rel проецируется в ссылку и сохраняет исходное написание', async () => {
    const source = "До <a href='/doc?a=1&amp;b=2' rel='external nofollow'>ссылка</a> после.";
    const session = await open(source);
    const link = nodes(session.content).find((node) => node.text === 'ссылка');
    const mark = link.marks.find(({ type }) => type === 'link');
    assert.equal(mark?.attrs.href, '/doc?a=1&b=2');
    assert.equal(mark.attrs.rel, 'external nofollow');
    assert.equal(session.serialize(session.content), source);
});

test('новая ссылка с target сохраняет URL в качестве подписи и не ломает ячейку', async () => {
    const source = '| Ссылки |\n| --- |\n| URL |';
    const session = await open(source);
    const doc = structuredClone(session.content);
    const label = nodes(doc).find((node) => node.text === 'URL');
    label.text = 'https://example.test';
    label.marks.push({ type: 'link', attrs: { href: '/doc?a=1|2', target: '_blank' } });

    const saved = session.serialize(doc);
    const reopened = await open(saved);
    const cell = nodes(reopened.content).find((node) => node.type === 'tableCell');
    assert.equal(cell.content.length, 1);
    assert.equal(cell.content[0].text, label.text);
    const { href, target } = cell.content[0].marks.find(({ type }) => type === 'link').attrs;
    assert.equal(href, '/doc?a=1|2');
    assert.equal(target, '_blank');
});

test('новая Markdown-ссылка не вкладывается внутрь существующей JSX-ссылки', async () => {
    const session = await open('<a href="/old" className="custom" target="_blank">Ссылка</a>');
    const doc = structuredClone(session.content);
    nodes(doc).find((node) => node.type === 'text').marks.push({ type: 'link', attrs: { href: '/new' } });
    assert.throws(() => session.serialize(doc), /исходном MDX/);
});

test('преобразование в блок кода не может удалить встроенное изображение', async () => {
    const original = 'До ![Схема](/image.png) после.\n';
    const session = await open(original);
    const doc = { type: 'doc', content: [{ type: 'codeBlock', content: [{ type: 'text', text: 'До  после.' }] }] };

    assert.throws(() => session.serialize(doc));
    assert.equal(session.serialize(session.content), original);
});

test('синтетическая GFM-ссылка в компоненте сохраняет точные границы соседнего текста', async () => {
    const input = '<Box>\r\n\r\nСвязано-www.example.test.\r\n\r\n</Box>\r\n';
    const session = await open(input);
    assert.equal(session.serialize(session.content), input);
    const doc = structuredClone(session.content);
    const link = nodes(doc).find((node) => node.marks?.some((mark) => mark.type === 'link'));
    assert.equal(link.text, 'www.example.test');
    assert.equal(link.marks.find((mark) => mark.type === 'link').attrs.href, 'http://www.example.test');
    edit(doc, 'Связано', 'Проверено');
    assert.equal(session.serialize(doc), input.replace('Связано', 'Проверено'));
});

test('вложенное повторное выделение жирным сохраняет разметку вокруг ссылки', async () => {
    const input = '<Box>\n\n**[__Текст__](/page)**.\n\n</Box>\n';
    const session = await open(input);
    assert.equal(session.serialize(session.content), input);
    const doc = structuredClone(session.content);
    const label = nodes(doc).find((node) => node.type === 'text' && node.text === 'Текст');
    assert.equal(label.marks.filter((mark) => mark.type === 'bold').length, 1);
    assert.ok(label.marks.some((mark) => mark.type === 'link'));
    edit(doc, 'Текст', 'Ссылка');
    assert.equal(session.serialize(doc), input.replace('Текст', 'Ссылка'));
});

test('уже опубликованная автоссылка внутри JSX-ссылки сохраняется как исходный фрагмент', async () => {
    const input = '<a href="/old">Сайт www.example.test</a>.\n';
    const session = await open(input);
    assert.equal(session.serialize(session.content), input);
    const doc = structuredClone(session.content);
    edit(doc, 'Сайт', 'Адрес');
    assert.equal(session.serialize(doc), input.replace('Сайт', 'Адрес'));
});

test('soft breaks from Shift+Enter survive an empty list item and empty document', async () => {
    for (const source of ['1. Первый\n2.\n3. Третий\n', '', '<Card mode="quiet">\n\n-\n\n</Card>\n']) {
        const session = await open(source);
        const edited = structuredClone(session.content);
        const paragraph = nodes(edited).find(node => node.type === 'paragraph' && !node.content?.length);
        assert.ok(paragraph);
        paragraph.content = [];
        for (let count = 1; count <= 2; count += 1) {
            paragraph.content.push({ type: 'hardBreak' });
            const expected = '<br />'.repeat(count);
            const result = session.serialize(edited);
            assert.ok(result.includes(expected));
            if (source.startsWith('1.')) assert.equal(result, source.replace('2.', `2. ${expected}`));
            if (source.startsWith('<Card')) assert.equal(result, source.replace('\n-\n', `\n- ${expected}\n`));
            const reopened = await open(result);
            assert.equal(nodes(reopened.content).filter(node => node.type === 'hardBreak').length, count);
        }
    }
});

test('вставка компонента сохраняет окружающий MDX и разрешает изменить атрибут только у вставленного экземпляра', async () => {
    const source = '# Пример\r\n\r\n<Badge tone=\'old\' />\r\n\r\nТекст  __без изменений__\r\n';
    const session = await open(source);
    const original = structuredClone(session.content);
    const doc = structuredClone(original);
    const inserted = session.createComponent('Badge', false);
    doc.content.splice(2, 0, inserted);
    const expected = source.replace('Текст', '<Badge />\r\n\r\nТекст');
    assert.equal(session.serialize(doc), expected);
    const { createAttributeDraft } = require('../src/components/VisualEditor/attributeSource.ts');
    const anchor = session.attributeAnchor(inserted.attrs.sourceId, doc);
    const draft = await createAttributeDraft(expected, '<Badge />', anchor);
    assert.ok(draft);
    const opening = '<Badge tone="new" />';
    inserted.attrs.raw = opening;
    const updated = draft.apply(opening);
    session.acceptAttributeEdit(inserted.attrs.sourceId, opening, doc, updated);
    assert.equal(session.serialize(doc), expected.replace('<Badge />', opening));
    assert.equal(session.serialize(original), source);
    assert.throws(() => session.createComponent('Badge />\n<div', true));

    const duplicate = structuredClone(doc);
    duplicate.content.push(inserted);
    assert.throws(() => session.serialize(duplicate), /Компоненты/);
});

test('вложенный парный компонент поддерживает форматированное содержимое и не стирает выражения родителя', async () => {
    const source = 'До\n\n<Panel {...options}>\n\n  Содержимое\n\n  {value}\n\n</Panel>\n';
    const session = await open(source);
    const doc = structuredClone(session.content);
    const nested = session.createComponent('Card', true);
    nested.content = [{ type: 'paragraph', content: [{ type: 'text', text: 'Важное', marks: [{ type: 'bold' }] }] }];
    nodes(doc).find(node => node.attrs?.name === 'Panel').content.push(nested);
    const saved = session.serialize(doc);
    assert.ok(saved.startsWith('До\n\n<Panel {...options}>\n\n  Содержимое\n\n  {value}'));
    assert.match(saved, /<Card>\n\n\*\*Важное\*\*\n\n<\/Card>/);
    const reopened = await open(saved);
    assert.equal(reopened.serialize(reopened.content), saved);
});

test('вставка компонента внутри текста сохраняет исходную запись сущностей по обе её стороны', async () => {
    const source = 'A &amp; B &#169; C\n';
    const session = await open(source);
    const doc = structuredClone(session.content);
    const paragraph = doc.content[0];
    const original = paragraph.content[0];
    paragraph.content = [
        { ...original, text: 'A ' },
        session.createComponent('Card', false, true),
        { ...original, text: '& B © C' },
    ];
    assert.equal(session.serialize(doc), 'A <Card />&amp; B &#169; C\n');
});

test('целые фрагменты становятся защищённой карточкой и сохраняют соседние правки', async () => {
    const create = require(modelPath).createVisualSession;
    const fragment = { Title: 'Пример', Content: '## Заголовок\n\nТекст **фрагмента**' };
    const input = 'До\r\n\r\n## Заголовок\r\n\r\nТекст **фрагмента**\r\n\r\nПосле\r\n';
    const session = await create(input, [fragment]);
    const cards = nodes(session.content).filter(node => node.type === 'mdxFragment');
    assert.equal(cards.length, 1);
    assert.equal(cards[0].attrs.title, 'Пример');
    assert.equal(session.serialize(session.content), input);
    const doc = structuredClone(session.content);
    edit(doc, 'После', 'Дальше');
    assert.equal(session.serialize(doc), input.replace('После', 'Дальше'));
    doc.content = doc.content.filter(node => node.type !== 'mdxFragment');
    assert.equal(session.serialize(doc), 'До\r\n\r\nДальше\r\n');
});

test('совпадение целых блоков выбирает самый длинный фрагмент и не захватывает код или часть текста', async () => {
    const create = require(modelPath).createVisualSession;
    const fragments = [{ Title: 'Короткий', Content: 'Один' }, { Title: 'Длинный', Content: 'Один\n\nДва' }];
    const input = 'Один\n\nДва\n\nОдин внутри строки\n\n```\nОдин\n```\n';
    const session = await create(input, fragments);
    assert.deepEqual(nodes(session.content).filter(node => node.type === 'mdxFragment').map(node => node.attrs.title), ['Длинный']);
    assert.equal(session.serialize(session.content), input);
});

test('обычный текст можно отредактировать до точного совпадения с фрагментом', async () => {
    const { createVisualSession } = require(modelPath);
    const fragments = [{ Title: 'Шаблон', Content: 'Готово' }];
    const source = 'Готово\n\nПочти готово\n';
    const session = await createVisualSession(source, fragments);
    const doc = structuredClone(session.content);
    edit(doc, 'Почти готово', 'Готово');
    assert.equal(session.serialize(doc), 'Готово\n\nГотово\n');
});

test('фрагмент с блоком кода сворачивается по полному диапазону', async () => {
    const { createVisualSession } = require(modelPath);
    const content = 'Пример\n\n```js\nconst example = 1;\n```';
    const source = `${content}\n\nКонец\n`;
    const session = await createVisualSession(source, [{ Title: 'Код', Content: content }]);
    const card = session.content.content[0];
    assert.equal(card.type, 'mdxFragment');
    assert.equal(card.attrs.raw, content);
    assert.equal(session.serialize(session.content), source);
});

test('ссылка на фрагмент хранит только documentId и открывается под актуальным названием', async () => {
    const { createVisualSession } = require(modelPath);
    const source = 'Вступление\n';
    const fragment = { documentId: 'stable-id-1', Title: 'Первое название', Content: '**Первая версия**' };
    const session = await createVisualSession(source, [fragment]);
    const doc = structuredClone(session.content);
    doc.content.push(session.createFragment(fragment.documentId));
    const stored = 'Вступление\n\n{/* mdx-fragment:stable-id-1 */}\n';
    assert.equal(session.serialize(doc), stored);
    const updated = await createVisualSession(stored, [{ ...fragment, Title: 'Новое название', Content: 'Новый текст' }]);
    assert.equal(updated.content.content[1].attrs.title, 'Новое название');
    assert.equal(updated.serialize(updated.content), stored);
    assert.equal(session.serialize(session.content), source);
});

test('маркер ссылки в ограждённом коде не становится карточкой', async () => {
    const { createVisualSession } = require(modelPath);
    const source = '```mdx\n{/* mdx-fragment:stable-id-1 */}\n```\n';
    const session = await createVisualSession(source, [{ documentId: 'stable-id-1', Title: 'Фрагмент', Content: 'Текст' }]);
    assert.equal(session.content.content[0].type, 'codeBlock');
    assert.equal(session.serialize(session.content), source);
});


test('визуально показывает исходник MDX-выражений, сохраняя их без изменений', async () => {
    const input = 'До {item.title} после.\n\n{items.map(renderItem)}\n';
    const session = await open(input);
    assert.deepEqual(
        nodes(session.content).filter((node) => ['mdxInline', 'mdxBlock'].includes(node.type)).map((node) => node.attrs.label),
        ['{item.title}', '{items.map(renderItem)}'],
    );
    assert.equal(session.serialize(session.content), input);
});

test('комментарии и карточку ссылки можно удалить, а выражения остаются защищены', async () => {
    const { createVisualSession } = require(modelPath);
    const input = 'До {/* inline */} текст <!-- html --> и {value}.\n\n{/* block */}\n\n<!-- html block -->\n\n{/* mdx-fragment:id-1 */}\n\nПосле\n';
    const session = await createVisualSession(input, [{ documentId: 'id-1', Title: 'Фрагмент', Content: 'Текст' }]);
    const doc = structuredClone(session.content);
    const remove = node => { if (node.content) node.content = node.content.filter(child => !(child.type === 'mdxFragment' || (['mdxInline', 'mdxBlock'].includes(child.type) && child.attrs.label.startsWith('Комментарий')))).map(child => { remove(child); return child; }); };
    remove(doc);
    const result = session.serialize(doc);
    assert.ok(!result.includes('inline') && !result.includes('html') && !result.includes('block') && !result.includes('mdx-fragment'));
    assert.ok(result.includes('{value}'));
    assert.equal(session.serialize(session.content), input);
    const expressionRemoved = structuredClone(doc);
    const paragraph = expressionRemoved.content.find(node => node.type === 'paragraph' && nodes(node).some(child => child.attrs?.raw === '{value}'));
    paragraph.content = paragraph.content.filter(child => child.attrs?.raw !== '{value}');
    assert.throws(() => session.serialize(expressionRemoved));
});

test('подмена содержимого или типа сохранённой карточки не разрешена', async () => {
    const session = await open('До\n\n{/* comment */}\n\nПосле\n');
    const doc = structuredClone(session.content);
    const card = nodes(doc).find(node => node.attrs?.label === 'Комментарий MDX');
    card.attrs.raw = '{danger()}';
    assert.throws(() => session.serialize(doc));
});

test('компоненты без детей показывают исходные атрибуты и сохраняют MDX', async () => {
    const input = '<Card enabled title="Текст" count={1 + 2} {...props} />\n\n<Empty value={foo}></Empty>\n';
    const session = await open(input);
    const [self, paired] = session.content.content;
    assert.equal(self.attrs.attributeCount, 4);
    assert.equal(paired.attrs.componentCard, true);
    assert.equal(paired.attrs.attributeCount, 1);
    assert.equal(session.attributeCount('<Card other={bar} />'), 1);
    assert.equal(session.serialize(session.content), input);
});

test('смена числа атрибутов вложенного компонента не меняет байты за границами тега', async () => {
    const opening = '<ResponsiveStyle mobile="color: red;">';
    const updated = '<ResponsiveStyle mobile="color: red;" rules={{ color: "blue" }} items={[320, 768]}>';
    const input = 'До\n\n' + opening + '\n  <BlogTable>\n    Текст\n  </BlogTable>\n</ResponsiveStyle>\n\nПосле\n';
    const session = await open(input);
    const doc = structuredClone(session.content);
    const outer = nodes(doc).find(node => node.attrs?.name === 'ResponsiveStyle');
    outer.attrs.opening = updated;
    outer.attrs.attributeCount = session.attributeCount(updated);
    const expected = input.replace(opening, updated);
    session.acceptAttributeEdit(outer.attrs.sourceId, updated, doc, expected);
    assert.equal(session.serialize(doc), expected);
});

test('caret projection maps matching link attributes, code fence info and escaped text to content offsets', async () => {
    const { projectSourceCursor, projectVisualCursor } = require('../src/components/VisualEditor/cursor.ts');
    for (const [source, text, visualOffset, sourceOffset] of [
        ['<a href="/guide">guide</a>', 'guide', 3, '<a href="/guide">gui'.length],
        ['~~~js\njs\n~~~', 'js', 1, '~~~js\nj'.length],
        ['A &amp; B', 'A & B', 3, 'A &amp;'.length],
        ['A \\* B', 'A * B', 3, 'A \\*'.length],
    ]) {
        const session = await open(source);
        const { doc } = session.projectDiagnosticSource(source);
        let position;
        doc.descendants((node, pos) => {
            if (node.isText && node.text === text) position = pos + visualOffset;
        });
        assert.equal(typeof position, 'number', source);
        assert.deepEqual(projectSourceCursor(session, doc, source, position), { source, position: sourceOffset });
        assert.equal(projectVisualCursor(session, doc, { source, position: sourceOffset }), position, source);
    }
});

test('first naming keeps a newly inserted Button with children at the end of the document', async () => {
    const { getSchema } = require('@tiptap/core');
    const { EditorState } = require('@tiptap/pm/state');
    const { visualExtensions } = require(extensionsPath);
    const { updateComponentCommentLabels } = require('../src/components/VisualEditor/componentLabels.ts');
    const { createAttributeDraft } = require('../src/components/VisualEditor/attributeSource.ts');
    const { createVisualSession } = require(modelPath);
    const schema = getSchema(visualExtensions);
    const components = { Button: [{ name: 'children', type: 'ReactNode' }] };
    const original = 'До\n';
    for (const opening of ['<Button>', '<Button type="button" disabled formAction>']) {
        const session = await createVisualSession(original, [], components);
        const base = schema.nodeFromJSON(session.content);
        const position = base.content.size;
        const button = schema.nodeFromJSON(session.createComponent('Button', true));
        const transaction = EditorState.create({ doc: base }).tr.insert(position, button);
        const doc = transaction.doc;
        const source = session.serialize(doc.toJSON());
        assert.equal(source, 'До\n\n<Button></Button>\n');

        const edit = EditorState.create({ doc }).tr;
        const name = () => session.setComponentName(edit, position, 'dasasdas');
        const { sourceId } = button.attrs;
        let named;
        if (opening !== button.attrs.opening) {
            const anchor = session.attributeAnchor(sourceId, doc.toJSON());
            const draft = await createAttributeDraft(source, button.attrs.opening, anchor);
            assert.ok(draft);
            edit.setNodeMarkup(position, undefined, { ...button.attrs, opening });
            named = session.acceptAttributeEdit(sourceId, opening, edit.doc.toJSON(), draft.apply(opening), name);
        } else named = name();

        updateComponentCommentLabels(edit);
        assert.equal(named, source.replace('<Button>', '{/* dasasdas */}\n' + opening));
        assert.equal(session.serialize(edit.doc.toJSON()), named);
        const reopened = await createVisualSession(named, [], components);
        assert.equal(nodes(reopened.content).find(node => node.attrs?.name === 'Button').attrs.commentLabel, 'dasasdas');
    }
});

test('first naming preserves existing empty and nonempty Button source', async () => {
    const { getSchema } = require('@tiptap/core');
    const { EditorState } = require('@tiptap/pm/state');
    const { visualExtensions } = require(extensionsPath);
    const { createVisualSession } = require(modelPath);
    const schema = getSchema(visualExtensions);
    const components = { Button: [{ name: 'children', type: 'ReactNode' }] };

    for (const [buttonSource, separator] of [
        ['<Button type="button" disabled formAction />', '\r\n'],
        ['<Button type="button" disabled formAction></Button>', '\r\n'],
        ['<Button type="button" disabled formAction>Текст **кнопки**.</Button>', ''],
        ['<Button type="button" disabled formAction>\r\n\r\nТекст **кнопки**.\r\n\r\n</Button>', '\r\n'],
    ]) {
        const source = 'До\r\n\r\n' + buttonSource;
        const session = await createVisualSession(source, [], components);
        const doc = schema.nodeFromJSON(session.content);
        let position;
        doc.descendants((node, offset) => {
            if (node.attrs.name === 'Button' || node.attrs.label === 'Button') position = offset;
        });
        assert.equal(typeof position, 'number');

        const named = session.setComponentName(EditorState.create({ doc }).tr, position, 'Кнопка');
        assert.equal(named, source.replace(buttonSource, '{/* Кнопка */}' + separator + buttonSource));
        const reopened = await createVisualSession(named, [], components);
        const button = nodes(reopened.content).find(node => node.attrs?.name === 'Button' || node.attrs?.label === 'Button');
        assert.equal(button.attrs.commentLabel, 'Кнопка');
    }
});

test('serializing a cut selection preserves mixed formatting and links without surrounding text', async () => {
    const session = await open('**ab** [ссылка](https://example.com) конец\n');
    const { getSchema } = require('@tiptap/core');
    const { visualExtensions } = require(extensionsPath);
    const doc = getSchema(visualExtensions).nodeFromJSON(session.content);
    const selected = doc.cut(2, 10).toJSON();
    const text = session.serializeSelection(selected);
    assert.match(text, /\*\*b\*\*/);
    assert.match(text, /\[ссылка\]\(https:\/\/example\.com\)/);
    assert.doesNotMatch(text, /конец/);
});


test('ordinary comments reject the reserved fragment marker', async () => {
    const session = await open('Текст\n');
    assert.throws(() => session.createComment('mdx-fragment:abc', false), /фрагмент/i);
    assert.doesNotThrow(() => session.createComment('mdx-fragment:abc — заметка', false));
});
