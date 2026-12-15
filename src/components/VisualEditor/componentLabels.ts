import type { Node } from '@tiptap/pm/model';
import type { Transform } from '@tiptap/pm/transform';

import { readFragmentReference } from '../../utils/fragmentMarker';

const mdxComment = /^\{\s*\/\*((?:(?!\*\/)[\s\S])*)\*\/\s*\}$/u;

export function mdxCommentBody(raw: string) {
    return mdxComment.exec(raw)?.[1];
}

function labelFromComment(parent: Node, index: number) {
    for (let previous = index - 1; previous >= 0; previous -= 1) {
        const sibling = parent.child(previous);
        const emptyText = sibling.isText && !sibling.text?.trim();
        const emptyParagraph = sibling.type.name === 'paragraph' && !sibling.content.size;

        if (!emptyText && !emptyParagraph) {
            const { raw, componentCard } = sibling.attrs;
            const mdxAtom = sibling.type.name === 'mdxInline' || sibling.type.name === 'mdxBlock';

            if (mdxAtom && !componentCard && typeof raw === 'string' && !readFragmentReference(raw)) {
                return mdxCommentBody(raw)?.trim().replace(/\s+/gu, ' ') || null;
            }

            return null;
        }
    }

    return null;
}

export function updateComponentCommentLabels(transform: Transform) {
    transform.doc.descendants((node, position, parent, index) => {
        const isComponent =
            node.type.name === 'mdxInlineComponent' ||
            node.type.name === 'mdxComponent' ||
            (node.attrs.componentCard && ['mdxInline', 'mdxBlock'].includes(node.type.name));

        if (!isComponent || !parent) return;
        const label = labelFromComment(parent, index);

        if (node.attrs.commentLabel !== label) transform.setNodeAttribute(position, 'commentLabel', label);
    });
}
