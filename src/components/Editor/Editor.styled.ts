import styled, { css, keyframes } from 'styled-components';
import React, { forwardRef } from 'react';
import CodeMirrorCore, { type ReactCodeMirrorProps, type ReactCodeMirrorRef } from '@uiw/react-codemirror';

export const Container = styled.div<{ $fullscreen?: boolean }>`
    font-size: 14px;

    ${({ $fullscreen, theme }) =>
        $fullscreen &&
        css`
            position: fixed;
            z-index: 290;
            inset: 0;
            display: flex;
            flex-direction: column;
            overflow-x: hidden;
            overflow-y: auto;
            overscroll-behavior: contain;
            padding: 0 0 4px;
            background: ${theme.colors?.neutral0 || '#fff'};

            > [data-mdx-toolbar] {
                position: sticky;
                z-index: 1;
                top: 0;
                flex-shrink: 0;
                padding-top: 12px;
                background: ${theme.colors?.neutral0 || '#fff'};

                > :first-child [role='tooltip'] {
                    left: 0;
                    transform: none;
                }

                > [data-mdx-toolbar-actions] [role='tooltip'] {
                    right: 0;
                    left: auto;
                    transform: none;
                }
            }

            > [data-mdx-editor-body],
            [data-mdx-editor-body] > div:not([hidden]),
            [data-mdx-source-surface],
            [data-mdx-visual-surface],
            [data-mdx-visual-viewport] {
                display: flex;
                flex: 1;
                flex-direction: column;
                min-width: 0;
                min-height: 0;
            }
        `}

    && :is(button, [role='combobox'], input, select, summary, a):focus-visible,
    && [role='combobox']:focus-within {
        outline: none;
        box-shadow: inset 0 0 0 1px ${({ theme }) => theme.colors?.primary600 || '#4945ff'};
    }

    .cm-autofix-change {
        background: rgba(255, 213, 79, 0.3);
        border-bottom: 2px solid #ffd54f;
    }

    .cm-autofix-tooltip {
        background: #1a1a1a;
        color: #fff;
        padding: 8px 12px;
        border-radius: 6px;
        font-size: 13px;
        max-width: 320px;
        line-height: 1.4;
    }
`;

export const EditorContainer = styled.div`
    position: relative;
`;

function getCodeTheme(background = ''): 'light' | 'dark' {
    const channels = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(background);

    if (!channels) return 'light';

    return channels.slice(1).every((part) => parseInt(part, 16) < 128) ? 'dark' : 'light';
}

const ThemedCodeMirror = forwardRef<ReactCodeMirrorRef, ReactCodeMirrorProps & { colorMode?: 'light' | 'dark' }>(
    ({ colorMode, ...props }, ref) => React.createElement(CodeMirrorCore, { ...props, ref, theme: colorMode }),
);
ThemedCodeMirror.displayName = 'ThemedCodeMirror';

export const CodeMirror = styled(ThemedCodeMirror).attrs(({ theme }) => ({
    colorMode: getCodeTheme(theme.colors?.neutral0),
}))`
    margin-top: 0;
    margin-bottom: 0.8rem;
    border-radius: 4px;
    border-top-right-radius: 0;
    max-height: calc(100vh - 90px);
    overflow-y: scroll;

    &[data-mdx-source-surface] {
        margin-top: 8px;
    }

    & .cm-editor {
        color: ${({ theme }) => theme.colors?.neutral800 || '#232337'};
        background-color: ${({ theme }) => theme.colors?.neutral0 || '#fff'};
    }

    [data-mdx-fullscreen] &[data-mdx-source-surface] {
        max-height: none;
        margin-bottom: 0;
        overflow: hidden;

        > .cm-editor {
            flex: 1;
            min-height: 0;
            max-height: none;
        }
    }

    & .cm-content {
        flex: 1;
        overflow: hidden;
    }

    & .cm-activeLine {
        white-space: break-spaces;
    }
`;

const spin = keyframes`
    from {
        transform: rotate(0deg);
    }

    to {
        transform: rotate(360deg);
    }
`;

export const Spinner = styled.div`
    width: 32px;
    height: 32px;
    border: 3px solid rgba(84, 91, 98, 0.3);
    border-top-color: #545b62;
    border-radius: 50%;
    animation: ${spin} 0.8s linear infinite;
`;

