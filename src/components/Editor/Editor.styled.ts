import styled, { css, keyframes } from 'styled-components';
import React, { forwardRef } from 'react';
import CodeMirrorCore, { type ReactCodeMirrorProps, type ReactCodeMirrorRef } from '@uiw/react-codemirror';

export const Container = styled.div`
    font-size: 14px;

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
    margin-bottom: 0.8rem;
    max-height: calc(100vh - 90px);
    overflow-y: scroll;

    & .cm-editor {
        color: ${({ theme }) => theme.colors?.neutral800 || '#232337'};
        background-color: ${({ theme }) => theme.colors?.neutral0 || '#fff'};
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
`;

export const KeysLabel = styled.summary`
    font-weight: 500;
    cursor: pointer;
`;

export const Label = styled.label`
    display: block;
    margin-bottom: 1rem;
    width: 100%;
    font-weight: 500;
    font-size: 1.2rem;
    color: rgb(51, 55, 64);
`;

export const Buttons = styled.div<{ $aligned?: boolean }>`
    padding-inline: ${({ $aligned }) => ($aligned ? '0' : '50px 13px')};
    display: flex;
    flex-flow: row wrap;
    gap: 8px;
    width: 100%;
    box-sizing: border-box;
    justify-content: space-between;
    position: relative;
`;

export const ButtonsGroup = styled.div<{ $end?: boolean }>`
    display: flex;
    flex-flow: row wrap;
    gap: 8px;

    ${({ $end }) =>
        $end &&
        css`
            margin-inline-start: auto;
            justify-content: flex-end;
            align-items: center;
        `}
`;

export const ActionButton = styled.div<{ $disabled?: boolean }>`
    background: #545b62;
    color: #fff;
    text-align: center;
    padding: 8px;
    border-radius: 8px;
    cursor: pointer;
    border: none;
    border-bottom-right-radius: 0;
    border-bottom-left-radius: 0;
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
            background: #18753c;
        `}

    ${({ $open: $isOpen }) =>
        $isOpen &&
        css`
            background: #f5f5f5;
            color: #6c6c6c;
        `}

    ${({ $loading }) =>
        $loading &&
        css`
            opacity: 0.7;
            pointer-events: none;
        `}
`;

export const ActionSpinner = styled(Spinner)`
    width: 16px;
    height: 16px;
    border: 2px solid rgb(255 255 255 / 35%);
    border-top-color: currentColor;
`;

export const ModeToggle = styled.button`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 32px;
    min-width: 32px;
    padding: 5px;
    color: ${({ theme }) => theme.colors?.neutral700 || '#45455c'};
    background: ${({ theme }) => theme.colors?.neutral0 || '#fff'};
    border: 1px solid ${({ theme }) => theme.colors?.neutral300 || '#bcbccd'};
    border-radius: 4px;
    cursor: pointer;

    &[aria-pressed='true'] {
        color: #fff;
        background: ${({ theme }) => theme.colors?.buttonPrimary600 || '#4945ff'};
        border-color: ${({ theme }) => theme.colors?.primary600 || '#4945ff'};
        border-radius: 0;
        box-shadow: inset 0 2px 4px rgb(0 0 0 / 24%);
    }

    &:focus-visible {
        outline: 2px solid ${({ theme }) => theme.colors?.primary700 || '#271fe0'};
        outline-offset: 2px;
    }

    &:disabled {
        cursor: not-allowed;
        opacity: 0.6;
    }
`;
