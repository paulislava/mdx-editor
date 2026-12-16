/* eslint @typescript-eslint/no-use-before-define: ["error", { "functions": false }] */
// MDX projection and serialization use mutually recursive functions.
import { getSchema, type JSONContent } from '@tiptap/core';
import { Fragment as ProseMirrorFragment, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Transform } from '@tiptap/pm/transform';
import type { Transaction } from '@tiptap/pm/state';

import { componentAttributes, componentTitle, GRAPHQL_TYPENAME } from '../../utils/componentManifest';
import { CHILDREN_PROP } from '../../constants';
import {
    createFragmentReference,
    readFragmentReference,
    standaloneFragmentReference,
} from '../../utils/fragmentMarker';
import type { Fragment, MdxComponents } from '../Editor/Editor.types';

import { visualExtensions } from './extensions';
import { serializeVisualDocument } from './serialize';
import { openingTagEnd } from './attributeSource';
import {
    findComponentLabelComment,
    mdxCommentBody,
    supportsInlineCard,
    updateComponentCommentLabels,
} from './componentLabels';

const loadVisualParser = () => import('@paulislava/mdx-editor-frontend/visual-parser');
export type VisualMdxNode = ReturnType<Awaited<ReturnType<typeof loadVisualParser>>['parseVisualMdx']>;

export type VisualSession = {
    content: JSONContent;
    serialize(doc: JSONContent): string;
    decodeTextReference(reference: string): string;
    projectDiagnosticSource(source: string): {
        source: string;
        doc: ProseMirrorNode;
        blocks: ReadonlyMap<number, SourceRange>;
        spans: ReadonlyMap<number, SourceSpan>;
    };
    createComponent(name: string, withChildren: boolean, inline?: boolean): JSONContent;
    createComment(text: string, inline: boolean): JSONContent;
    serializeSelection(selection: JSONContent): string;
    addComponentChild(sourceId: number, doc: JSONContent, apply: (node: JSONContent) => void): void;
    createFragment(documentId: string): JSONContent;
    acceptCommentEdit(sourceId: number, raw: string, doc: JSONContent, apply: () => void): void;
    attributeCount(opening: string): number;
    imagePreview(opening: string): ImagePreview | undefined;
    linkHref(opening: string): string | undefined;
    insertCode(source: string, inline: boolean, apply: (content: ProseMirrorFragment) => void): void;
    attributeAnchor(sourceId: number, doc?: JSONContent): { source: string; offset: number } | undefined;
    acceptComponentRemoval(sourceId: number, doc: JSONContent): void;
    acceptAttributeEdit(
        sourceId: number,
        opening: string,
        doc: JSONContent,
        expectedSource: string,
        finalize?: () => string,
    ): string;
    setComponentName(transaction: Transaction, offset: number, title: string): string;
};

export type SourceRange = { start: number; end: number };
export type SourceBlock = SourceRange & { ast: VisualMdxNode; original?: JSONContent };
export type SourceSpan = SourceRange & { ast: VisualMdxNode };
export type VisualSource = {
    source: string;
    blocks: Map<number, SourceBlock>;
    spans: Map<number, SourceSpan>;
    parse: (source: string) => VisualMdxNode;
    stringify: (node: VisualMdxNode) => string;
    fragments: readonly Pick<Fragment, 'Title' | 'Content' | 'documentId'>[];
    components?: MdxComponents | null;
};

type Mark = NonNullable<JSONContent['marks']>[number];

type ImagePreview = { src: string; alt: string; size?: string; width?: string; height?: string };

function staticImagePreview(node: VisualMdxNode): ImagePreview | undefined {
    if (node.name !== 'img') return undefined;
    const attributes = node.attributes as
        | Array<{
              type: string;
              name?: string;
              value?:
                  | string
                  | null
                  | {
                        data?: { estree?: { body?: Array<{ expression?: { type: string; value?: unknown } }> } };
                    };
          }>
        | undefined;

    if (attributes?.some((attribute) => attribute.type !== 'mdxJsxAttribute')) return undefined;
    const read = (name: string, numeric = false) => {
        const value = attributes?.filter((attribute) => attribute.name === name).at(-1)?.value;

        if (typeof value === 'string') return value;
        const expression = value?.data?.estree?.body?.[0]?.expression;

        return expression?.type === 'Literal' &&
            (typeof expression.value === 'string' || (numeric && typeof expression.value === 'number'))
            ? String(expression.value)
            : undefined;
    };
    const src = read('src');
    const width = read('width', true);
    const height = read('height', true);
    const dimension = (value?: string) => (value && /^(?:\d+(?:\.\d+)?)(?:px|%)?$/.test(value) ? value : undefined);
    const safeWidth = dimension(width);
    const safeHeight = dimension(height);
    const size = safeWidth && safeHeight ? `${safeWidth} × ${safeHeight}` : safeWidth || safeHeight;

    return src
        ? {
              src,
              alt: read('alt') ?? '',
              ...(size && { size }),
              ...(safeWidth && { width: safeWidth }),
              ...(safeHeight && { height: safeHeight }),
          }
        : undefined;
}

function position(node: Pick<VisualMdxNode, 'position'>): SourceRange | undefined {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;

    return start == null || end == null ? undefined : { start, end };
}

function range(node: Pick<VisualMdxNode, 'position'>): SourceRange {
    const offsets = position(node);

    if (!offsets) throw new Error('Не удалось определить границы MDX');

    return offsets;
}

