/* eslint @typescript-eslint/no-use-before-define: ["error", { "functions": false }] */
// MDX projection and serialization use mutually recursive functions.
import type { JSONContent } from '@tiptap/core';

import type { SourceRange, SourceBlock, VisualMdxNode, VisualSource } from './model';
import { mdxCommentBody, supportsInlineCard } from './componentLabels';
import { inlineHeadingFontSizes } from './extensions';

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

const jsxAttribute = (name: string, value: string) =>
    ` ${name}="${value.replace(/[&"<>|\r\n]/g, (character) => `&#${character.charCodeAt(0)};`)}"`;
const isLegacyJsx = (ast: VisualMdxNode) => 'legacyJsx' in ast && ast.legacyJsx === true;
const jsxMarkTags = new Map([
    ['bold', 'strong'],
    ['italic', 'em'],
    ['underline', 'u'],
    ['strike', 'del'],
]);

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

    function textChunks(originalRaw: string, legacyJsx = false) {
        const pattern = legacyJsx
            ? /[ \t]*[\r\n][ \t\r\n]*|&(?:#[xX][\da-fA-F]+|#\d+|[A-Za-z]+\d*);|[\s\S]/gu
            : /&(?:#[xX][\da-fA-F]+|#\d+|[A-Za-z]+\d*);|\\[!-/:-@[-`{-~]|\r\n|[\s\S]/gu;
        const chunks = originalRaw.match(pattern) ?? [];
        const decoded = chunks.map((chunk) => {
            if (legacyJsx && /[\t\r\n]/.test(chunk)) return ' ';

            if (!legacyJsx && chunk[0] === '\\' && chunk.length === 2) return chunk[1];

            if (chunk[0] !== '&' || chunk.length === 1) return chunk;

            return parse(`a${chunk}a`).children?.[0]?.children?.[0]?.value?.slice(1, -1) ?? chunk;
        });

        return { chunks, decoded };
    }

    function patchPlainText(old: string, value: string, originalRaw: string, inCell: boolean, legacyJsx: boolean) {
        const { chunks, decoded } = textChunks(originalRaw, legacyJsx);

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
        const body = legacyJsx
            ? changed.replace(/[&<>{}]/g, (character) => `&#${character.charCodeAt(0)};`)
            : changed && inlineMarkdown([{ type: 'text', value: changed }], inCell);

        return chunks.slice(0, prefixUnits).join('') + body + chunks.slice(suffixUnits).join('');
    }

    function patchInlineLeaf(ast: VisualMdxNode, before: JSONContent[], after: JSONContent[], inCell: boolean) {
        const leaves: VisualMdxNode[] = [];
        function collect(node: VisualMdxNode) {
            if (node.type === 'text' || node.type === 'inlineCode') leaves.push(node);
            else if (
                ['strong', 'emphasis', 'delete', 'link'].includes(node.type) ||
                (node.type === 'mdxJsxTextElement' && (node.name === 'a' || isLegacyJsx(node)))
            ) {
                node.children?.forEach(collect);
            }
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
                } else text = patchPlainText(previous.text, next.text, originalRaw, inCell, isLegacyJsx(leaf));

                if (text === undefined) return undefined;
                replacements.push({ start, end, text });
            }
        }

        return patch(sourceRange(ast), replacements);
    }

    function patchLegacyJsxMarks(ast: VisualMdxNode, nodes: JSONContent[]) {
        if (!isLegacyJsx(ast) || ast.name === 'a' || ast.name === 'br') return undefined;

        if (nodes.some((node) => node.type !== 'text' || marks(node).some((mark) => !jsxMarkTags.has(mark.type)))) {
            return undefined;
        }

        function leafText(node: VisualMdxNode): ReturnType<typeof textChunks>[] {
            if (node.type === 'text') return [textChunks(slice(sourceRange(node)), true)];

            return node.children?.flatMap(leafText) ?? [];
        }

        const leaves = leafText(ast);
        const chunks = leaves.flatMap((leaf) => leaf.chunks);
        const decoded = leaves.flatMap((leaf) => leaf.decoded);

        if (decoded.join('') !== nodes.map((node) => node.text).join('')) return undefined;

        let index = 0;
        const formatted = [];
        for (const node of nodes) {
            const start = index;
            let length = 0;

            while (length < node.text.length) length += decoded[index++].length;

            if (length !== node.text.length) return undefined;

            const literal = chunks.slice(start, index).join('');
            formatted.push(
                marks(node).reduceRight((text, mark) => {
                    const tag = jsxMarkTags.get(mark.type);

                    return `<${tag}>${text}</${tag}>`;
                }, literal),
            );
        }

        return formatted.join('');
    }

    function inlineContent(node: JSONContent, before?: JSONContent) {
        if (mode !== 'preserve') return inlineMarkdown(inlineAst(children(node), isCell(node)), isCell(node));
        const originalGroups = inlineGroups(children(before ?? {}));
        const oldGroups = new Map(originalGroups.map((group) => [group.id, group.nodes]));
        const groups = inlineGroups(children(node));
        const tracked = tracking(node);
        const preserveGaps =
            tracked &&
            isLegacyJsx(tracked.ast) &&
            groups.length === originalGroups.length &&
            groups.every((group, index) => group.id === originalGroups[index].id && spans.has(group.id));
        const seen = new Set<number>();
        const bySpan = new Map<number, typeof groups>();
        groups.forEach((group) => {
            if (!group.id) return;
            const parts = bySpan.get(group.id) ?? [];
            parts.push(group);
            bySpan.set(group.id, parts);
        });
        const unchangedParts = new Map<(typeof groups)[number], string>();
        bySpan.forEach((parts, id) => {
            const span = spans.get(id);

            if (parts.length < 2 || span?.ast.type !== 'text') return;
            const oldMarks = marks(oldGroups.get(id)?.[0] ?? {});

            if (
                parts.some((part) =>
                    part.nodes.some((child) => child.type !== 'text' || !equal(marks(child), oldMarks)),
                )
            ) {
                return;
            }
            const values = parts.map((part) => part.nodes.map((child) => child.text).join(''));

            if (values.join('') !== span.ast.value) return;
            const { chunks, decoded } = textChunks(slice(span));

            if (decoded.join('') !== span.ast.value) return;
            let index = 0;
            const fragments = values.map((value) => {
                const start = index;
                let length = 0;
                while (index < decoded.length && length < value.length) length += decoded[index++].length;

                return length === value.length ? chunks.slice(start, index).join('') : undefined;
            });

            if (fragments.every((part) => part !== undefined)) {
                parts.forEach((part, partIndex) => unchangedParts.set(part, fragments[partIndex]));
            }
        });

        const values = groups.map((group) => {
            if (unchangedParts.has(group)) return unchangedParts.get(group);
            const { id, nodes } = group;
            const previous = oldGroups.get(id);
            const span = !seen.has(id) && previous && spans.get(id);
            seen.add(id);

            if (span && equal(previous, nodes)) return slice(span);

            if (span) {
                const text =
                    patchInlineLeaf(span.ast, previous, nodes, isCell(node)) ?? patchLegacyJsxMarks(span.ast, nodes);

                if (text !== undefined) return text;
            }

            return inlineMarkdown(inlineAst(nodes, isCell(node)), isCell(node));
        });

        if (!preserveGaps) return values.join('');

        return values
            .map((value, index) => {
                if (!index) return value;

                // JSX layout whitespace can have no visible text node.
                const previous = spans.get(groups[index - 1].id);
                const current = spans.get(groups[index].id);

                return source.slice(previous.end, current.start) + value;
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

    function inlineAst(nodes: JSONContent[], inCell: boolean, depth = 0, inJsxLink = false): VisualMdxNode[] {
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
                    const authoredJsxLink = spans.get(sourceMark(node))?.ast.name === 'a';
                    const inlineHeading = run.some((part) =>
                        marks(part).some((item) => item.type === 'mdxInlineHeading'),
                    );
                    const jsxLink =
                        mark.type === 'link' &&
                        (mark.attrs?.target != null || mark.attrs?.rel != null || (authoredJsxLink && inlineHeading));
                    const content = inlineAst(run, inCell, depth + 1, inJsxLink || jsxLink);
                    switch (mark.type) {
                        case 'link': {
                            const { href, title, target, rel } = mark.attrs ?? {};

                            if (jsxLink) {
                                const attributes = [
                                    jsxAttribute('href', href ?? ''),
                                    title == null ? '' : jsxAttribute('title', title),
                                    target == null ? '' : jsxAttribute('target', target),
                                    rel == null ? '' : jsxAttribute('rel', rel),
                                ].join('');
                                ast.push(raw(`<a${attributes}>${inlineMarkdown(content, inCell)}</a>`));
                            } else {
                                ast.push({ type: 'link', url: href, title, children: content });
                            }
                            break;
                        }
                        case 'mdxInlineHeading': {
                            const level = mark.attrs?.level;
                            const size = inlineHeadingFontSizes[level - 1];

                            if (!size) throw new Error('Некорректный уровень заголовка');
                            ast.push(
                                raw(
                                    `<span role="heading" aria-level={${level}} data-mdx-inline-heading="${level}" style={{ fontSize: "${size}", fontWeight: "bold" }}>${inlineMarkdown(
                                        content,
                                        inCell,
                                    )}</span>`,
                                ),
                            );
                            break;
                        }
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
                    case 'text': {
                        if (mode === 'jsx' && inJsxLink) {
                            // GFM can turn entity-escaped URLs into links within the JSX anchor.
                            ast.push(raw(`{${JSON.stringify(node.text).replace(/\|/g, '\\u007c')}}`));
                            break;
                        }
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
                    }
                    case 'hardBreak':
                        ast.push(raw('<br />'));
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
            case 'mdxFragment':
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
                const last = current[index - 1];
                const insertedComment =
                    previousIndex < 0 &&
                    last.type === 'mdxBlock' &&
                    !last.attrs.commentSeparated &&
                    mdxCommentBody(last.attrs.raw) !== undefined;
                const firstInline =
                    insertedComment &&
                    node.type === 'paragraph' &&
                    children(node).find((child) => child.type !== 'text');
                const cardParagraph =
                    firstInline &&
                    firstInline.type === 'mdxInline' &&
                    firstInline.attrs.componentCard &&
                    supportsInlineCard(firstInline.attrs.label, firstInline.attrs.raw);
                const newLabel =
                    insertedComment && (node.type === 'mdxComponent' || node.attrs?.componentCard || cardParagraph);

                if (adjacent) result += source.slice(before[previousIndex].end, tracked.start);
                else result += newLabel ? lineEnd : separator;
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

        if (!before) return undefined;

        if (
            ((before.type === 'mdxInline' && node.type === 'mdxInlineComponent') ||
                (before.type === 'mdxBlock' && node.type === 'mdxComponent')) &&
            before.attrs.canHaveChildren &&
            before.attrs.label === node.attrs.name &&
            node.attrs.closing === `</${before.attrs.label}>`
        ) {
            return rawComponent(node);
        }

        if (node.type !== before.type) return undefined;
        const paired = node.type === 'mdxComponent' || node.type === 'mdxInlineComponent';
        const attrs =
            node.attrs?.commentLabel !== before.attrs?.commentLabel
                ? { ...node.attrs, commentLabel: before.attrs.commentLabel }
                : node.attrs;
        const sameAttrs = paired
            ? equal(
                  { ...attrs, opening: before.attrs.opening, attributeCount: before.attrs.attributeCount },
                  before.attrs,
              )
            : equal(attrs, before.attrs);

        if (!sameAttrs) return undefined;

        if (equal({ ...node, attrs }, before)) return slice(tracked);

        if (paired && equal(node.content, before.content)) {
            return patch(tracked, [
                { start: tracked.start, end: tracked.start + before.attrs.opening.length, text: node.attrs.opening },
            ]);
        }

        if (node.type === 'listItem' && !tracked.ast.children?.length) {
            const [paragraph] = children(node);

            if (children(node).length === 1 && paragraph?.type === 'paragraph') {
                const body = inlineContent(paragraph);

                if (body && !/[\r\n]/.test(body)) {
                    const marker = slice(tracked);

                    return marker + (/[ \t]$/.test(marker) ? '' : ' ') + body;
                }
            }
            const itemBlocks = children(node).filter(meaningfulBlock);

            if (itemBlocks.length === 1 && ['mdxBlock', 'mdxComponent'].includes(itemBlocks[0].type)) {
                const marker = slice(tracked);
                const prefix = marker + (/[ \t]$/.test(marker) ? '' : ' ');
                const indent = ' '.repeat(prefix.length);

                return (
                    prefix +
                    renderBlock(itemBlocks[0])
                        .split(lineEnd)
                        .map((line, index) => (index > 0 && line ? indent + line : line))
                        .join(lineEnd)
                );
            }
        }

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

            const replacements = [{ start, end, text: content }];

            if (node.type === 'mdxInlineComponent' && node.attrs.opening !== before.attrs.opening) {
                replacements.unshift({
                    start: tracked.start,
                    end: tracked.start + before.attrs.opening.length,
                    text: node.attrs.opening,
                });
            }

            return patch(tracked, replacements);
        }

        if (node.type === 'mdxComponent') {
            const { opening, closing } = node.attrs;
            const blocks = children(node);
            const [first] = blocks;
            const keepCompact =
                tracked.ast.type === 'mdxJsxTextElement' &&
                blocks.length === 1 &&
                first.type === 'paragraph' &&
                first.attrs?.sourceId === children(before)[0]?.attrs?.sourceId;
            const content = renderSequence(
                blocks,
                children(before),
                {
                    start: tracked.start + before.attrs.opening.length,
                    end: tracked.end - closing.length,
                },
                !isLegacyJsx(tracked.ast) && !keepCompact,
            );

            return opening + content + closing;
        }
        const next = children(node);
        const old = children(before);

        if ((node.type === 'listItem' || node.type === 'blockquote') && next.length !== old.length) {
            const sourceEdit = renderContainerCommentEdit(tracked, node.type === 'listItem', old, next);

            if (sourceEdit !== undefined) return sourceEdit;
        }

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

    function renderContainerCommentEdit(
        tracked: SourceBlock,
        listItem: boolean,
        old: JSONContent[],
        next: JSONContent[],
    ) {
        const previous = old.filter(meaningfulBlock);
        const current = next.filter(meaningfulBlock);
        const index = previous.findIndex((child, offset) => child.attrs?.sourceId !== current[offset]?.attrs?.sourceId);
        const adding = current.length === previous.length + 1;

        if (index < 0 || (!adding && current.length + 1 !== previous.length)) return undefined;
        const comment = (adding ? current : previous)[index];
        const successors = (adding ? current : previous).filter((_, offset) => offset !== index);
        const remaining = adding ? previous : current;

        if (comment.type !== 'mdxBlock' || mdxCommentBody(comment.attrs.raw) === undefined) return undefined;

        if (successors.some((child, offset) => child.attrs?.sourceId !== remaining[offset]?.attrs?.sourceId)) {
            return undefined;
        }
        const anchor = remaining[index] && tracking(remaining[index]);

        if (!anchor) return undefined;
        const oldComment = tracking(comment);
        const lineStart =
            Math.max(source.lastIndexOf('\n', anchor.start - 1), source.lastIndexOf('\r', anchor.start - 1)) + 1;
        let prefix = source.slice(lineStart, anchor.start);

        if (listItem && tracked.start >= lineStart) {
            const marker = source.slice(tracked.start, anchor.start);

            if (/^(?:[*+-]|\d+[.)])[ \t]+$/.test(marker)) {
                prefix = source.slice(lineStart, tracked.start) + ' '.repeat(marker.length);
            }
        }
        const edit = adding
            ? { start: anchor.start, end: anchor.start, text: comment.attrs.raw + lineEnd + prefix }
            : oldComment && { start: oldComment.start, end: anchor.start, text: '' };

        if (!edit) return undefined;
        const replacements = [edit];

        for (const [offset, child] of remaining.entries()) {
            if (!equal(child, successors[offset])) {
                const originalChild = tracking(child);

                if (!originalChild) return undefined;
                const text = renderBlock(adding ? successors[offset] : child, originalChild);

                replacements.push({ start: originalChild.start, end: originalChild.end, text });
            }
        }

        return patch(
            tracked,
            replacements.sort((first, second) => first.start - second.start),
        );
    }

    function renderBlock(node: JSONContent, tracked: SourceBlock | null = tracking(node)): string {
        const originalText = tracked && renderTracked(node, tracked);

        if (typeof originalText === 'string') return originalText;

        return stringify(blockAst(node)).replace(/\r?\n/g, lineEnd);
    }

    return renderSequence(children(edited), children(original), { start: 0, end: source.length });
}
