import { mdxCommentBody } from '../components/VisualEditor/componentLabels';
import type { VisualMdxNode } from '../components/VisualEditor/model';

import * as prettier from './prettier/standalone';
import mdxPlugin from './prettier/markdown';
import babelPlugin from './prettier/babel';
import estreePlugin from './prettier/estree';
import cssPlugin from './prettier/postcss';
import { readFragmentReference } from './fragmentMarker';

function componentNames(source: string, document: VisualMdxNode) {
    const names: { identity: string; start: number; end: number; breaks: number }[] = [];
    const visit = ({ children = [] }: VisualMdxNode) => {
        children.forEach((comment, index) => {
            const following = children[index + 1];
            const component =
                following?.type === 'paragraph' && following.children?.length === 1 ? following.children[0] : following;

            if (
                comment.type === 'mdxFlowExpression' &&
                (component?.type === 'mdxJsxFlowElement' || component?.type === 'mdxJsxTextElement') &&
                comment.position &&
                component.position
            ) {
                const start = comment.position.end.offset;
                const end = component.position.start.offset;
                const raw = source.slice(comment.position.start.offset, start);
                const label = mdxCommentBody(raw)?.trim().replace(/\s+/gu, ' ');

                if (label && !readFragmentReference(raw)) {
                    names.push({
                        identity: JSON.stringify([label, component.name]),
                        start,
                        end,
                        breaks: (source.slice(start, end).match(/\r\n|\r|\n/g) ?? []).length,
                    });
                }
            }
            visit(comment);
        });
    };
    visit(document);

    return names;
}

async function restoreComponentNames(source: string, formatted: string): Promise<string> {
    if (source === formatted || !source.includes('/*')) return formatted;

    try {
        const { parseVisualMdx } = await import('@paulislava/mdx-editor-frontend/visual-parser');
        const original = componentNames(source, parseVisualMdx(source));

        if (!original.some(({ breaks }) => breaks === 1)) return formatted;
        const next = componentNames(formatted, parseVisualMdx(formatted));

        if (
            original.length !== next.length ||
            original.some(({ identity }, index) => next[index].identity !== identity)
        ) {
            return formatted;
        }

        return next.reduceRight((text, { start, end, breaks }, index) => {
            if (breaks < 2 || original[index].breaks !== 1) return text;
            const gap = text.slice(start, end);
            const newline = gap.match(/(?:\r\n|\r|\n)[^\r\n]*$/)?.[0];

            return newline ? text.slice(0, start) + newline + text.slice(end) : text;
        }, formatted);
    } catch {
        return formatted;
    }
}

export async function formatMdx(source: string): Promise<string> {
    const formatted = await prettier.format(source, {
        parser: 'mdx',
        plugins: [babelPlugin, estreePlugin, mdxPlugin],
    });

    return restoreComponentNames(source, formatted);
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