// GFM's literal autolink transform can replace a positioned text node with
// synthetic text and link nodes. Attach offsets only to a unique verbatim match.
function restoreAutolinkRanges(parent: VisualMdxNode, source: string) {
    const bounds = position(parent);

    if (!bounds) return;
    const children = parent.children ?? [];
    let lower = bounds.start;
    let index = 0;
    while (index < children.length) {
        const existing = position(children[index]);

        if (existing) {
            lower = existing.end;
            index += 1;
        } else {
            let next = index + 1;
            while (next < children.length && !position(children[next])) next += 1;
            const upper = (next < children.length ? position(children[next])?.start : undefined) ?? bounds.end;
            const gap = source.slice(lower, upper);
            const group = children.slice(index, next);
            const parts = group.map((child) => {
                if (child.type === 'text') return child.value;

                if (child.type === 'link' && child.children?.length === 1 && child.children[0].type === 'text') {
                    return child.children[0].value;
                }

                return undefined;
            });
            const text = parts.join('');
            const found = gap.indexOf(text);

            if (
                group.some((child) => child.type === 'link') &&
                parts.every((part) => part != null) &&
                found >= 0 &&
                gap.indexOf(text, found + 1) === -1
            ) {
                let offset = lower + found;
                group.forEach((child, part) => {
                    child.position = { start: { offset }, end: { offset: offset + parts[part].length } };

                    if (child.type === 'link') child.children[0].position = child.position;
                    offset += parts[part].length;
                });
            }
            index = next;
        }
    }
}

function addMark(marks: Mark[], mark: Mark): Mark[] {
    return marks.some((item) => item.type === mark.type) ? marks : [...marks, mark];
}

const unsupported = (type: string): never => {
    throw new Error(`Визуальное редактирование не поддерживает этот элемент MDX (${type})`);
};

const inlineMarks: Record<string, string> = {
    strong: 'bold',
    emphasis: 'italic',
    delete: 'strike',
};

const jsxMarks: Record<string, string> = { u: 'underline', strong: 'bold', em: 'italic', del: 'strike' };
const blockJsxContainers = new Set(['article', 'aside', 'div', 'figure', 'footer', 'header', 'main', 'nav', 'section']);
const schema = getSchema(visualExtensions);

function containsLink(node: VisualMdxNode): boolean {
    return (
        node.name === 'a' ||
        node.type === 'link' ||
        node.type === 'linkReference' ||
        Boolean(node.children?.some(containsLink))
    );
}

function staticLinkMark(node: VisualMdxNode): Mark | undefined {
    if (node.name !== 'a' || !node.children?.length || node.children.some(containsLink)) return undefined;

    const attrs: Record<string, string | null> = { href: null, title: null, target: null, rel: null };
    const attributes = node.attributes as Array<{ type: string; name: string; value: unknown }> | undefined;
    for (const { type, name, value } of attributes ?? []) {
        if (
            type !== 'mdxJsxAttribute' ||
            !Object.prototype.hasOwnProperty.call(attrs, name) ||
            attrs[name] !== null ||
            typeof value !== 'string' ||
            (name === 'target' && value !== '_blank')
        ) {
            return undefined;
        }
        attrs[name] = value;
    }

    return attrs.href ? { type: 'link', attrs } : undefined;
}

function staticLinkText(node: VisualMdxNode): string | undefined {
    const value = node.value?.trim();

    if (!value?.startsWith('"')) return undefined;
    try {
        const text: unknown = JSON.parse(value);

        return typeof text === 'string' && text ? text : undefined;
    } catch {
        return undefined;
    }
}

