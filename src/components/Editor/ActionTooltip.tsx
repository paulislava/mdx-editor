import React, { cloneElement, ReactElement, useId } from 'react';
import styled from 'styled-components';

const Anchor = styled.span`
    position: relative;
    display: inline-flex;

    &:hover > [role='tooltip'],
    & > :focus-visible + [role='tooltip'] {
        visibility: visible;
        opacity: 1;
    }

    body:has([data-mdx-action-tooltip]:hover) &:not(:hover) > :focus-visible + [role='tooltip'] {
        visibility: hidden;
        opacity: 0;
    }
`;
const Tip = styled.span`
    position: absolute;
    z-index: 100;
    top: calc(100% + 6px);
    left: 50%;
    transform: translateX(-50%);
    width: max-content;
    max-width: 240px;
    padding: 5px 8px;
    border-radius: 4px;
    background: #32324d;
    color: #fff;
    font-size: 12px;
    line-height: 1.4;
    visibility: hidden;
    opacity: 0;
    pointer-events: none;
`;

export function ActionTooltip({ text, children }: { text: string; children: ReactElement<any> }) {
    const id = useId();

    return (
        <Anchor data-mdx-action-tooltip="">
            {cloneElement(children, { 'aria-describedby': id, title: undefined })}
            <Tip id={id} role="tooltip">
                {text}
            </Tip>
        </Anchor>
    );
}
