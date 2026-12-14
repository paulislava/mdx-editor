import styled from 'styled-components';

export const Surface = styled.div`
    --mdx-border: ${({ theme }) => theme.colors?.neutral200 || '#c0c0cf'};
    --mdx-background: ${({ theme }) => theme.colors?.neutral0 || '#fff'};
    --mdx-surface: ${({ theme }) => theme.colors?.neutral100 || '#f6f6f9'};
    --mdx-color: ${({ theme }) => theme.colors?.neutral800 || '#32324d'};
    --mdx-accent: ${({ theme }) => theme.colors?.primary600 || '#4945ff'};
    --mdx-muted: ${({ theme }) => theme.colors?.neutral700 || '#45455c'};
    --mdx-active: ${({ theme }) => theme.colors?.primary100 || '#eaeaff'};

    color: var(--mdx-color);
    background: var(--mdx-background);
    border: 1px solid var(--mdx-border);
    border-radius: 4px;
    margin-block-end: 1rem;

    button,
    input,
    select {
        font: inherit;
        color: inherit;
        border: 1px solid var(--mdx-border);
        border-radius: 4px;
        background: var(--mdx-background);
        min-height: 32px;
        min-width: 32px;
        padding-inline: 8px;
    }

    button:enabled {
        cursor: pointer;
    }

    button[aria-pressed='true'] {
        background: var(--mdx-active);
        border-color: var(--mdx-accent);
    }

    button:disabled,
    select:disabled {
        opacity: 0.6;
    }

    :is(button, input, select, a):focus-visible {
        outline: 2px solid var(--mdx-accent);
        outline-offset: 2px;
    }

    .tiptap {
        min-height: 240px;
        max-height: calc(100vh - 220px);
        overflow: auto;
        padding: 16px;
        line-height: 1.55;
        overflow-wrap: anywhere;
    }

    .tiptap:focus {
        outline: none;
        background-color: color-mix(in srgb, var(--mdx-background) 97%, var(--mdx-accent));
        box-shadow: inset 2px 0 0 color-mix(in srgb, var(--mdx-accent) 65%, var(--mdx-border));

        @media (forced-colors: active) {
            outline: 2px solid Highlight;
            outline-offset: -2px;
        }
    }

    .tiptap p {
        margin-block: 0.55em;
    }

    .tiptap h1 {
        font-size: 2em;
    }

    .tiptap h2 {
        font-size: 1.65em;
    }

    .tiptap h3 {
        font-size: 1.4em;
    }

    .tiptap h4 {
        font-size: 1.25em;
    }

    .tiptap h5 {
        font-size: 1.1em;
    }

    .tiptap h6 {
        font-size: 1em;
    }

    .tiptap :is(h1, h2, h3, h4, h5, h6) {
        font-weight: bold;
        margin-block: 0.8em 0.4em;
    }

    .tiptap > :first-child {
        margin-block-start: 0;
    }

    .tiptap ul {
        list-style: disc;
    }

    .tiptap ol {
        list-style: decimal;
    }

    .tiptap :is(ol, ul) {
        padding-inline-start: 1.8em;
    }

    .tiptap blockquote {
        border-inline-start: 3px solid var(--mdx-border);
        margin-inline: 0;
        padding-inline-start: 1em;
    }

    .tiptap :is(code, pre) {
        background: var(--mdx-surface);
    }

    .tiptap pre {
        padding: 0.75em;
        white-space: pre-wrap;
    }

    .tiptap a {
        color: var(--mdx-accent);
        text-decoration: underline;
    }

    .tiptap img {
        max-width: 100%;
        height: auto;
    }

    .tiptap table {
        border-collapse: collapse;
    }

    .tiptap :is(td, th) {
        border: 1px solid var(--mdx-border);
        padding: 4px 8px;
    }

    .tiptap th {
        background: var(--mdx-surface);
    }

    .tiptap [data-mdx-component] {
        border: 1px solid var(--mdx-border);
        border-radius: 4px;
        padding: 0.25em 0.55em;
    }

    .tiptap div[data-mdx-component] {
        margin-block: 0.5em;
    }

    .tiptap :is([data-mdx-component-label], [data-mdx-annotation], [data-mdx-opaque]) {
        color: var(--mdx-muted);
        font: 0.85em monospace;
        background: var(--mdx-surface);
        border-radius: 3px;
        padding: 0.12em 0.35em;
    }
`;

export const Toolbar = styled.div`
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 8px;
    border-block-end: 1px solid var(--mdx-border);
    background: var(--mdx-surface);
`;

export const LinkControls = styled.div`
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    padding: 8px;
    border-block-end: 1px solid var(--mdx-border);
`;

export const Status = styled.p`
    padding: 8px;
`;