function projection(context: VisualSource, root: VisualMdxNode): JSONContent {
    const { source, blocks, spans, components } = context;
    const fragmentTitles = new Map<string, Set<string>>();
    const titlesById = new Map(context.fragments.map(({ documentId, Title }) => [documentId, Title]));
    let longestFragment = 0;
    context.fragments.forEach((fragment) => {
        const text = fragment.Content?.replace(/\r\n?/g, '\n').trim();

        if (!text) return;
        const titles = fragmentTitles.get(text) ?? new Set<string>();
        titles.add(fragment.Title);
        fragmentTitles.set(text, titles);
        longestFragment = Math.max(longestFragment, text.length);
    });
    const raw = (ast: VisualMdxNode) => {
        const { start, end } = range(ast);

        return source.slice(start, end);
    };

    const definitions = new Map<string, VisualMdxNode>();
    const nestedLinks = new WeakSet<VisualMdxNode>();
    function prepare(node: VisualMdxNode & { identifier?: string }, insideAnchor = false) {
        restoreAutolinkRanges(node, source);

        if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node);

        if (insideAnchor && (node.type === 'link' || node.name === 'a')) nestedLinks.add(node);
        node.children?.forEach((child) => prepare(child, insideAnchor || node.name === 'a'));
    }
    prepare(root);

    function image(ast: VisualMdxNode): JSONContent | undefined {
        if (ast.type === 'image') {
            return remember(ast, { type: 'image', attrs: { src: ast.url, alt: ast.alt, title: ast.title } });
        }

        if (ast.type === 'imageReference') {
            const reference = definitions.get((ast as VisualMdxNode & { identifier?: string }).identifier);

            if (!reference) return undefined;

            return remember(ast, {
                type: 'image',
                attrs: { src: reference.url, alt: ast.alt, title: reference.title, raw: raw(ast) },
            });
        }

        return undefined;
    }

    function remember(ast: VisualMdxNode, node: JSONContent): JSONContent {
        const sourceId = blocks.size + 1;
        blocks.set(sourceId, { ...range(ast), ast });

        return { ...node, attrs: { ...node.attrs, sourceId } };
    }

    function opaque(ast: VisualMdxNode, isInline: boolean, label: string): JSONContent {
        return remember(ast, { type: isInline ? 'mdxInline' : 'mdxBlock', attrs: { raw: raw(ast), label } });
    }

    function component(ast: VisualMdxNode, isInline: boolean, compact = false): JSONContent {
        const { start, end } = range(ast);
        const lastAttr = ast.attributes?.[ast.attributes.length - 1];
        const openingEnd = openingTagEnd(
            source,
            start,
            lastAttr ? range(lastAttr).end : start + (ast.name?.length ?? 0) + 1,
        );

        if (openingEnd <= start || openingEnd > end) return unsupported(ast.type);
        const opening = source.slice(start, openingEnd);

        const definition = components?.[ast.name ?? ''];
        const displayLabel = componentTitle(definition) ? `${ast.name} (${componentTitle(definition)})` : ast.name;
        const canHaveChildren = componentAttributes(definition).some((attribute) => attribute.name === CHILDREN_PROP);
        const leafComponent = Boolean(definition) && !canHaveChildren;
        const attributeCount = ast.attributes?.filter((attribute) => attribute.name !== GRAPHQL_TYPENAME).length ?? 0;

        if (opening.endsWith('/>')) {
            return remember(ast, {
                type: isInline ? 'mdxInline' : 'mdxBlock',
                attrs: {
                    raw: raw(ast),
                    label: ast.name ?? '…',
                    displayLabel,
                    componentCard: true,
                    canHaveChildren,
                    leafComponent,
                    attributeCount,
                    imagePreview: staticImagePreview(ast),
                },
            });
        }
        const closingStart = source.lastIndexOf('</', end - 1);

        if (closingStart < openingEnd) return unsupported(ast.type);

        const componentCard = !ast.children?.length && !canHaveChildren;
        let content: JSONContent[];

        if (isInline) content = phrasing(ast.children);
        else if (compact) {
            const body = {
                type: 'paragraph',
                position: { start: { offset: openingEnd }, end: { offset: closingStart } },
                children: ast.children,
            };

            content = [remember(body, { type: 'paragraph', content: phrasing(body.children) })];
        } else content = blockChildren(ast.children, !ast.children?.length, true);

        return remember(ast, {
            type: isInline ? 'mdxInlineComponent' : 'mdxComponent',
            attrs: {
                name: ast.name,
                opening,
                closing: source.slice(closingStart, end),
                displayLabel,
                componentCard,
                leafComponent,
                attributeCount,
            },
            content,
        });
    }

    function phrasing(children: VisualMdxNode[] = []): JSONContent[] {
        return children.flatMap((ast) => {
            const offsets = position(ast);

            if (!offsets) return inline(ast, []);
            const id = spans.size + 1;
            spans.set(id, { ...offsets, ast });

            return inline(ast, [{ type: 'mdxSource', attrs: { id } }]);
        });
    }

    function inline(ast: VisualMdxNode, marks: Mark[]): JSONContent[] {
        const marked = (node: JSONContent): JSONContent[] => [{ ...node, marks }];

        if (inlineMarks[ast.type]) {
            return (ast.children ?? []).flatMap((child) =>
                inline(child, addMark(marks, { type: inlineMarks[ast.type] })),
            );
        }
        switch (ast.type) {
            case 'text':
                return ast.value ? marked({ type: 'text', text: ast.value }) : [];
            case 'inlineCode':
                return ast.value ? [{ type: 'text', text: ast.value, marks: addMark(marks, { type: 'code' }) }] : [];
            case 'break':
                return marked({ type: 'hardBreak' });
            case 'link':
                if (nestedLinks.has(ast)) {
                    return position(ast)
                        ? marked(opaque(ast, true, raw(ast)))
                        : (ast.children ?? []).flatMap((child) => inline(child, marks));
                }

                return (ast.children ?? []).flatMap((child) =>
                    inline(
                        child,
                        addMark(marks, {
                            type: 'link',
                            attrs: { href: ast.url, title: ast.title },
                        }),
                    ),
                );
            case 'image':
            case 'imageReference':
                return marked(image(ast) ?? opaque(ast, true, raw(ast)));
            case 'mdxHeadingAnnotation':
                return marked({ type: 'mdxHeadingAnnotation', attrs: { raw: raw(ast) } });
            case 'mdxJsxTextElement': {
                if (ast.name === 'span') {
                    const level = ast.attributes?.find((attr) => attr.name === 'data-mdx-inline-heading')?.value;

                    if (typeof level === 'string' && /^[1-6]$/.test(level)) {
                        return (ast.children ?? []).flatMap((child) =>
                            inline(
                                child,
                                addMark(marks, { type: 'mdxInlineHeading', attrs: { level: Number(level) } }),
                            ),
                        );
                    }
                }
                const link = !nestedLinks.has(ast) && staticLinkMark(ast);

                if (link) {
                    return ast.children.flatMap((child) => inline(child, addMark(marks, link)));
                }

                if (jsxMarks[ast.name] && !ast.attributes?.length) {
                    return (ast.children ?? []).flatMap((child) =>
                        inline(child, addMark(marks, { type: jsxMarks[ast.name] })),
                    );
                }

                if (ast.name === 'br' && !ast.attributes?.length && raw(ast).endsWith('/>')) {
                    return marked({ type: 'hardBreak' });
                }

                return marked(component(ast, true));
            }
            case 'mdxTextExpression': {
                if (marks.some((mark) => mark.type === 'link')) {
                    const text = staticLinkText(ast);

                    if (text) return marked({ type: 'text', text });
                }

                return marked(opaque(ast, true, ast.value?.trim().startsWith('/*') ? 'Комментарий MDX' : raw(ast)));
            }
            case 'mdxLegacyHtmlComment':
                return marked(opaque(ast, true, 'Комментарий HTML'));
            case 'linkReference':
            case 'footnoteReference':
                return marked(opaque(ast, true, raw(ast)));
            default:
                return unsupported(ast.type);
        }
    }

    function blockChildren(
        children: VisualMdxNode[] = [],
        requireParagraph = false,
        matchFragments = false,
        renderBlock = block,
    ): JSONContent[] {
        const content: JSONContent[] = [];
        const bareBreak = (node: VisualMdxNode) =>
            node.type === 'mdxJsxFlowElement' &&
            node.name === 'br' &&
            !node.attributes?.length &&
            raw(node).endsWith('/>');

        for (let index = 0; index < children.length; index += 1) {
            const first = children[index];
            // Only match complete sibling ranges. Never search inside a block or inline text.
            let best: { end: number; title: string; text: string } | undefined;

            if (matchFragments && longestFragment) {
                const { start } = range(first);
                for (let last = index; last < children.length; last += 1) {
                    const text = source.slice(start, range(children[last]).end);
                    const normalized = text.replace(/\r\n?/g, '\n').trim();

                    if (normalized.length > longestFragment) break;
                    // A duplicate content with different titles has no reliable identity.
                    const titles = fragmentTitles.get(normalized);

                    if (titles?.size === 1) best = { end: last, title: Array.from(titles)[0], text };
                }
            }

            if (best) {
                const last = children[best.end];
                content.push(
                    remember(
                        { type: 'mdxFragment', position: { start: first.position.start, end: last.position.end } },
                        { type: 'mdxFragment', attrs: { title: best.title, raw: best.text } },
                    ),
                );
                index = best.end;
            } else if (!bareBreak(first)) {
                const child = renderBlock(first);

                if (
                    first.type === 'mdxFlowExpression' &&
                    child.type === 'mdxBlock' &&
                    mdxCommentBody(child.attrs.raw)
                ) {
                    const next = children[index + 1];
                    const gap = next ? source.slice(range(first).end, range(next).start) : '';

                    child.attrs.commentSeparated = !next || (gap.match(/\r\n|\r|\n/g)?.length ?? 0) > 1;
                }
                content.push(child);
            } else {
                const breaks: JSONContent[] = [{ type: 'hardBreak' }];
                let last = first;
                // A paragraph containing only soft breaks is read as JSX flow elements by MDX.
                // Consecutive breaks on one source line belong to the same visual paragraph.
                while (index + 1 < children.length && bareBreak(children[index + 1])) {
                    const next = children[index + 1];

                    if (/[\r\n]/.test(source.slice(last.position.end.offset, next.position.start.offset))) break;
                    breaks.push({ type: 'hardBreak' });
                    last = next;
                    index += 1;
                }
                content.push(
                    remember(
                        {
                            type: 'paragraph',
                            position: { start: first.position.start, end: last.position.end },
                        },
                        { type: 'paragraph', content: breaks },
                    ),
                );
            }
        }

        if (requireParagraph && (!content.length || content[0].type !== 'paragraph')) {
            content.unshift({ type: 'paragraph' });
        }

        return content;
    }

    function block(ast: VisualMdxNode): JSONContent {
        const rememberBlock = (type: string, attrs?: JSONContent['attrs'], content?: JSONContent[]) =>
            remember(ast, { type, attrs, content });
        switch (ast.type) {
            case 'paragraph': {
                const [only] = ast.children ?? [];

                if (
                    ast.children?.length === 1 &&
                    only.type === 'mdxJsxTextElement' &&
                    only.children?.length &&
                    blockJsxContainers.has(only.name)
                ) {
                    return component(only, false, true);
                }

                return rememberBlock('paragraph', undefined, phrasing(ast.children));
            }
            case 'heading':
                return rememberBlock('heading', { level: ast.depth }, phrasing(ast.children));
            case 'blockquote':
                return rememberBlock('blockquote', undefined, blockChildren(ast.children));
            case 'list':
                return rememberBlock(
                    ast.ordered ? 'orderedList' : 'bulletList',
                    {
                        ...(ast.ordered ? { start: ast.start } : {}),
                        spread: ast.spread,
                    },
                    blockChildren(ast.children),
                );
            case 'listItem':
                return rememberBlock(
                    'listItem',
                    { checked: ast.checked, spread: ast.spread },
                    blockChildren(ast.children, true),
                );
            case 'code':
                return rememberBlock(
                    'codeBlock',
                    { language: ast.lang, meta: ast.meta },
                    ast.value ? [{ type: 'text', text: ast.value }] : [],
                );
            case 'thematicBreak':
                return rememberBlock('horizontalRule');
            case 'table':
                return rememberBlock(
                    'table',
                    { align: ast.align },
                    ast.children?.map((row, rowIndex) =>
                        remember(row, {
                            type: 'tableRow',
                            content: row.children?.map((cell) =>
                                remember(cell, {
                                    type: rowIndex === 0 ? 'tableHeader' : 'tableCell',
                                    content: phrasing(cell.children),
                                }),
                            ),
                        }),
                    ),
                );
            case 'mdxJsxFlowElement': {
                if (supportsInlineCard(ast.name, raw(ast))) {
                    return block({
                        type: 'paragraph',
                        position: ast.position,
                        children: [{ ...ast, type: 'mdxJsxTextElement' }],
                    });
                }

                const link = staticLinkMark(ast);
                const label = ast.children?.[0];
                const text = ast.children?.length === 1 && label?.type === 'mdxFlowExpression' && staticLinkText(label);

                if (link && text) return rememberBlock('paragraph', undefined, [{ type: 'text', text, marks: [link] }]);

                return component(ast, false);
            }
            case 'mdxFlowExpression': {
                const { start, end } = range(ast);
                const fragmentId = standaloneFragmentReference(source, start, end)?.id;

                if (fragmentId) {
                    return rememberBlock('mdxFragment', {
                        raw: raw(ast),
                        title: titlesById.get(fragmentId) ?? 'Недоступный фрагмент',
                        fragmentId,
                    });
                }

                return opaque(ast, false, ast.value?.trim().startsWith('/*') ? 'Комментарий MDX' : raw(ast));
            }
            case 'mdxLegacyHtmlComment':
                return opaque(ast, false, 'Комментарий HTML');
            case 'mdxLegacyDisplayMath':
                return opaque(ast, false, 'Формула');
            case 'mdxjsEsm':
                return opaque(ast, false, 'Код MDX');
            case 'definition':
            case 'footnoteDefinition':
                return opaque(ast, false, raw(ast).split(/\r?\n/, 1)[0]);
            default:
                return unsupported(ast.type);
        }
    }

    function preserveUnsupportedBlock(ast: VisualMdxNode): JSONContent {
        const previousBlocks = blocks.size;
        const previousSpans = spans.size;
        try {
            const result = block(ast);
            const node = schema.nodeFromJSON(result);

            if (!schema.topNodeType.contentMatch.matchType(node.type)) return unsupported(ast.type);
            node.check();
            checkFormatting(result);

            return result;
        } catch (error) {
            const offsets = position(ast);

            if (!offsets || offsets.start < 0 || offsets.end > source.length || offsets.start >= offsets.end) {
                throw error;
            }
            // Discard positions registered while projecting the replaced subtree.
            for (let id = blocks.size; id > previousBlocks; id -= 1) blocks.delete(id);
            for (let id = spans.size; id > previousSpans; id -= 1) spans.delete(id);

            return opaque(ast, false, ast.name || 'Блок MDX');
        }
    }

    return {
        type: 'doc',
        content: blockChildren(root.children, !root.children?.length, true, preserveUnsupportedBlock),
    };
}

