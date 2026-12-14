/* eslint @typescript-eslint/no-use-before-define: ["error", { "functions": false }] */
// MDX projection and serialization use mutually recursive functions.
import type { JSONContent } from '@tiptap/core';

import type { SourceRange, SourceBlock, VisualMdxNode, VisualSource } from './model';

const children = (node: JSONContent) => node.content ?? [];
const sourceRange = (node: VisualMdxNode) => ({ start: node.position.start.offset, end: node.position.end.offset });
const equal = (first: unknown, second: unknown) => JSON.stringify(first) === JSON.stringify(second);
const sourceMark = (node: JSONContent) => node.marks?.find((mark) => mark.type === 'mdxSource')?.attrs?.id;
const marks = (node: JSONContent) =>
    node.marks
        ?.filter((mark) => mark.type !== 'mdxSource')
        .sort((left, right) => Number(left.type === 'code') - Number(right.type === 'code')) ?? [];
const raw = (value: string): VisualMdxNode => ({ type: 'html', value });
const inlineBlocks = new Set(['paragraph', 'heading', 'mdxInlineComponent', 'tableHeader', 'tableCell']);

function inlineGroups(nodes: JSONContent[]) {
    const groups: { id: number | undefined; nodes: JSONContent[] }[] = [];
    for (const node of nodes) {
        const id = sourceMark(node);
        const last = groups[groups.length - 1];

        if (last && last.id === id) last.nodes.push(node);
        else groups.push({ id, nodes: [node] });
    }

    return groups;
}