export const Loader = styled.div`
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(255, 255, 255, 0.7);
    z-index: 10;
`;

export const KeysText = styled.details`
    margin: 1rem 0;
    font-size: 0.8em;
    display: block;

    [data-mdx-fullscreen] > & {
        flex-shrink: 0;
        margin: 4px 0 0;
    }
`;

export const KeysLabel = styled.summary`
    font-weight: 500;
    cursor: pointer;

    [data-mdx-fullscreen] & {
        padding: 2px 8px;
    }
`;

export const Label = styled.label`
    display: block;
    margin-bottom: 1rem;
    width: 100%;
    font-weight: 500;
    font-size: 1.2rem;
    color: rgb(51, 55, 64);
`;

export const Buttons = styled.div<{ $aligned?: boolean; $flush?: boolean }>`
    padding-inline: ${({ $aligned }) => ($aligned ? '0' : '50px 13px')};
    display: flex;
    flex-flow: row wrap;
    gap: 8px;
    width: 100%;
    box-sizing: border-box;
    justify-content: space-between;
    align-items: flex-start;
    position: relative;

    @media (max-width: 720px) {
        &:has(> [data-mdx-toolbar-service]) {
            grid-template-columns: max-content minmax(0, 1fr);

            > [data-mdx-toolbar-service] {
                grid-row: 1;
                grid-column: 2;
            }

            > [data-mdx-toolbar-actions] {
                grid-row: 2;
                grid-column: 1 / -1;
            }
        }

        &&&& [data-mdx-toolbar-service] [role='combobox']:not([data-mdx-joined-service] [role='combobox']) {
            border-radius: 4px;
            border-bottom-width: 1px;
        }
    }

    [data-mdx-fullscreen] > & {
        padding-inline: 8px;
    }

    &:has(> [data-mdx-toolbar-service]) {
        display: grid;
        grid-template-columns: max-content minmax(0, 1fr) auto;
        align-items: end;
    }

    &&& [role='combobox']:not([data-mdx-joined-service] [role='combobox']),
    &&& [data-mdx-toolbar-action] {
        border-radius: ${({ $flush }) => ($flush ? '4px 4px 0 0' : '4px')};
        border-bottom-width: ${({ $flush }) => ($flush ? '0' : '1px')};
        box-sizing: border-box;
        height: 36px;
        min-height: 36px;
    }

    && [role='combobox']:hover:not([aria-disabled='true']):not(:disabled) {
        background: ${({ theme }) => theme.colors?.primary100 || '#eaeaff'};
        border-color: ${({ theme }) => theme.colors?.primary600 || '#4945ff'};
    }
`;

export const ToolbarService = styled.div`
    justify-self: end;
    min-width: 0;
    max-width: 100%;
`;

export const ButtonsGroup = styled.div<{ $end?: boolean }>`
    display: flex;
    flex-flow: row wrap;
    align-items: flex-start;
    gap: 8px;

    ${({ $end }) =>
        $end &&
        css`
            margin-inline-start: auto;
            justify-content: flex-end;
        `}
`;

export const ActionButton = styled.div.attrs<{ 'data-mdx-toolbar-action'?: string }>({
    'data-mdx-toolbar-action': '',
})<{ $disabled?: boolean }>`
    background: ${({ theme }) => theme.colors?.neutral0 || '#fff'};
    color: ${({ theme }) => theme.colors?.neutral800 || '#32324d'};
    text-align: center;
    padding: 8px;
    cursor: pointer;
    border: 1px solid ${({ theme }) => theme.colors?.neutral200 || '#c0c0cf'};
    min-width: 32px;
    min-height: 32px;
    display: flex;
    align-items: center;
    justify-content: center;

    ${({ $disabled }) =>
        $disabled &&
        css`
            opacity: 0.5;
            cursor: not-allowed;
            pointer-events: none;
        `}

    &:hover:not(:disabled) {
        background: ${({ theme }) => theme.colors?.primary100 || '#eaeaff'};
        border-color: ${({ theme }) => theme.colors?.primary600 || '#4945ff'};
    }
`;