const protectedTypes = new Set([
    'mdxComponent',
    'mdxInlineComponent',
    'mdxBlock',
    'mdxFragment',
    'mdxInline',
    'mdxHeadingAnnotation',
    'image',
]);

function protectedStructure(
    node: JSONContent,
    canonical = (child: JSONContent) => child.attrs,
    isNew = (_child: JSONContent) => false,
    omitted = (_child: JSONContent) => false,
): unknown[] {
    if (omitted(node)) return [];
    const descendants = node.content?.flatMap((child) => protectedStructure(child, canonical, isNew, omitted)) ?? [];

    if (!protectedTypes.has(node.type) || isNew(node)) return descendants;
    const attrs = { ...canonical(node) };
    delete attrs.sourceId;
    delete attrs.attributeCount;
    delete attrs.displayLabel;
    delete attrs.commentLabel;
    delete attrs.commentSeparated;
    delete attrs.componentCard;
    delete attrs.imagePreview;
    delete attrs.canHaveChildren;
    delete attrs.leafComponent;

    return [[node.type, attrs, descendants]];
}

function checkFormatting(node: JSONContent, inJsxLink = false, inHeading = false) {
    const jsxLink = node.attrs?.name === 'a' && (node.type === 'mdxComponent' || node.type === 'mdxInlineComponent');

    if (
        node.marks?.some(
            (mark) =>
                (mark.type === 'link' && (inJsxLink || jsxLink)) || (mark.type === 'code' && node.type !== 'text'),
        ) ||
        (node.type === 'mdxHeadingAnnotation' && !inHeading)
    ) {
        throw new Error('Этот элемент можно изменить в исходном MDX');
    }
    (node.content ?? []).forEach((child) => checkFormatting(child, inJsxLink || jsxLink, node.type === 'heading'));
}

