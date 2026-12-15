const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const loadJavaScript = require.extensions['.js'];
const bundled = path.resolve(__dirname, '../src/utils/prettier') + path.sep;

const compile = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { target: ts.ScriptTarget.ES2019, module: ts.ModuleKind.Node16, esModuleInterop: true },
}).outputText, filename);

require.extensions['.ts'] = compile;
require.extensions['.js'] = (module, filename) =>
    filename.startsWith(bundled) ? compile(module, filename) : loadJavaScript(module, filename);

const { formatMdx } = require('../src/utils/formatMdx.ts');

test('MDX formatting preserves adjacent component names and leaves standalone comments separate', async () => {
    const source = [
        '{/* Заголовок карточки */}', '<Badge />', '',
        '{/* Заголовок карточки */}', '', '<Badge />', '',
        '<Container>', '  {/* Вложенная карточка */}', '  <Badge />', '</Container>', '',
        'До {/* Название ссылки */}<a href="/doc">ссылка</a> после.', '',
        '~~~mdx', '{/* В примере */}', '', '<Badge />', '~~~', '',
    ].join('\n');

    const formatted = await formatMdx(source);
    assert.match(formatted, /^\{\/\* Заголовок карточки \*\/\}\n<Badge \/>/);
    assert.match(formatted, /<Badge \/>\n\n\{\/\* Заголовок карточки \*\/\}\n\n<Badge \/>/);
    assert.match(formatted, /  \{\/\* Вложенная карточка \*\/\}\n  <Badge \/>/);
    assert.match(formatted, /\{\/\* Название ссылки \*\/\}<a href="\/doc">ссылка<\/a>/);
    assert.match(formatted, /\{\/\* В примере \*\/\}\n\n<Badge \/>/);
    assert.equal(await formatMdx(formatted), formatted);
});

test('formatting a named paired component onto one line retains its adjacent comment', async () => {
    const source = '{/* Карточка */}\n<Badge>\n  текст\n</Badge>\n\n{/* Заголовок */}\n<h4>Текст <a href="/doc">ссылка</a></h4>\n';
    const formatted = await formatMdx(source);

    assert.match(formatted, /^\{\/\* Карточка \*\/\}\n<Badge>текст<\/Badge>/);
    assert.match(formatted, /\{\/\* Заголовок \*\/\}\n<h4>/);
    const { createVisualSession } = require('../src/components/VisualEditor/model.ts');
    const session = await createVisualSession(formatted);
    const labels = (node) => [
        ...(node.attrs?.commentLabel ? [node.attrs.commentLabel] : []),
        ...(node.content ?? []).flatMap(labels),
    ];
    assert.deepEqual(labels(session.content), ['Карточка', 'Заголовок']);
    assert.equal(await formatMdx(formatted), formatted);
});
