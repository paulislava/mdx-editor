import type { Node, ResolvedPos } from '@tiptap/pm/model';
import type { Transform } from '@tiptap/pm/transform';

import { readFragmentReference } from '../../utils/fragmentMarker';

const mdxComment = /^\{\s*\/\*((?:(?!\*\/)[\s\S])*)\*\/\s*\}$/u;

export function mdxCommentBody(raw: string) {
    return mdxComment.exec(raw)?.[1];
}

export function supportsInlineCard(name: string | null | undefined, raw: string) {
    return (name === 'img' || name === 'ResponsiveStyle') && !/[\r\n]/.test(raw) && /\/\s*>$/.test(raw);
}

function findLabelComment(parent: Node, index: number, position: number) {
    let end = position;
    for (let previous = index - 1; previous >= 0; previous -= 1) {
        const sibling = parent.child(previous);
        const start = end - sibling.nodeSize;
        const emptyText = sibling.isText && !sibling.text?.trim();
        const emptyParagraph = sibling.type.name === 'paragraph' && !sibling.content.size;

        if (!emptyText && !emptyParagraph) {
            const { raw, componentCard, commentSeparated } = sibling.attrs;
            const mdxAtom = sibling.type.name === 'mdxInline' || sibling.type.name === 'mdxBlock';

            if (
                mdxAtom &&
                !componentCard &&
                !commentSeparated &&
                typeof raw === 'string' &&
                !readFragmentReference(raw)
            ) {
                const label = mdxCommentBody(raw)?.trim().replace(/\s+/gu, ' ');

                return label ? { start, end, label } : undefined;
            }

            return undefined;
        }
        end = start;
    }

    return undefined;
}

export function findComponentLabelComment(position: ResolvedPos) {
    const comment = findLabelComment(position.parent, position.index(), position.pos);

    if (comment) return comment;

    const card = position.nodeAfter;

    if (!position.depth || position.parent.type.name !== 'paragraph' || !card) return undefined;
    const pairedComponent = card.type.name === 'mdxInlineComponent' && position.parent.childCount === 1;
    const inlineCard =
        card.type.name === 'mdxInline' &&
        card.attrs.componentCard &&
        supportsInlineCard(card.attrs.label, card.attrs.raw);

    if (!pairedComponent && !inlineCard) return undefined;

    for (let index = 0; index < position.index(); index += 1) {
        if (!position.parent.child(index).isText) return undefined;
    }

    // The preceding block comment still labels the card when text is inserted to its left.
    return findLabelComment(position.node(-1), position.index(-1), position.before());
}

type LabelComment = NonNullable<ReturnType<typeof findLabelComment>>;

export function visitComponentCommentLabels(
    doc: Node,
    visit: (node: Node, position: number, comment?: LabelComment) => void,
) {
    doc.descendants((node, position, parent) => {
        const isComponent =
            node.type.name === 'mdxInlineComponent' ||
            node.type.name === 'mdxComponent' ||
            (node.attrs.componentCard && ['mdxInline', 'mdxBlock'].includes(node.type.name));

        if (!isComponent || !parent) return;
        visit(node, position, findComponentLabelComment(doc.resolve(position)));
    });
}

export function updateComponentCommentLabels(transform: Transform) {
    visitComponentCommentLabels(transform.doc, (node, position, comment) => {
        const label = comment?.label ?? null;

        if (node.attrs.commentLabel !== label) transform.setNodeAttribute(position, 'commentLabel', label);
    });
}
