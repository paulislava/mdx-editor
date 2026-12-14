/* eslint @typescript-eslint/no-use-before-define: ["error", { "functions": false }] */
// MDX projection and serialization use mutually recursive functions.
import { getSchema, type JSONContent } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';

import { componentAttributes, componentDescription } from '../../utils/componentManifest';
import { createFragmentReference, standaloneFragmentReference } from '../../utils/fragmentMarker';
import type { Fragment, MdxComponents } from '../Editor/Editor.types';

import { visualExtensions } from './extensions';
import { serializeVisualDocument } from './serialize';
import { openingTagEnd } from './attributeSource';

const loadVisualParser = () => import('@paulislava/mdx-editor-frontend/visual-parser');
export type VisualMdxNode = ReturnType<Awaited<ReturnType<typeof loadVisualParser>>['parseVisualMdx']>;

export type VisualSession = {
    content: JSONContent;
    serialize(doc: JSONContent): string;
    projectDiagnosticSource(source: string): { doc: ProseMirrorNode; blocks: ReadonlyMap<number, SourceRange> };
    createComponent(name: string, withChildren: boolean, inline?: boolean): JSONContent;
    createFragment(documentId: string): JSONContent;
    attributeRows(opening: string): AttributeRow[];
    attributeAnchor(sourceId: number, doc?: JSONContent): { source: string; offset: number } | undefined;
    acceptAttributeEdit(sourceId: number, opening: string, doc: JSONContent, expectedSource: string): void;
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

type AttributeRow = { name: string; value: string | boolean };
type JsxAttribute = {
    type?: string;
    name?: string;
    value?:
        | string
        | null
        | {
              value?: string;
              data?: { estree?: { body?: { expression?: { type: string; value?: unknown } }[] } };
          };
    position?: { start: { offset?: number }; end: { offset?: number } };
};

function literalAttribute(value: JsxAttribute['value']): unknown {
    if (value === null) return true;

    if (!value || typeof value === 'string') return value;
    const expression = value.data?.estree?.body?.[0]?.expression;

    if (expression?.type === 'Literal') return expression.value;

    // Signed numbers are unary expressions in ESTree.
    const text = value.value?.trim();

    return text && /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(text) ? Number(text) : undefined;
}

function attributeRowsFromNode(source: string, node: VisualMdxNode, components?: MdxComponents | null): AttributeRow[] {
    const attributes = componentAttributes(components?.[node.name ?? '']);

    return ((node.attributes ?? []) as JsxAttribute[]).flatMap((attribute) => {
        const start = attribute.position?.start.offset;
        const end = attribute.position?.end.offset;

        if (start == null || end == null) return [];
        const raw = source.slice(start, end);

        if (attribute.type === 'mdxJsxExpressionAttribute') return [{ name: '...', value: raw }];

        if (!attribute.name) return [];
        const rest = raw.slice(attribute.name.length).trim();
        const definition = attributes.find(({ name }) => name === attribute.name);
        const label = definition?.description?.trim();
        const literal = literalAttribute(attribute.value);
        const description = definition?.valueDescriptions?.find(({ value }) => value === literal)?.description?.trim();

        return [
            {
                name: label || attribute.name,
                value:
                    typeof literal === 'boolean'
                        ? literal
                        : description ??
                          (typeof literal === 'string' || typeof literal === 'number'
                              ? String(literal)
                              : rest.slice(1).trim()),
            },
        ];
    });
}

type Mark = NonNullable<JSONContent['marks']>[number];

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

        if (insideAnchor && node.type === 'link') nestedLinks.add(node);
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

        if (ast.name !== 'img' || ast.children?.length || !raw(ast).endsWith('/>')) return undefined;
        const attrs = ast.attributes as ({ type: string; name?: string; value?: unknown } & {
            position?: VisualMdxNode['position'];
        })[];

        if (attrs.some((item) => item.type !== 'mdxJsxAttribute')) return undefined;
        const staticAttribute = (name: string) => {
            const attr = attrs.find((item) => item.name === name);

            return typeof attr?.value === 'string' ? attr.value : null;
        };
        const src = staticAttribute('src');

        if (!src) return undefined;

        return remember(ast, {
            type: 'image',
            attrs: { src, alt: staticAttribute('alt') ?? '', title: staticAttribute('title'), raw: raw(ast) },
        });
    }

    function remember(ast: VisualMdxNode, node: JSONContent): JSONContent {
        const sourceId = blocks.size + 1;
        blocks.set(sourceId, { ...range(ast), ast });

        return { ...node, attrs: { ...node.attrs, sourceId } };
    }

    function opaque(ast: VisualMdxNode, isInline: boolean, label: string): JSONContent {
        return remember(ast, { type: isInline ? 'mdxInline' : 'mdxBlock', attrs: { raw: raw(ast), label } });
    }

    function component(ast: VisualMdxNode, isInline: boolean): JSONContent {
        const { start, end } = range(ast);
        const lastAttr = ast.attributes?.[ast.attributes.length - 1];
        const openingEnd = openingTagEnd(
            source,
            start,
            lastAttr ? range(lastAttr).end : start + (ast.name?.length ?? 0) + 1,
        );

        if (openingEnd <= start || openingEnd > end) return unsupported(ast.type);
        const opening = source.slice(start, openingEnd);

        const displayLabel = componentDescription(components?.[ast.name ?? '']);
        const attributeRows = attributeRowsFromNode(source, ast, components);

        if (opening.endsWith('/>')) {
            return remember(ast, {
                type: isInline ? 'mdxInline' : 'mdxBlock',
                attrs: {
                    raw: raw(ast),
                    label: ast.name ?? '…',
                    displayLabel,
                    componentCard: true,
                    attributeRows,
                },
            });
        }
        const closingStart = source.lastIndexOf('</', end - 1);

        if (closingStart < openingEnd) return unsupported(ast.type);

        const componentCard = !ast.children?.length;

        return remember(ast, {
            type: isInline ? 'mdxInlineComponent' : 'mdxComponent',
            attrs: {
                name: ast.name,
                opening,
                closing: source.slice(closingStart, end),
                displayLabel,
                componentCard,
                attributeRows: componentCard ? attributeRows : [],
            },
            content: isInline ? phrasing(ast.children) : blockChildren(ast.children, !ast.children?.length, true),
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
            case 'mdxJsxTextElement':
                if (jsxMarks[ast.name] && !ast.attributes?.length) {
                    return (ast.children ?? []).flatMap((child) =>
                        inline(child, addMark(marks, { type: jsxMarks[ast.name] })),
                    );
                }

                if (ast.name === 'br' && !ast.attributes?.length && raw(ast).endsWith('/>')) {
                    return marked({ type: 'hardBreak' });
                }

                return marked(image(ast) ?? component(ast, true));
            case 'mdxTextExpression':
                return marked(
                    opaque(ast, true, ast.value?.trim().startsWith('/*') ? 'Комментарий MDX' : 'Выражение MDX'),
                );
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
                content.push(block(first));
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
            case 'paragraph':
                return rememberBlock('paragraph', undefined, phrasing(ast.children));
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
                const picture = image(ast);

                return picture ? rememberBlock('paragraph', undefined, [picture]) : component(ast, false);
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

                return opaque(ast, false, ast.value?.trim().startsWith('/*') ? 'Комментарий MDX' : 'Выражение MDX');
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

    return { type: 'doc', content: blockChildren(root.children, !root.children?.length, true) };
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
    delete attrs.attributeRows;
    delete attrs.displayLabel;
    delete attrs.componentCard;

    return [[node.type, attrs, descendants]];
}

function checkFormatting(node: JSONContent, inJsxLink = false, inHeading = false) {
    if (
        node.marks?.some(
            (mark) => (mark.type === 'link' && inJsxLink) || (mark.type === 'code' && node.type !== 'text'),
        ) ||
        (node.type === 'mdxHeadingAnnotation' && !inHeading)
    ) {
        throw new Error('Этот элемент можно изменить в исходном MDX');
    }
    const jsxLink = node.attrs?.name === 'a' && (node.type === 'mdxComponent' || node.type === 'mdxInlineComponent');
    (node.content ?? []).forEach((child) => checkFormatting(child, inJsxLink || jsxLink, node.type === 'heading'));
}

function semanticDocument(node: JSONContent): JSONContent {
    const attrs = { ...node.attrs };
    delete attrs.sourceId;
    delete attrs.spread;
    delete attrs.attributeRows;
    delete attrs.displayLabel;
    delete attrs.componentCard;
    const marks = node.marks
        ?.filter((mark) => mark.type !== 'mdxSource')
        .map((mark) =>
            mark.type === 'link'
                ? { type: 'link', attrs: { href: mark.attrs?.href, title: mark.attrs?.title ?? null } }
                : mark,
        );
    const content: JSONContent[] = [];
    const nonemptyChildren = node.content?.filter((child) => child.type !== 'paragraph' || child.content?.length);
    for (const child of nonemptyChildren ?? []) {
        const next = semanticDocument(child);
        const last = content[content.length - 1];

        if (
            last?.type === 'text' &&
            next.type === 'text' &&
            JSON.stringify(last.marks) === JSON.stringify(next.marks)
        ) {
            last.text += next.text;
        } else content.push(next);
    }

    return {
        type: node.type,
        attrs: Object.keys(attrs).length ? attrs : undefined,
        marks: marks?.length ? marks : undefined,
        text: node.text?.replace(/\r\n?/g, '\n'),
        content: content.length ? content : undefined,
    };
}

const schema = getSchema(visualExtensions);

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
    const original = schema.nodeFromJSON(projection(context, root));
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
                    /^\{\s*\/\*(?:(?!\*\/)[\s\S])*\*\/\s*\}$/u.test(raw));

            if (node.type === 'mdxFragment' || comment) removableOriginalIds.add(node.attrs.sourceId);
        }
        node.content?.forEach(rememberOriginal);
    }
    rememberOriginal(content);
    const approvedOpenings = new Map<number, Set<string>>();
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
    let inspected: { source: string; doc: ProseMirrorNode; blocks: Map<number, SourceBlock> } = {
        source,
        doc: original,
        blocks: context.blocks,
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

        return { source: current, doc, blocks: location.blocks };
    };
    const canonicalAttributes = (node: JSONContent) => {
        const id = node.attrs?.sourceId;
        const previous = context.blocks.get(id)?.original?.attrs ?? newComponents.get(id)?.attrs;

        if (!previous) return node.attrs;
        const field = typeof previous.opening === 'string' ? 'opening' : 'raw';
        const next = node.attrs?.[field];
        const attrs = { ...node.attrs, attributeRows: previous.attributeRows, displayLabel: previous.displayLabel };

        return approvedOpenings.get(id)?.has(next) ? { ...attrs, [field]: previous[field] } : attrs;
    };
    const session: VisualSession = {
        content: original.toJSON(),
        projectDiagnosticSource: reproject,
        attributeRows(opening) {
            try {
                const name = /^<([A-Za-z][\w.:-]*)/.exec(opening)?.[1];

                if (!name) return [];
                const sample = opening + (/\/\s*>$/.test(opening) ? '' : `</${name}>`);
                const root = parse(sample);
                const find = (node: VisualMdxNode): VisualMdxNode | undefined =>
                    node.name === name ? node : node.children?.map(find).find(Boolean);
                const node = find(root);

                return node ? attributeRowsFromNode(sample, node, components) : [];
            } catch {
                return [];
            }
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
            const displayLabel = componentDescription(components?.[name]);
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
                          attributeRows: [],
                      },
                  };
            const normalized = schema.nodeFromJSON(component).toJSON();
            newComponents.set(sourceId, normalized);

            return schema.nodeFromJSON(component).toJSON();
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
        acceptAttributeEdit(sourceId, opening, doc, expectedSource) {
            if (!newComponents.has(sourceId) && !session.attributeAnchor(sourceId)) {
                throw new Error('Компонент больше недоступен.');
            }
            const approved = approvedOpenings.get(sourceId) ?? new Set<string>();
            const alreadyApproved = approved.has(opening);
            approved.add(opening);
            approvedOpenings.set(sourceId, approved);
            try {
                if (session.serialize(doc) !== expectedSource) {
                    throw new Error('Не удалось сохранить границы открывающего тега.');
                }
            } catch (error) {
                if (!alreadyApproved) approved.delete(opening);
                throw error;
            }
        },
        serialize(doc) {
            const edited = schema.nodeFromJSON(doc);
            edited.check();

            if (edited.eq(original)) return source;
            const json: JSONContent = edited.toJSON();
            checkFormatting(json);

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
                    content,
                    undefined,
                    undefined,
                    (node) => removableOriginalIds.has(node.attrs?.sourceId) && !presentIds.has(node.attrs.sourceId),
                ),
            );

            if (JSON.stringify(protectedStructure(json, canonicalAttributes, isNew)) !== protectedOriginal) {
                throw new Error('Компоненты, выражения и комментарии можно изменить в исходном MDX');
            }
            const expected = JSON.stringify(semanticDocument(json));
            let expectedWithExpandedFragments: string | undefined;
            for (const mode of ['preserve', 'markdown', 'jsx'] as const) {
                const result = serializeVisualDocument(context, content, json, mode);
                try {
                    const candidate = reproject(result);

                    const next: JSONContent = candidate.doc.toJSON();
                    const matches =
                        JSON.stringify(semanticDocument(next)) === expected ||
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
