import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import styled from 'styled-components';

const Surface = styled.dialog<{ $wide?: boolean }>`
    position: fixed;
    top: 50%;
    left: 50%;
    right: auto;
    bottom: auto;
    width: min(${({ $wide }) => ($wide ? '720px' : '460px')}, calc(100vw - 32px));
    height: fit-content;
    max-height: calc(100vh - 32px);
    margin: 0;
    transform: translate(-50%, -50%);
    padding: 24px;
    color: ${({ theme }) => theme.colors?.neutral800 || '#232337'};
    background: ${({ theme }) => theme.colors?.neutral0 || '#fff'};
    border: 1px solid ${({ theme }) => theme.colors?.neutral300 || '#c0c0cf'};
    border-radius: 8px;
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.25);
    overflow-wrap: anywhere;

    &::backdrop {
        background: rgba(0, 0, 0, 0.55);
    }

    > h2 {
        font-size: 18px;
        font-weight: bold;
        margin: 0 0 12px;
    }

    > p {
        margin: 0 0 20px;
        font-size: 14px;
        line-height: 1.5;
        white-space: pre-wrap;
    }

    > [data-mdx-dialog-close] {
        display: block;
        min-height: 36px;
        margin-inline-start: auto;
        padding: 7px 14px;
        color: inherit;
        background: ${({ theme }) => theme.colors?.neutral100 || '#f6f6f9'};
        border: 1px solid ${({ theme }) => theme.colors?.neutral300 || '#c0c0cf'};
        border-radius: 4px;
        cursor: pointer;
    }
`;

type Props = {
    title: string;
    message?: string;
    children?: React.ReactNode;
    compact?: boolean;
    onClose(): void;
};

export function EditorDialog({ title, message, children, compact, onClose }: Props) {
    const ref = useRef<HTMLDialogElement>(null);
    const labelId = useId();
    const descriptionId = useId();

    useEffect(() => {
        const dialog = ref.current;

        if (!dialog || dialog.open) return;

        if (dialog.showModal) dialog.showModal();
        else dialog.open = true;
    }, []);

    return createPortal(
        <Surface
            ref={ref}
            $wide={Boolean(children) && !compact}
            aria-modal="true"
            aria-labelledby={labelId}
            aria-describedby={message ? descriptionId : undefined}
            onCancel={(event) => {
                event.preventDefault();
                onClose();
            }}
        >
            <h2 id={labelId}>{title}</h2>
            {message && <p id={descriptionId}>{message}</p>}
            {children || (
                <button type="button" data-mdx-dialog-close="" onClick={onClose}>
                    Закрыть
                </button>
            )}
        </Surface>,
        document.body,
    );
}

export function EditorErrorDialog({
    closeButton,
    ...props
}: Omit<Props, 'children'> & { closeButton?: React.ReactNode }) {
    return <EditorDialog {...props}>{closeButton}</EditorDialog>;
}
