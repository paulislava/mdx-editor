import * as prettier from './prettier/standalone';
import mdxPlugin from './prettier/markdown';
import babelPlugin from './prettier/babel';
import estreePlugin from './prettier/estree';
import cssPlugin from './prettier/postcss';

export function formatMdx(source: string): Promise<string> {
    return prettier.format(source, {
        parser: 'mdx',
        plugins: [babelPlugin, estreePlugin, mdxPlugin],
    });
}

export function formatJsx(source: string): Promise<string> {
    return prettier.format(source, {
        parser: 'babel',
        plugins: [babelPlugin, estreePlugin],
    });
}

export function formatCss(source: string): Promise<string> {
    return prettier.format(source, { parser: 'css', singleQuote: true, plugins: [cssPlugin] });
}