export function serializeVisualDocument(
    context: VisualSource,
    original: JSONContent,
    edited: JSONContent,
    mode: 'preserve' | 'markdown' | 'jsx',
): string {
    const { source, blocks, spans, parse, stringify } = context;
    const lineEnd = /\r\n|\n|\r/.exec(source)?.[0] ?? '\n';
    const slice = (range: SourceRange) => source.slice(range.start, range.end);
    const tracking = (node: JSONContent) => blocks.get(node.attrs?.sourceId);
    const isCell = (node: JSONContent) => node.type === 'tableCell' || node.type === 'tableHeader';
    const inlineMarkdown = (nodes: VisualMdxNode[], inCell: boolean) =>
        stringify({ type: inCell ? 'tableCell' : 'paragraph', children: nodes }).replace(/\r?\n/g, lineEnd);

    function patch(range: SourceRange, replacements: (SourceRange & { text: string })[]) {
        let at = range.start;
        let value = '';
        for (const replacement of replacements) {
            value += source.slice(at, replacement.start) + replacement.text;
            at = replacement.end;
        }

        return value + source.slice(at, range.end);
    }

    function patchPlainText(old: string, value: string, originalRaw: string, inCell: boolean): string | undefined {
        const chunks =
            originalRaw.match(/&(?:#[xX][\da-fA-F]+|#\d+|[A-Za-z]+\d*);|\\[!-/:-@[-`{-~]|\r\n|[\s\S]/gu) ?? [];
        const decoded = chunks.map((chunk) => {
            if (chunk[0] === '\\' && chunk.length === 2) return chunk[1];

            if (chunk[0] !== '&' || chunk.length === 1) return chunk;

            return parse(`a${chunk}a`).children?.[0]?.children?.[0]?.value?.slice(1, -1) ?? chunk;
        });

        if (decoded.join('') !== old) return undefined;
        let prefix = 0;
        let prefixUnits = 0;
        while (prefixUnits < decoded.length && value.startsWith(decoded[prefixUnits], prefix)) {
            prefix += decoded[prefixUnits++].length;
        }
        let suffix = 0;
        let suffixUnits = decoded.length;
        while (suffixUnits > prefixUnits) {
            const chunk = decoded[suffixUnits - 1];
            const offset = value.length - suffix - chunk.length;

            if (offset < prefix || !value.startsWith(chunk, offset)) break;
            suffix += chunk.length;
            suffixUnits -= 1;
        }
        const changed = value.slice(prefix, value.length - suffix);
        const body = changed ? inlineMarkdown([{ type: 'text', value: changed }], inCell) : '';

        return chunks.slice(0, prefixUnits).join('') + body + chunks.slice(suffixUnits).join('');
    }

    function patchInlineLeaf(ast: VisualMdxNode, before: JSONContent[], after: JSONContent[], inCell: boolean) {
        const leaves: VisualMdxNode[] = [];
        function collect(node: VisualMdxNode) {
            if (node.type === 'text' || node.type === 'inlineCode') leaves.push(node);
            else if (['strong', 'emphasis', 'delete', 'link'].includes(node.type)) node.children?.forEach(collect);
        }
        collect(ast);

        if (leaves.length !== before.length || before.length !== after.length) return undefined;
        const replacements = [];
        for (let index = 0; index < before.length; index += 1) {
            const previous = before[index];
            const next = after[index];
            const leaf = leaves[index];

            if (
                previous.type !== 'text' ||
                next.type !== 'text' ||
                previous.text !== leaf.value ||
                !equal(marks(previous), marks(next))
            ) {
                return undefined;
            }

            if (previous.text !== next.text) {
                if (!leaf.position) return undefined;
                const { start, end } = sourceRange(leaf);
                const originalRaw = source.slice(start, end);
                let text: string | undefined;

                if (leaf.type === 'inlineCode') {
                    const delimiter = /^`+/.exec(originalRaw)?.[0];
                    const body = delimiter && originalRaw.slice(delimiter.length, -delimiter.length);

                    if (body?.includes(previous.text)) {
                        const candidate = delimiter + body.replace(previous.text, () => next.text) + delimiter;
                        const test = parse(`a ${candidate} b`).children?.[0]?.children?.[1];

                        if (test?.type === 'inlineCode' && test.value === next.text) text = candidate;
                    }
                } else text = patchPlainText(previous.text, next.text, originalRaw, inCell);

                if (text === undefined) return undefined;
                replacements.push({ start, end, text });
            }
        }

        return patch(sourceRange(ast), replacements);
    }

    function inlineContent(node: JSONContent, before?: JSONContent) {
        if (mode !== 'preserve') return inlineMarkdown(inlineAst(children(node), isCell(node)), isCell(node));
        const oldGroups = new Map(inlineGroups(children(before ?? {})).map((group) => [group.id, group.nodes]));
        const groups = inlineGroups(children(node));
        const seen = new Set<number>();

        return groups
            .map(({ id, nodes }) => {
                const previous = oldGroups.get(id);
                const span = !seen.has(id) && previous && spans.get(id);
                seen.add(id);

                if (span && equal(previous, nodes)) return slice(span);

                if (span) {
                    const text = patchInlineLeaf(span.ast, previous, nodes, isCell(node));

                    if (text !== undefined) return text;
                }

                return inlineMarkdown(inlineAst(nodes, isCell(node)), isCell(node));
            })
            .join('');
    }

    function rawComponent(node: JSONContent): string {
        const { opening, closing } = node.attrs;

        if (node.type === 'mdxInlineComponent') return opening + inlineContent(node) + closing;
        const body = children(node)
            .filter(meaningfulBlock)
            .map((child) => renderBlock(child))
            .join(lineEnd + lineEnd);

        return body ? [opening, body, closing].join(lineEnd + lineEnd) : opening + closing;
    }

    function inlineAst(nodes: JSONContent[], inCell: boolean, depth = 0): VisualMdxNode[] {
        const ast: VisualMdxNode[] = [];
        let index = 0;
        while (index < nodes.length) {
            const node = nodes[index];
            const mark = marks(node)[depth];

            if (mark) {
                let end = index + 1;
                while (end < nodes.length && equal(marks(nodes[end])[depth], mark)) end += 1;
                const run = nodes.slice(index, end);

                if (mark.type === 'code') {
                    ast.push({ type: 'inlineCode', value: run.map((part) => part.text ?? '').join('') });
                } else {
                    const content = inlineAst(run, inCell, depth + 1);
                    switch (mark.type) {
                        case 'link':
                            ast.push({
                                type: 'link',
                                url: mark.attrs?.href,
                                title: mark.attrs?.title,
                                children: content,
                            });
                            break;
                        case 'underline':
                            ast.push(raw(`<u>${inlineMarkdown(content, inCell)}</u>`));
                            break;
                        case 'bold':
                        case 'italic':
                        case 'strike':
                            if (mode === 'jsx') {
                                const tag = { bold: 'strong', italic: 'em', strike: 'del' }[mark.type];
                                ast.push(raw(`<${tag}>${inlineMarkdown(content, inCell)}</${tag}>`));
                            } else {
                                ast.push({
                                    type: { bold: 'strong', italic: 'emphasis', strike: 'delete' }[mark.type],
                                    children: content,
                                });
                            }
                            break;
                        default:
                            throw new Error(`Не удалось записать форматирование MDX (${mark.type})`);
                    }
                }
                index = end;
            } else {
                switch (node.type) {
                    case 'text':
                        ast.push(
                            mode === 'jsx'
                                ? raw(
                                      node.text.replace(
                                          /[ !"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/g,
                                          (character) => `&#${character.charCodeAt(0)};`,
                                      ),
                                  )
                                : { type: 'text', value: node.text },
                        );
                        break;
                    case 'hardBreak':
                        ast.push(inCell || mode === 'jsx' ? raw('<br />') : { type: 'break' });
                        break;
                    case 'image':
                        ast.push(
                            node.attrs?.raw
                                ? raw(node.attrs.raw)
                                : {
                                      type: 'image',
                                      url: node.attrs?.src,
                                      alt: node.attrs?.alt,
                                      title: node.attrs?.title,
                                  },
                        );
                        break;
                    case 'mdxInline':
                    case 'mdxHeadingAnnotation':
                        ast.push(raw(node.attrs.raw));
                        break;
                    case 'mdxInlineComponent':
                        ast.push(raw(renderBlock(node)));
                        break;
                    default:
                        throw new Error(`Не удалось записать элемент MDX (${node.type})`);
                }
                index += 1;
            }
        }

        return ast;
    }

    function meaningfulBlock(node: JSONContent) {
        return node.type !== 'paragraph' || Boolean(node.attrs?.sourceId || node.content?.length);
    }

    function blockAst(node: JSONContent): VisualMdxNode {
        const attrs = node.attrs ?? {};
        switch (node.type) {
            case 'paragraph':
            case 'heading':
                return { type: node.type, depth: attrs.level, children: inlineAst(children(node), false) };
            case 'codeBlock':
                return {
                    type: 'code',
                    lang: attrs.language,
                    meta: attrs.meta,
                    value: children(node)
                        .map((part) => part.text ?? '')
                        .join(''),
                };
            case 'horizontalRule':
                return { type: 'thematicBreak' };
            case 'bulletList':
            case 'orderedList':
                return {
                    type: 'list',
                    ordered: node.type === 'orderedList',
                    start: attrs.start,
                    spread: attrs.spread,
                    children: children(node).map(blockAst),
                };
            case 'listItem':
                return {
                    type: 'listItem',
                    checked: attrs.checked,
                    spread: attrs.spread,
                    children: children(node).filter(meaningfulBlock).map(blockAst),
                };
            case 'blockquote':
            case 'tableRow':
                return { type: node.type, children: children(node).map(blockAst) };
            case 'table':
                return { type: 'table', align: attrs.align, children: children(node).map(blockAst) };
            case 'tableCell':
            case 'tableHeader':
                return { type: 'tableCell', children: inlineAst(children(node), true) };
            case 'mdxComponent':
            case 'mdxInlineComponent':
                return raw(rawComponent(node));
            case 'mdxBlock':
                return raw(attrs.raw);
            default:
                throw new Error(`Не удалось записать блок MDX (${node.type})`);
        }
    }

    function renderSequence(
        nodes: JSONContent[],
        previous: JSONContent[],
        range: SourceRange,
        inComponent = false,
    ): string {
        const before = previous.flatMap((node) => tracking(node) ?? []);
        const current = nodes.filter(meaningfulBlock);
        const separator = lineEnd + lineEnd;
        const used = new Set<number>();
        const start = before[0]?.start ?? range.end;
        const end = before[before.length - 1]?.end ?? range.end;
        let result = source.slice(range.start, start);
        let previousIndex = -1;
        current.forEach((node, index) => {
            const tracked = tracking(node);
            const oldIndex = tracked && !used.has(node.attrs.sourceId) ? before.indexOf(tracked) : -1;

            if (index > 0) {
                const adjacent = previousIndex >= 0 && oldIndex === previousIndex + 1;
                result += adjacent ? source.slice(before[previousIndex].end, tracked.start) : separator;
            } else if (inComponent && oldIndex !== 0 && !/\r?\n$/.test(result)) {
                result += separator;
            }
            result += renderBlock(node, tracked && !used.has(node.attrs.sourceId) ? tracked : null);

            if (tracked) used.add(node.attrs.sourceId);
            previousIndex = oldIndex;
        });
        const suffix = source.slice(end, range.end);

        if (inComponent && current.length && !/^\r?\n/.test(suffix)) result += separator;

        return result + suffix;
    }

    function renderTracked(node: JSONContent, tracked: SourceBlock): string | undefined {
        const before = tracked.original;

        if (!before || node.type !== before.type || !equal(node.attrs, before.attrs)) return undefined;

        if (equal(node, before)) return slice(tracked);

        if (inlineBlocks.has(node.type)) {
            const originalChildren = tracked.ast.children ?? [];

            if (!originalChildren.length) {
                if (!isCell(node)) return undefined;
                const offset = tracked.start + (/^\|? /.exec(slice(tracked))?.[0].length ?? 0);

                return patch(tracked, [{ start: offset, end: offset, text: inlineContent(node, before) }]);
            }
            const start =
                originalChildren[0].position?.start.offset ?? (node.type === 'paragraph' ? tracked.start : undefined);
            const end =
                originalChildren[originalChildren.length - 1].position?.end.offset ??
                (node.type === 'paragraph' ? tracked.end : undefined);

            if (start == null || end == null) return undefined;
            const content = inlineContent(node, before);

            if (/\r|\n/.test(content) && !/\r|\n/.test(source.slice(start, end))) return undefined;

            return patch(tracked, [{ start, end, text: content }]);
        }

        if (node.type === 'mdxComponent') {
            const { opening, closing } = node.attrs;
            const content = renderSequence(
                children(node),
                children(before),
                {
                    start: tracked.start + opening.length,
                    end: tracked.end - closing.length,
                },
                true,
            );

            return opening + content + closing;
        }
        const next = children(node);
        const old = children(before);

        if (!next.length || next.length !== old.length) return undefined;
        const replacements = [];
        for (let index = 0; index < next.length; index += 1) {
            if (!equal(next[index], old[index])) {
                const child = tracking(next[index]);

                if (!child || child !== tracking(old[index])) return undefined;
                const text = renderTracked(next[index], child);

                if (text === undefined) return undefined;
                replacements.push({ start: child.start, end: child.end, text });
            }
        }

        return replacements.length ? patch(tracked, replacements) : undefined;
    }

    function renderBlock(node: JSONContent, tracked: SourceBlock | null = tracking(node)): string {
        const originalText = tracked && renderTracked(node, tracked);

        if (typeof originalText === 'string') return originalText;

        return stringify(blockAst(node)).replace(/\r?\n/g, lineEnd);
    }

    return renderSequence(children(edited), children(original), { start: 0, end: source.length });
}
