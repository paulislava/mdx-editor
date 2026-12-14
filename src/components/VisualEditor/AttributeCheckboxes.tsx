import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/react';

import type { AttributeControls } from '../Editor/Editor.types';

const selector = '[data-mdx-boolean]';

export function AttributeCheckboxes({
    editor,
    renderCheckbox,
}: {
    editor: Editor;
    renderCheckbox: NonNullable<AttributeControls['checkbox']>;
}) {
    const [targets, setTargets] = useState<HTMLElement[]>([]);

    useEffect(() => {
        const { dom } = editor.view;
        const refresh = () => {
            const next = Array.from(dom.querySelectorAll<HTMLElement>(selector));
            setTargets((current) =>
                current.length === next.length && current.every((target, index) => target === next[index])
                    ? current
                    : next,
            );
        };
        const observer = new MutationObserver((mutations) => {
            if (
                mutations.some(({ addedNodes, removedNodes }) =>
                    Array.from(addedNodes)
                        .concat(Array.from(removedNodes))
                        .some(
                            (node) =>
                                node instanceof Element && (node.matches(selector) || node.querySelector(selector)),
                        ),
                )
            ) {
                refresh();
            }
        });

        let active = true;
        observer.observe(dom, { childList: true, subtree: true });
        queueMicrotask(() => {
            if (active) refresh();
        });

        return () => {
            active = false;
            observer.disconnect();
        };
    }, [editor]);

    return targets.map((target, index) =>
        createPortal(
            renderCheckbox({
                checked: target.dataset.mdxBoolean === 'true',
                disabled: true,
                label: target.dataset.mdxBooleanLabel ?? '',
            }),
            target,
            index.toString(),
        ),
    );
}