export const BigActionButton = styled(ActionButton)<{
    $open?: boolean;
    $loading?: boolean;
    $disabled?: boolean;
    $hasErrors?: boolean;
    $compact?: boolean;
}>`
    min-width: ${({ $compact }) => ($compact ? '36px' : '100px')};
    min-height: ${({ $compact }) => ($compact ? '36px' : '32px')};

    ${({ $hasErrors }) =>
        $hasErrors &&
        css`
            background: ${({ theme }) => theme.colors?.success100 || '#eafbe7'};
            border-color: ${({ theme }) => theme.colors?.success600 || '#328048'};
            color: ${({ theme }) => theme.colors?.success700 || '#2f6846'};

            &:hover:not(:disabled) {
                background: ${({ theme }) => theme.colors?.success200 || '#c6f0c2'};
                border-color: ${({ theme }) => theme.colors?.success700 || '#2f6846'};
            }
        `}

    ${({ $open: $isOpen }) =>
        $isOpen &&
        css`
            background: ${({ theme }) => theme.colors?.primary100 || '#eaeaff'};
            border-color: ${({ theme }) => theme.colors?.primary600 || '#4945ff'};
        `}

    ${({ $loading }) =>
        $loading &&
        css`
            opacity: 0.7;
            pointer-events: none;
        `}
`;

const errorsCountBounce = keyframes`
    0%,
    100% {
        transform: translateY(0);
    }

    40% {
        transform: translateY(-3px);
    }

    70% {
        transform: translateY(1px);
    }
`;

export const ErrorsCount = styled.span<{ $animate: boolean }>`
    ${({ $animate }) =>
        $animate &&
        css`
            @media (prefers-reduced-motion: no-preference) {
                animation: ${errorsCountBounce} 240ms ease-out;
            }
        `}
`;

export const ErrorsButton = styled(BigActionButton)<{ $warningOnly?: boolean }>`
    gap: 6px;
    padding-inline: 8px;
    font-variant-numeric: tabular-nums;

    background: ${({ theme, $warningOnly }) =>
        $warningOnly ? theme.colors?.warning100 || '#fdf4dc' : theme.colors?.danger100 || '#fcecea'};
    border-color: ${({ theme, $warningOnly }) =>
        $warningOnly ? theme.colors?.warning600 || '#be5d01' : theme.colors?.danger600 || '#d02b20'};
    color: ${({ theme, $warningOnly }) =>
        $warningOnly ? theme.colors?.warning700 || '#8c5200' : theme.colors?.danger700 || '#b72b1a'};

    &:hover:not(:disabled) {
        background: ${({ theme, $warningOnly }) =>
            $warningOnly ? theme.colors?.warning200 || '#fae7b9' : theme.colors?.danger200 || '#f5c0b8'};
        border-color: currentColor;
    }
`;

export const ActionSpinner = styled(Spinner)`
    width: 16px;
    height: 16px;
    border: 2px solid color-mix(in srgb, currentColor 35%, transparent);
    border-top-color: currentColor;
`;

export const ModeToggle = styled.button.attrs<{ 'data-mdx-toolbar-action'?: string }>({
    'data-mdx-toolbar-action': '',
})`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 32px;
    min-width: 32px;
    padding: 5px;
    color: ${({ theme }) => theme.colors?.neutral700 || '#45455c'};
    background: ${({ theme }) => theme.colors?.neutral0 || '#fff'};
    border: 1px solid ${({ theme }) => theme.colors?.neutral300 || '#bcbccd'};
    cursor: pointer;

    &:disabled {
        cursor: not-allowed;
        opacity: 0.6;
    }

    &:hover:not(:disabled):not([aria-pressed='true']) {
        background: ${({ theme }) => theme.colors?.primary100 || '#eaeaff'};
        border-color: ${({ theme }) => theme.colors?.primary600 || '#4945ff'};
    }

    &[aria-pressed='true'] {
        color: #fff;
        background: ${({ theme }) => theme.colors?.buttonPrimary600 || '#4945ff'};
        border-color: ${({ theme }) => theme.colors?.primary600 || '#4945ff'};
        box-shadow: inset 0 2px 4px rgb(0 0 0 / 24%);
    }
`;