function semanticDocument(node: JSONContent, normalizeStandaloneJsx = false): JSONContent {
    const attrs = { ...node.attrs };
    delete attrs.mdxCleared;
    delete attrs.sourceId;
    delete attrs.spread;
    delete attrs.attributeCount;
    delete attrs.displayLabel;
    delete attrs.commentLabel;
    delete attrs.commentSeparated;
    delete attrs.leafComponent;
    delete attrs.componentCard;
    delete attrs.imagePreview;
    const marks = node.marks
        ?.filter((mark) => mark.type !== 'mdxSource')
        .map((mark) =>
            mark.type === 'link'
                ? {
                      type: 'link',
                      attrs: {
                          href: mark.attrs?.href,
                          title: mark.attrs?.title ?? null,
                          target: mark.attrs?.target ?? null,
                          rel: mark.attrs?.rel ?? null,
                      },
                  }
                : mark,
        );
    const content: JSONContent[] = [];
    const nonemptyChildren = node.content?.filter((child) => child.type !== 'paragraph' || child.content?.length);
    for (const child of nonemptyChildren ?? []) {
        const next = semanticDocument(child, normalizeStandaloneJsx);
        const last = content[content.length - 1];

        if (
            last?.type === 'text' &&
            next.type === 'text' &&
            JSON.stringify(last.marks) === JSON.stringify(next.marks)
        ) {
            last.text += next.text;
        } else content.push(next);
    }

    if (normalizeStandaloneJsx && node.type === 'paragraph' && content.length === 1) {
        const [child] = content;

        if (!child.marks?.length && child.type === 'mdxInline') return { ...child, type: 'mdxBlock' };

        if (!child.marks?.length && child.type === 'mdxInlineComponent') {
            return {
                ...child,
                type: 'mdxComponent',
                content: child.content?.length ? [{ type: 'paragraph', content: child.content }] : undefined,
            };
        }
    }

    return {
        type: node.type,
        attrs: Object.keys(attrs).length ? attrs : undefined,
        marks: marks?.length ? marks : undefined,
        text: node.text?.replace(/\r\n?/g, '\n'),
        content: content.length ? content : undefined,
    };
}

