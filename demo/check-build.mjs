import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';

const output = resolve(process.argv[2] ?? 'build-demo');
const html = await readFile(resolve(output, 'index.html'), 'utf8');
const { window } = new JSDOM(html, { url: 'https://example.test/mdx-editor/' });
const { document } = window;

assert.equal(document.title, 'Демостраница редактора MDX');
assert.ok(document.querySelector('#root'));
assert.equal(document.documentElement.lang, 'ru');
for (const asset of [
    document.querySelector('script[type="module"][src]')?.getAttribute('src'),
    document.querySelector('link[rel="stylesheet"]')?.getAttribute('href'),
]) {
    assert.match(asset, /^\.\/[\w.-]+$/);
    await access(resolve(output, asset));
}
window.close();
