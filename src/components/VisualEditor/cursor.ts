import type { Node as ProseMirrorNode } from '@tiptap/pm/model';

import type { SourceSpan, VisualSession } from './model';

export type SourceCursor = { source: string; position: number };

type DocumentProjection = ReturnType<VisualSession['projectDiagnosticSource']>;
type CursorRange = { sourceStart: number; sourceEnd: number; visualStart: number; visualEnd: number };

type TextLeaf = { ast: SourceSpan['ast']; start: number; end: number };

function textLeaves(ast: SourceSpan['ast']): TextLeaf[] {
    const start = ast.position?.start.offset;
    const end = ast.position?.end.offset;

    if (start !== undefined && end !== undefined && ['text', 'inlineCode', 'mdxTextExpression'].includes(ast.type)) {
        return [{ ast, start, end }];
    }

    return (ast.children ?? []).flatMap(textLeaves);
}

function literalRanges(raw: string, text: string, sourceStart: number, visualStart: number): CursorRange[] {
    const offset = raw.indexOf(text);

    return offset < 0
        ? []
        : [
              {
                  sourceStart: sourceStart + offset,
                  sourceEnd: sourceStart + offset + text.length,
                  visualStart,
                  visualEnd: visualStart + text.length,
              },
          ];
}

function textRanges(
    raw: string,
    text: string,
    sourceStart: number,
    visualStart: number,
    decodeReference: VisualSession['decodeTextReference'],
) {
    if (raw === text) return literalRanges(raw, text, sourceStart, visualStart);
    const tokens = /\\[!-/:-@[-`{-~]|&(?:#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g;
    const ranges: CursorRange[] = [];
    let sourceOffset = 0;
    let visualOffset = 0;

    function append(until: number, content: string) {
        if (until === sourceOffset) return;
        ranges.push({
            sourceStart: sourceStart + sourceOffset,
            sourceEnd: sourceStart + until,
            visualStart: visualStart + visualOffset,
            visualEnd: visualStart + visualOffset + content.length,
        });
        sourceOffset = until;
        visualOffset += content.length;
    }

    let token = tokens.exec(raw);

    while (token) {
        const literal = raw.slice(sourceOffset, token.index);
        const spelling = token[0];
        const decoded = spelling.startsWith('\\') ? spelling[1] : decodeReference(spelling);

        if (!text.startsWith(literal + decoded, visualOffset)) return [];

        append(token.index, literal);
        append(tokens.lastIndex, decoded);
        token = tokens.exec(raw);
    }

    const ending = raw.slice(sourceOffset);

    if (ending !== text.slice(visualOffset)) return [];
    append(raw.length, ending);

    return ranges;
}

function leafRanges(leaf: TextLeaf, source: string, from: number, text: string, pos: number, session: VisualSession) {
    const start = Math.max(from, leaf.start);
    const raw = source.slice(start, leaf.end);

    if (leaf.ast.type === 'inlineCode') {
        const opening = raw.match(/^`+/)?.[0].length ?? 0;

        return literalRanges(raw.slice(opening, raw.length - opening), text, start + opening, pos);
    }

    if (leaf.ast.type === 'mdxTextExpression') {
        return literalRanges(raw.slice(1, -1), text, start + 1, pos);
    }

    return textRanges(raw, text, start, pos, session.decodeTextReference);
}

