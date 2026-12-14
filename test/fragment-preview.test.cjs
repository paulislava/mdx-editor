const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.Node16, target: ts.ScriptTarget.ES2020 } }).outputText, filename);
const { expandFragmentPreview } = require('../src/utils/fragmentPreview.ts');
const marker = (id) => `{/* mdx-fragment:${id} */}`;

test('expands standalone references recursively, retaining fenced and inline text and unresolved cycles', async () => {
    const source = `start\n\n${marker('A')}\n\n\`\`\`mdx\n${marker('A')}\n\`\`\`\n\ninline ${marker('A')} text\n\n${marker('missing')}`;
    const result = await expandFragmentPreview(source, [
        { documentId: 'A', Title: 'A', Content: `first\n\n${marker('B')}` },
        { documentId: 'B', Title: 'B', Content: `second\n\n${marker('A')}` },
    ]);
    assert.equal(result.source, `start\n\nfirst\n\nsecond\n\n${marker('A')}\n\n\`\`\`mdx\n${marker('A')}\n\`\`\`\n\ninline ${marker('A')} text\n\n${marker('missing')}`);
});

test('maps diagnostics in expansion to marker and diagnostics after expansion to original location', async () => {
    const source = `top\n\n${marker('A')}\n\nafter`;
    const result = await expandFragmentPreview(source, [{ documentId: 'A', Title: 'A', Content: 'one\ntwo\nthree' }]);
    const inside = result.remapError({ message: 'inside', line: 4, column: 2 });
    assert.equal(inside.line, 3); assert.equal(inside.column, 1);
    const after = result.remapError({ message: 'after', line: 7, column: 2 });
    assert.equal(after.line, 5); assert.equal(after.column, 2);
});
