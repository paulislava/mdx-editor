import { Extension, type Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, PluginKey, Selection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

import type { MdxRenderError } from '../Editor/Editor.types';

import type { SourceRange } from './model';

export type ProjectedDiagnosticSource = {
    doc: ProseMirrorNode;
    blocks: ReadonlyMap<number, SourceRange>;
};

export type VisualDiagnosticTarget = {
    error: MdxRenderError;
    line?: number;
    column?: number;
    from?: number;
    to?: number;
};

type Point = { line?: number; column?: number; offset?: number };
type NodePosition = { node: ProseMirrorNode; pos: number };
type VisualSourceRange = SourceRange & { from: number; to: number };

function structuralChildren({ node, pos }: NodePosition): NodePosition[] {
    const children: NodePosition[] = [];
    node.forEach((child, offset) => {
        // Serialization normalizes text marks and drops empty paragraphs.
        if (!child.isText && (child.type.name !== 'paragraph' || child.childCount)) {
            children.push({ node: child, pos: pos + 1 + offset });
        }
    });

    return children;
}

function collectVisualRanges(projection: ProjectedDiagnosticSource, liveDoc: ProseMirrorNode) {
    const ranges: VisualSourceRange[] = [];
    function match(projected: NodePosition, live: NodePosition): boolean {
        const first = projected.node;
        const second = live.node;

        if (first.type.name !== second.type.name) return false;

        if (first.attrs.raw !== second.attrs.raw || first.attrs.opening !== second.attrs.opening) return false;
        const projectedChildren = structuralChildren(projected);
        const liveChildren = structuralChildren(live);

        if (projectedChildren.length !== liveChildren.length) return false;

        if (!projectedChildren.every((child, index) => match(child, liveChildren[index]))) return false;
        const source = projection.blocks.get(first.attrs.sourceId);

        // Children precede parents so the innermost owner wins.
        if (source) ranges.push({ ...source, from: live.pos, to: live.pos + second.nodeSize });

        return true;
    }

    return match({ node: projection.doc, pos: -1 }, { node: liveDoc, pos: -1 }) ? ranges : [];
}

const positiveInteger = (value?: number) => Number.isInteger(value) && value > 0;

function createOffsetReader(source: string) {
    const lines: SourceRange[] = [];
    const lineEnding = /\r\n|\n|\r/g;
    let start = 0;
    for (let ending = lineEnding.exec(source); ending; ending = lineEnding.exec(source)) {
        lines.push({ start, end: ending.index });
        start = lineEnding.lastIndex;
    }
    lines.push({ start, end: source.length });

    return (point?: Point) => {
        if (!point) return undefined;

        if (point.line !== undefined && point.column !== undefined) {
            if (!positiveInteger(point.line) || !positiveInteger(point.column)) return undefined;
            const line = lines[point.line - 1];
            const offset = line && line.start + point.column - 1;

            return line && offset <= line.end ? offset : undefined;
        }

        return Number.isInteger(point.offset) && point.offset >= 0 && point.offset <= source.length
            ? point.offset
            : undefined;
    };
}

export function resolveVisualDiagnosticTargets(
    source: string,
    errors: readonly MdxRenderError[],
    projected: ProjectedDiagnosticSource | undefined,
    liveDoc: ProseMirrorNode,
): VisualDiagnosticTarget[] {
    if (!errors.length) return [];
    const ranges = projected ? collectVisualRanges(projected, liveDoc) : [];
    const readOffset = createOffsetReader(source);

    return errors.map((error) => {
        const { place } = error;
        const span = place && typeof place === 'object' && 'start' in place ? place : undefined;
        const point: Point | undefined =
            span?.start ?? (place && typeof place === 'object' && 'line' in place ? place : undefined);
        const line = point?.line ?? error.line;
        const column = point?.column ?? error.column;
        const target = {
            error,
            line: positiveInteger(line) ? line : undefined,
            column: positiveInteger(column) ? column : undefined,
        };
        const start = readOffset({ line, column, offset: point?.offset });
        const end = span?.end ? readOffset(span.end) : start;

        if (start === undefined || end === undefined || end < start) return target;

        if (error.ruleId === 'missing-component') {
            const name = /^<([A-Z][\w.:-]*)(?=[\s/>])/u.exec(source.slice(start))?.[1];

            if (!name || !error.message?.includes(`"${name}"`)) return target;
        }
        const range = ranges.find(
            (candidate) => candidate.start <= start && start < candidate.end && end <= candidate.end,
        );

        return range ? { ...target, from: range.from, to: range.to } : target;
    });
}

const diagnosticKey = new PluginKey<DecorationSet>('mdxVisualDiagnostics');

export const visualDiagnosticsExtension = Extension.create({
    name: 'mdxVisualDiagnostics',
    addProseMirrorPlugins: () => [
        new Plugin({
            key: diagnosticKey,
            state: {
                init: () => DecorationSet.empty,
                apply: (transaction, previous) => {
                    const next: DecorationSet | undefined = transaction.getMeta(diagnosticKey);

                    if (next) return next;

                    if (!transaction.docChanged || previous === DecorationSet.empty) return previous;

                    const mapped = previous.map(transaction.mapping, transaction.doc);
                    const replaced = mapped.find().filter(({ from, spec }) => {
                        const after = transaction.doc.nodeAt(from);

                        return !after || !after.hasMarkup(spec.type, spec.attrs, spec.marks);
                    });

                    return mapped.remove(replaced);
                },
            },
            props: { decorations: (state) => diagnosticKey.getState(state) },
        }),
    ],
});

type Severity = NonNullable<MdxRenderError['type']>;
const priority: Record<Severity, number> = { hint: 0, warning: 1, error: 2 };

export function setVisualDiagnostics(editor: Editor, targets: readonly VisualDiagnosticTarget[]) {
    const { state, view } = editor;
    const decorationsByPosition = new Map<
        number,
        { to: number; severity: Severity; node: ProseMirrorNode; messages: Set<string> }
    >();
    targets.forEach(({ error, from, to }) => {
        if (from === undefined || to === undefined) return;
        const node = state.doc.nodeAt(from);

        if (!node || from + node.nodeSize !== to) return;
        const severity = error.type ?? 'error';
        const previous = decorationsByPosition.get(from);
        const messages = previous?.messages ?? new Set<string>();

        if (node.attrs.componentCard) messages.add(error.message || error.reason || 'Ошибка MDX');
        decorationsByPosition.set(from, {
            to,
            severity: previous && priority[previous.severity] > priority[severity] ? previous.severity : severity,
            node,
            messages,
        });
    });
    const decorations = Array.from(decorationsByPosition, ([from, { to, severity, node, messages }]) => {
        const title = Array.from(messages).join('\n');

        return Decoration.node(
            from,
            to,
            { 'data-mdx-diagnostic': severity, ...(title && { title }) },
            { type: node.type, attrs: node.attrs, marks: node.marks, severity, title },
        );
    });
    const previous = diagnosticKey.getState(state)?.find() ?? [];
    const unchanged =
        previous.length === decorations.length &&
        previous.every(({ from, to, spec }) => {
            const next = decorationsByPosition.get(from);

            return (
                next?.to === to &&
                next.severity === spec.severity &&
                Array.from(next.messages).join('\n') === spec.title
            );
        });

    if (unchanged) return;
    const next = DecorationSet.create(state.doc, decorations);
    // StarterKit's TrailingNode must not append a paragraph on a display-only transaction.
    view.dispatch(
        state.tr.setMeta(diagnosticKey, next).setMeta('skipTrailingNode', true).setMeta('addToHistory', false),
    );
}

export function revealVisualDiagnostic(editor: Editor, { from, to }: VisualDiagnosticTarget) {
    if (from === undefined || to === undefined) return;
    const { view } = editor;
    const active = diagnosticKey
        .getState(view.state)
        ?.find(from, to)
        .some((item) => item.from === from && item.to === to);

    if (!active) return;
    const element = view.nodeDOM(from);

    if (!(element instanceof HTMLElement)) return;
    for (let parent = element.parentElement; parent && parent !== view.dom; parent = parent.parentElement) {
        if (parent.matches('[data-mdx-component-content][hidden]')) {
            const label = parent.parentElement?.querySelector<HTMLButtonElement>(
                ':scope > [data-mdx-component-header] > button[data-mdx-component-label]',
            );

            label?.click();
        }
    }
    const { state } = view;
    const node = state.doc.nodeAt(from);
    const selection =
        node?.isAtom && NodeSelection.isSelectable(node)
            ? NodeSelection.create(state.doc, from)
            : Selection.near(state.doc.resolve(from + 1));
    view.dispatch(state.tr.setSelection(selection).setMeta('skipTrailingNode', true).setMeta('addToHistory', false));
    element.scrollIntoView?.({ block: 'nearest' });
}
