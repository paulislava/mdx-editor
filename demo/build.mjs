import { copyFile, mkdir } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const demo = dirname(fileURLToPath(import.meta.url));
const output = resolve(demo, '../build-demo');
await mkdir(output, { recursive: true });

await build({
    entryPoints: { editor: resolve(demo, 'index.tsx') },
    outdir: output,
    bundle: true,
    format: 'esm',
    minify: true,
    plugins: [{
        name: 'demo-dictionary',
        setup(build) {
            build.onResolve({ filter: /^\.\/dictionary$/ }, ({ resolveDir }) => {
                if (basename(resolveDir) === 'lib' && basename(dirname(resolveDir)) === 'eyo') {
                    return { path: resolve(demo, 'dictionary.ts') };
                }
                return undefined;
            });
        },
    }],
});
await copyFile(resolve(demo, 'index.html'), resolve(output, 'index.html'));
