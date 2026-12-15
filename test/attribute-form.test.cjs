const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.Node16 } }).outputText, filename);
const { readAttributeFields, setAttributeField } = require('../src/components/VisualEditor/attributeForm.ts');
const definitions = [
    { name: 'kind', type: 'string', possibleValues: ['one', 'two'] },
    { name: 'active', type: 'boolean' },
    { name: 'count', type: 'number' },
    { name: 'unsafe', type: 'string' },
];
test('shows one field per attribute when several legacy manifests repeat a definition', async () => {
    const style = '.mobile-display {display: block !important}';
    const fields = await readAttributeFields(`<ResponsiveStyle S="${style}" />`, [
        { name: 'S', type: 'string' },
        { name: 'XL', type: 'string' },
        { name: 'S', type: 'string' },
        { name: 'XL', type: 'string' },
        { name: 'S', type: 'string' },
    ]);
    assert.deepEqual(fields.map(({ name, value, present }) => ({ name, value, present })), [
        { name: 'S', value: style, present: true },
        { name: 'XL', value: undefined, present: false },
    ]);
});

test('reads typed values and preserves complex expressions for advanced editing', async () => {
    const source = `<Card kind='one' active={false} count={0} unsafe={getValue()} {...props} />`;
    const fields = await readAttributeFields(source, definitions);
    assert.deepEqual(fields.map(({ name, value, complex }) => ({ name, value, complex })), [
        { name: 'kind', value: 'one', complex: false }, { name: 'active', value: false, complex: false },
        { name: 'count', value: 0, complex: false }, { name: 'unsafe', value: undefined, complex: true }, { name: '...#1', value: undefined, complex: true },
    ]);
    const next = await setAttributeField(source, 'active', true);
    assert.equal(next, `<Card kind='one' active={true} count={0} unsafe={getValue()} {...props} />`);
    const changed = await setAttributeField(next, 'kind', 'a"&\nb');
    assert.equal(changed, `<Card kind="a&quot;&amp;&#10;b" active={true} count={0} unsafe={getValue()} {...props} />`);
    assert.equal((await readAttributeFields(changed, definitions))[0].value, 'a"&\nb');
});
test('adding and clearing attributes retain all unrelated bytes', async () => {
    const source = `<Card title='unchanged' {...props} />`;
    assert.equal(await setAttributeField(source, 'count', 4), `<Card title='unchanged' {...props} count={4} />`);
    assert.equal(await setAttributeField(`<Card title='unchanged' active={false} {...props} />`, 'active', undefined), `<Card title='unchanged'  {...props} />`);
});

test('reads unknown attributes and spread as editable exact source ranges', async () => {
    const source = '<Card custom={getValue()} title="x" {...props} />';
    const fields = await readAttributeFields(source, []);
    assert.deepEqual(fields.map(({ name, raw, present }) => ({ name, raw, present })), [
        { name: 'custom', raw: 'custom={getValue()}', present: true },
        { name: 'title', raw: 'title="x"', present: true },
        { name: '...#1', raw: '{...props}', present: true },
    ]);
    const { applyRawAttributeFields } = require('../src/components/VisualEditor/attributeForm.ts');
    assert.equal(applyRawAttributeFields(source, fields, { custom: 'custom={broken(', '...#1': '{...other}' }), '<Card custom={broken( title="x" {...other} />');
});