function codeRanges(raw: string, text: string, sourceStart: number, visualStart: number) {
    const opening = raw.match(/^[ \t]*(?:`{3,}|~{3,})[^\r\n]*(?:\r\n|\n|\r)/)?.[0].length ?? 0;
    const ending = /(\r\n|\n|\r)/;
    const sourceLines = raw.slice(opening).split(ending);
    const visualLines = text.split(ending);
    const ranges: CursorRange[] = [];
    let sourceOffset = sourceStart + opening;
    let visualOffset = visualStart;

    for (let index = 0; index < visualLines.length && index < sourceLines.length; index += 1) {
        const original = sourceLines[index];
        const visible = visualLines[index];
        // Parsed code strips indentation, but retains the contents and order of each line.
        const indentation = index % 2 === 0 ? original.length - visible.length : 0;

        if (index % 2 === 0 ? original.endsWith(visible) : original && visible) {
            ranges.push({
                sourceStart: sourceOffset + indentation,
                sourceEnd: sourceOffset + original.length,
                visualStart: visualOffset,
                visualEnd: visualOffset + visible.length,
            });
        }

        sourceOffset += original.length;
        visualOffset += visible.length;
    }

    return ranges;
}

function sourceRanges({ doc, source, blocks, spans }: DocumentProjection, session: VisualSession) {
    const ranges: CursorRange[] = [];
    const starts = new Map<number, number>();
    const leaves = new Map<number, TextLeaf[]>();
    doc.descendants((node, pos, parent) => {
        if (!node.isText) return;
        const mark = node.marks.find(({ type }) => type.name === 'mdxSource');
        const id = mark?.attrs.id;
        const span = spans.get(id);

        if (span) {
            const candidates = leaves.get(id) ?? textLeaves(span.ast);

            leaves.set(id, candidates);
            const start = starts.get(id) ?? span.start;
            const match = candidates
                .filter((leaf) => leaf.end > start)
                .map((leaf) => leafRanges(leaf, source, start, node.text, pos, session))
                .find((mapped) => mapped.length);

            if (match) {
                starts.set(id, match.at(-1).sourceEnd);
                ranges.push(...match);
            }
        } else if (parent?.type.name === 'codeBlock') {
            const block = blocks.get(parent.attrs.sourceId);

            if (!block) return;
            ranges.push(...codeRanges(source.slice(block.start, block.end), node.text, block.start, pos));
        }
    });

    return ranges;
}

function translate(ranges: CursorRange[], offset: number, from: 'source' | 'visual') {
    const ordered = ranges.map(({ sourceStart, sourceEnd, visualStart, visualEnd }) =>
        from === 'source'
            ? { start: sourceStart, end: sourceEnd, targetStart: visualStart, targetEnd: visualEnd }
            : { start: visualStart, end: visualEnd, targetStart: sourceStart, targetEnd: sourceEnd },
    );
    const within = ordered.find(({ start, end }) => start <= offset && offset <= end);

    if (within) {
        const { start, end, targetStart, targetEnd } = within;

        return targetStart + Math.round(((offset - start) / Math.max(1, end - start)) * (targetEnd - targetStart));
    }

    const next = ordered.find(({ start }) => start > offset);
    const previous = ordered.reverse().find(({ end }) => end < offset);

    if (previous && (!next || offset - previous.end <= next.start - offset)) return previous.targetEnd;

    return next?.targetStart;
}

function textblocks(doc: ProseMirrorNode) {
    const blocks: { node: ProseMirrorNode; start: number }[] = [];
    doc.descendants((node, pos) => {
        if (node.isTextblock && node.content.size) blocks.push({ node, start: pos + 1 });

        return !node.isTextblock;
    });

    return blocks;
}

function correspondingPosition(from: ProseMirrorNode, to: ProseMirrorNode, position: number) {
    if (from.eq(to)) return position;
    const blocks = textblocks(from);
    const index = blocks.findIndex(({ node, start }) => start <= position && position <= start + node.content.size);
    const previous = blocks[index];
    const next = textblocks(to)[index];

    if (previous && next && previous.node.textContent === next.node.textContent) {
        return next.start + Math.min(position - previous.start, next.node.content.size);
    }

    return undefined;
}

export function projectVisualCursor(session: VisualSession, doc: ProseMirrorNode, cursor: SourceCursor) {
    try {
        const projection = session.projectDiagnosticSource(cursor.source);
        const position = translate(sourceRanges(projection, session), cursor.position, 'source');

        return position === undefined ? undefined : correspondingPosition(projection.doc, doc, position);
    } catch {
        return undefined;
    }
}

export function projectSourceCursor(session: VisualSession, doc: ProseMirrorNode, source: string, position: number) {
    try {
        const projection = session.projectDiagnosticSource(source);
        const equivalent = correspondingPosition(doc, projection.doc, position);
        const offset =
            equivalent === undefined ? undefined : translate(sourceRanges(projection, session), equivalent, 'visual');

        return offset === undefined ? undefined : { source, position: offset };
    } catch {
        return undefined;
    }
}