export async function createVisualSession(
    source: string,
    fragments: readonly Pick<Fragment, 'Title' | 'Content' | 'documentId'>[] = [],
    components?: MdxComponents | null,
): Promise<VisualSession> {
    const { parseVisualMdx: parse, stringifyVisualMdx: stringify } = await loadVisualParser();
    const context: VisualSource = {
        source,
        parse,
        stringify,
        fragments,
        components,
        blocks: new Map(),
        spans: new Map(),
    };
    const root = parse(source);
    const labelled = new Transform(schema.nodeFromJSON(projection(context, root)));
    updateComponentCommentLabels(labelled);
    const original = labelled.doc;
    original.check();
    const content: JSONContent = original.toJSON();
    checkFormatting(content);
    const removableOriginalIds = new Set<number>();
    function rememberOriginal(node: JSONContent) {
        const tracked = context.blocks.get(node.attrs?.sourceId);

        if (tracked) {
            tracked.original = node;
            const raw = source.slice(tracked.start, tracked.end);
            const comment =
                tracked.ast.type === 'mdxLegacyHtmlComment' ||
                ((tracked.ast.type === 'mdxFlowExpression' || tracked.ast.type === 'mdxTextExpression') &&
                    mdxCommentBody(raw) !== undefined);

            if (node.type === 'mdxFragment' || comment) removableOriginalIds.add(node.attrs.sourceId);
        }
        node.content?.forEach(rememberOriginal);
    }
    rememberOriginal(content);
    const approvedOpenings = new Map<number, Set<string>>();
    const approvedChildren = new Map<number, JSONContent>();
    const newComponents = new Map<number, JSONContent>();
    const fragmentBodies = new Map<string, JSONContent[]>();
    const expandFragments = (node: JSONContent): JSONContent[] => {
        if (node.type !== 'mdxFragment' || node.attrs?.fragmentId) {
            return [{ ...node, content: node.content?.flatMap(expandFragments) }];
        }
        const { raw } = node.attrs;
        let body = fragmentBodies.get(raw);

        if (!body) {
            body =
                projection(
                    {
                        ...context,
                        source: raw,
                        fragments: [],
                        blocks: new Map(),
                        spans: new Map(),
                    },
                    parse(raw),
                ).content ?? [];
            fragmentBodies.set(raw, body);
        }

        return body;
    };
    const expandedSemantics = (doc: JSONContent) => JSON.stringify(semanticDocument(expandFragments(doc)[0]));
    let inspected: {
        source: string;
        doc: ProseMirrorNode;
        blocks: Map<number, SourceBlock>;
        spans: Map<number, SourceSpan>;
    } = {
        source,
        doc: original,
        blocks: context.blocks,
        spans: context.spans,
    };
    const reproject = (current: string) => {
        if (inspected.source === current) return inspected;
        const location = {
            ...context,
            source: current,
            blocks: new Map<number, SourceBlock>(),
            spans: new Map<number, SourceSpan>(),
        };
        const doc = schema.nodeFromJSON(projection(location, parse(current)));
        doc.check();

        return { source: current, doc, blocks: location.blocks, spans: location.spans };
    };
    const canonicalAttributes = (node: JSONContent) => {
        const id = node.attrs?.sourceId;
        const converted = approvedChildren.get(id);
        const previous =
            (converted?.type === node.type ? converted?.attrs : undefined) ??
            context.blocks.get(id)?.original?.attrs ??
            newComponents.get(id)?.attrs;

        if (!previous) return node.attrs;
        const field = typeof previous.opening === 'string' ? 'opening' : 'raw';
        const next = node.attrs?.[field];
        const attrs = {
            ...node.attrs,
            attributeCount: previous.attributeCount,
            displayLabel: previous.displayLabel,
            commentLabel: previous.commentLabel,
        };

        return approvedOpenings.get(id)?.has(next) ? { ...attrs, [field]: previous[field] } : attrs;
    };
    const withApprovedSource = (id: number, raw: string, apply: () => string) => {
        const approved = approvedOpenings.get(id) ?? new Set<string>();
        const alreadyApproved = approved.has(raw);
        approved.add(raw);
        approvedOpenings.set(id, approved);
        try {
            return apply();
        } catch (error) {
            if (!alreadyApproved) approved.delete(raw);
            throw error;
        }
    };
    const session: VisualSession = {
        content: original.toJSON(),
        projectDiagnosticSource: reproject,
        decodeTextReference(reference) {
            const text = parse(reference).children?.[0]?.children?.[0];

            return text?.type === 'text' ? text.value ?? reference : reference;
        },
        insertCode(snippet, inline, apply) {
            // The prefix gives MDX the same phrasing context as text before an inline selection.
            const prefix = inline ? 'x ' : '';
            const input = prefix + snippet;
            const parsed = reproject(input).doc;
            const addedIds: number[] = [];
            const register = (node: ProseMirrorNode): ProseMirrorNode => {
                const children: ProseMirrorNode[] = [];
                node.forEach((child) => children.push(register(child)));

                const marks = node.marks.filter((mark) => mark.type.name !== 'mdxSource');

                if (node.isText) return node.mark(marks);

                const sourceId = protectedTypes.has(node.type.name) ? -newComponents.size - 1 : null;
                const copy = node.type.create({ ...node.attrs, sourceId }, children, marks);

                if (sourceId !== null) {
                    newComponents.set(sourceId, copy.toJSON());
                    addedIds.push(sourceId);
                }

                return copy;
            };

            if (inline && (parsed.childCount !== 1 || parsed.firstChild?.type.name !== 'paragraph')) {
                throw new Error('Многострочный MDX нужно выделить целыми абзацами.');
            }

            const selectedFragment =
                prefix && parsed.firstChild ? parsed.firstChild.content.cut(prefix.length) : parsed.content;
            const nodes: ProseMirrorNode[] = [];

            try {
                selectedFragment.forEach((node) => nodes.push(register(node)));
                apply(ProseMirrorFragment.fromArray(nodes));
            } catch (error) {
                addedIds.forEach((id) => newComponents.delete(id));
                throw error;
            }
        },
        imagePreview(opening) {
            const node = parse(opening).children?.[0];

            return node && staticImagePreview(node);
        },
        linkHref(opening) {
            try {
                const node = parse(`${opening}</a>`).children?.[0];
                const attributes = node?.name === 'a' ? node.attributes : undefined;

                if (!attributes || attributes.some((attribute) => attribute.type !== 'mdxJsxAttribute')) {
                    return undefined;
                }
                const href = attributes.filter((attribute) => attribute.name === 'href').at(-1)?.value;

                return typeof href === 'string' ? href : undefined;
            } catch {
                return undefined;
            }
        },
        attributeCount(opening) {
            try {
                const name = /^<([A-Za-z][\w.:-]*)/.exec(opening)?.[1];

                if (!name) return 0;
                const sample = opening + (/\/\s*>$/.test(opening) ? '' : `</${name}>`);
                const root = parse(sample);
                const find = (node: VisualMdxNode): VisualMdxNode | undefined =>
                    node.name === name ? node : node.children?.map(find).find(Boolean);
                const node = find(root);

                return node?.attributes?.filter((attribute) => attribute.name !== GRAPHQL_TYPENAME).length ?? 0;
            } catch {
                return 0;
            }
        },
        serializeSelection(selection) {
            const detach = (node: JSONContent): JSONContent => ({
                ...node,
                attrs: node.attrs ? { ...node.attrs, sourceId: null } : undefined,
                marks: node.marks?.filter((mark) => mark.type !== 'mdxSource'),
                content: node.content?.map(detach),
            });

            return serializeVisualDocument(
                { ...context, source: '', blocks: new Map(), spans: new Map() },
                { type: 'doc' },
                detach(selection),
                'markdown',
            ).replace(/\r?\n$/u, '');
        },
        createComment(text: string, inline: boolean) {
            if (!text.trim() || text.includes('*/')) throw new Error('Введите текст без последовательности */.');
            const raw = `{/* ${text} */}`;

            if (readFragmentReference(raw)) throw new Error('Этот текст зарезервирован для ссылки на фрагмент.');
            const sourceId = -newComponents.size - 1;
            const node = schema.nodeFromJSON({
                type: inline ? 'mdxInline' : 'mdxBlock',
                attrs: { sourceId, raw, label: 'Комментарий MDX', ...(!inline && { commentSeparated: true }) },
            });
            newComponents.set(sourceId, node.toJSON());

            return node.toJSON();
        },
        createFragment(documentId) {
            const raw = createFragmentReference(documentId);
            const item = fragments.find((fragment) => fragment.documentId === documentId);

            if (!raw || !item) throw new Error('Фрагмент недоступен');
            const sourceId = -newComponents.size - 1;
            const node = schema.nodeFromJSON({
                type: 'mdxFragment',
                attrs: { sourceId, raw, fragmentId: documentId, title: item.Title },
            });
            newComponents.set(sourceId, node.toJSON());

            return node.toJSON();
        },
        createComponent(name, withChildren, inline = false) {
            if (!/^[A-Z][\w:-]*(?:\.[A-Za-z_$][\w$]*)*$/.test(name)) throw new Error('Некорректное имя компонента');
            const sourceId = -newComponents.size - 1;
            const definition = components?.[name];
            const displayLabel = componentTitle(definition) ? `${name} (${componentTitle(definition)})` : name;
            const component: JSONContent = withChildren
                ? {
                      type: inline ? 'mdxInlineComponent' : 'mdxComponent',
                      attrs: { name, opening: `<${name}>`, closing: `</${name}>`, displayLabel, sourceId },
                      content: inline ? [] : [{ type: 'paragraph' }],
                  }
                : {
                      type: inline ? 'mdxInline' : 'mdxBlock',
                      attrs: {
                          raw: `<${name} />`,
                          label: name,
                          displayLabel,
                          sourceId,
                          componentCard: true,
                          leafComponent: Boolean(definition),
                          attributeCount: 0,
                      },
                  };
            const normalized = schema.nodeFromJSON(component).toJSON();
            newComponents.set(sourceId, normalized);

            return schema.nodeFromJSON(component).toJSON();
        },
        addComponentChild(sourceId, doc, apply) {
            const find = (node: JSONContent): JSONContent | undefined =>
                node.attrs?.sourceId === sourceId ? node : node.content?.map(find).find(Boolean);
            const previous = find(doc);
            const name = previous?.attrs?.label;
            const raw = previous?.attrs?.raw;

            if (!previous || !previous.attrs?.canHaveChildren || typeof name !== 'string' || typeof raw !== 'string') {
                throw new Error('Компонент не поддерживает потомков.');
            }
            const opening = raw.replace(/\s*\/\s*>$/, '>');
            const inline = previous.type === 'mdxInline';
            const next = schema
                .nodeFromJSON({
                    type: inline ? 'mdxInlineComponent' : 'mdxComponent',
                    attrs: {
                        name,
                        opening,
                        closing: `</${name}>`,
                        sourceId,
                        displayLabel: previous.attrs.displayLabel,
                        commentLabel: previous.attrs.commentLabel,
                        attributeCount: previous.attrs.attributeCount,
                    },
                    content: inline ? [] : [{ type: 'paragraph' }],
                })
                .toJSON();
            const previousApproval = approvedChildren.get(sourceId);
            approvedChildren.set(sourceId, next);
            try {
                apply(next);
            } catch (error) {
                if (previousApproval) approvedChildren.set(sourceId, previousApproval);
                else approvedChildren.delete(sourceId);
                throw error;
            }
        },
        attributeAnchor(sourceId, doc) {
            if (doc) {
                const current = session.serialize(doc);
                const location = reproject(current);
                // The serializer has already verified that the two document trees are semantically equal.
                const trackedNodes = (node: JSONContent): JSONContent[] => [
                    ...(protectedTypes.has(node.type) ? [node] : []),
                    ...(node.content ?? []).flatMap(trackedNodes),
                ];
                const index = trackedNodes(doc).findIndex((node) => node.attrs?.sourceId === sourceId);
                const counterpart = trackedNodes(location.doc.toJSON())[index];
                const tracked = location.blocks.get(counterpart?.attrs?.sourceId);

                if (!tracked || !['mdxJsxFlowElement', 'mdxJsxTextElement'].includes(tracked.ast.type)) {
                    return undefined;
                }

                return { source: current, offset: tracked.start };
            }
            const tracked = context.blocks.get(sourceId);

            if (!tracked || !['mdxJsxFlowElement', 'mdxJsxTextElement'].includes(tracked.ast.type)) return undefined;

            return { source, offset: tracked.start };
        },
        acceptCommentEdit(sourceId, raw, doc, apply) {
            withApprovedSource(sourceId, raw, () => {
                session.serialize(doc);
                apply();

                return '';
            });
        },
        acceptComponentRemoval(sourceId, doc) {
            const originalComponent = context.blocks.get(sourceId)?.ast;

            if (originalComponent && !['mdxJsxFlowElement', 'mdxJsxTextElement'].includes(originalComponent.type)) {
                throw new Error('Здесь нельзя удалить компонент');
            }
            const alreadyRemovable = removableOriginalIds.has(sourceId);
            removableOriginalIds.add(sourceId);
            try {
                session.serialize(doc);
            } catch (error) {
                if (!alreadyRemovable) removableOriginalIds.delete(sourceId);
                throw error;
            }
        },
        acceptAttributeEdit(sourceId, opening, doc, expectedSource, finalize) {
            if (!newComponents.has(sourceId) && !session.attributeAnchor(sourceId)) {
                throw new Error('Компонент больше недоступен.');
            }

            return withApprovedSource(sourceId, opening, () => {
                if (session.serialize(doc) !== expectedSource) {
                    throw new Error('Не удалось сохранить границы открывающего тега.');
                }

                return finalize ? finalize() : expectedSource;
            });
        },
        setComponentName(transaction, offset, title) {
            const label = title.trim().replace(/\s+/gu, ' ');

            if (label.includes('*/')) throw new Error('Название компонента не может содержать */.');
            const $position = transaction.doc.resolve(offset);
            const component = $position.nodeAfter;
            const comment = findComponentLabelComment($position);
            const serialize = () => session.serialize(transaction.doc.toJSON());

            if (!component || label === (comment?.label ?? '')) return serialize();

            if (!label && comment) {
                transaction.delete(comment.start, comment.end);

                return serialize();
            }
            const raw = `{/* ${label} */}`;

            if (comment) {
                const id = transaction.doc.nodeAt(comment.start)?.attrs.sourceId;

                if (typeof id !== 'number') throw new Error('Не удалось определить связанный комментарий.');
                transaction.setNodeAttribute(comment.start, 'raw', raw);

                return withApprovedSource(id, raw, serialize);
            }
            const sourceId = -newComponents.size - 1;
            const trackedParagraph = context.blocks.get($position.parent.attrs.sourceId);
            const trackedCard = context.blocks.get(component.attrs.sourceId);
            const labelBeforeParagraph =
                $position.parent.type.name === 'paragraph' &&
                component.type.name === 'mdxInline' &&
                component.attrs.componentCard &&
                supportsInlineCard(component.attrs.label, component.attrs.raw) &&
                trackedParagraph &&
                trackedCard &&
                trackedParagraph.start === trackedCard.start &&
                trackedParagraph.end === trackedCard.end;
            const inline = component.isInline && !labelBeforeParagraph;
            const type = transaction.doc.type.schema.nodes[inline ? 'mdxInline' : 'mdxBlock'];
            const note = type.create({ sourceId, raw, label: 'Комментарий MDX' });
            newComponents.set(sourceId, note.toJSON());
            try {
                transaction.insert(labelBeforeParagraph ? $position.before() : offset, note);

                return serialize();
            } catch (error) {
                newComponents.delete(sourceId);
                throw error;
            }
        },
        serialize(doc) {
            const edited = schema.nodeFromJSON(doc);
            edited.check();

            if (edited.eq(original)) return source;
            const json: JSONContent = edited.toJSON();
            checkFormatting(json);
            const cleared = edited.attrs.mdxCleared === true;
            const baseline = cleared ? { type: 'doc' } : content;

            const seenNew = new Set<number>();
            const isNew = (node: JSONContent) => {
                const id = node.attrs?.sourceId;
                const inserted = newComponents.get(id);

                if (
                    !inserted ||
                    seenNew.has(id) ||
                    node.type !== inserted.type ||
                    JSON.stringify(canonicalAttributes(node)) !== JSON.stringify(inserted.attrs)
                ) {
                    return false;
                }
                seenNew.add(id);

                return true;
            };

            const presentIds = new Set<number>();
            const collectIds = (node: JSONContent) => {
                if (typeof node.attrs?.sourceId === 'number') presentIds.add(node.attrs.sourceId);
                node.content?.forEach(collectIds);
            };
            collectIds(json);
            const protectedOriginal = JSON.stringify(
                protectedStructure(
                    baseline,
                    undefined,
                    undefined,
                    (node) => removableOriginalIds.has(node.attrs?.sourceId) && !presentIds.has(node.attrs.sourceId),
                ),
            );

            const canonicalConversion = (node: JSONContent): JSONContent => {
                const approved = approvedChildren.get(node.attrs?.sourceId);
                const originalNode =
                    context.blocks.get(node.attrs?.sourceId)?.original ?? newComponents.get(node.attrs?.sourceId);
                const attrs = canonicalAttributes(node);
                const converted =
                    approved &&
                    originalNode &&
                    node.type === approved.type &&
                    JSON.stringify(attrs) === JSON.stringify(approved.attrs);

                return {
                    ...node,
                    ...(converted ? { type: originalNode.type, attrs: originalNode.attrs } : {}),
                    content: node.content?.map(canonicalConversion),
                };
            };

            if (
                JSON.stringify(
                    protectedStructure(
                        approvedChildren.size ? canonicalConversion(json) : json,
                        canonicalAttributes,
                        isNew,
                    ),
                ) !== protectedOriginal
            ) {
                throw new Error('Компоненты, выражения и комментарии можно изменить в исходном MDX');
            }
            const expected = JSON.stringify(semanticDocument(json));
            let expectedWithStandaloneJsx: string | undefined;
            let expectedWithExpandedFragments: string | undefined;
            const documentContext = cleared ? { ...context, source: '' } : context;
            for (const mode of ['preserve', 'markdown', 'jsx'] as const) {
                const result = serializeVisualDocument(documentContext, baseline, json, mode);
                try {
                    const candidate = reproject(result);

                    const next: JSONContent = candidate.doc.toJSON();
                    const matches =
                        JSON.stringify(semanticDocument(next)) === expected ||
                        JSON.stringify(semanticDocument(next, true)) ===
                            (expectedWithStandaloneJsx ??= JSON.stringify(semanticDocument(json, true))) ||
                        (fragments.length &&
                            expandedSemantics(next) === (expectedWithExpandedFragments ??= expandedSemantics(json)));

                    if (matches) {
                        inspected = candidate;

                        return result;
                    }
                } catch {
                    // A source splice can change Markdown delimiters at the edited boundary.
                }
            }
            throw new Error('Эту правку можно сохранить в исходном MDX');
        },
    };

    return session;
}
