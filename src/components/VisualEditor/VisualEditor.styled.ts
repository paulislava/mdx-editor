import styled, { keyframes } from 'styled-components';

const imageLoading = keyframes`
    to {
        transform: rotate(1turn);
    }
`;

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
    border-top-left-radius: 0;
    border-top-right-radius: 0;
    margin-block-end: 1rem;

    @media (prefers-reduced-motion: reduce) {
        .tiptap [data-mdx-image-loading]::before {
            animation: none;
        }
    }

    button:not([role='checkbox'], [role='combobox'], [data-mdx-native-control] button),
    input:not([type='checkbox'], [data-mdx-native-control] input),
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

    button:not([role='checkbox'], [role='combobox'], [data-mdx-native-control] button) {
        display: inline-grid;
        place-items: center;
    }

    button:enabled {
        cursor: pointer;
    }

    button:disabled,
    select:disabled {
        opacity: 0.6;
    }

    && [data-mdx-formatting] button:not([role='combobox'], [data-mdx-add-component]) {
        box-sizing: border-box;
        width: 32px;
        height: 32px;
        padding: 0;
    }

    button[aria-pressed='true'] {
        background: var(--mdx-active);
        border-color: var(--mdx-accent);
    }

    button:hover:not(:disabled):not([data-mdx-native-control] button, [role='checkbox']),
    && [role='combobox']:hover:not([aria-disabled='true'], :disabled, [data-mdx-native-control] [role='combobox']) {
        background: var(--mdx-active);
        border-color: var(--mdx-accent);
    }

    button[aria-pressed='true']:hover:not(:disabled) {
        background: color-mix(in srgb, var(--mdx-active) 90%, var(--mdx-accent));
    }

    .tiptap {
        min-height: 240px;
        max-height: calc(100vh - 220px);
        overflow: auto;
        padding: 16px;
        line-height: 1.55;
        overflow-wrap: anywhere;
    }

    [data-mdx-fullscreen] &[data-mdx-visual-surface] {
        margin-block-end: 0;
    }

    [data-mdx-fullscreen] & .tiptap {
        flex: 1;
        min-height: 0;
        max-height: none;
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

    .tiptap :is(h1, [data-mdx-component-content][aria-level='1']) {
        font-size: 2em;
    }

    .tiptap :is(h2, [data-mdx-component-content][aria-level='2']) {
        font-size: 1.65em;
    }

    .tiptap :is(h3, [data-mdx-component-content][aria-level='3']) {
        font-size: 1.4em;
    }

    .tiptap :is(h4, [data-mdx-component-content][aria-level='4']) {
        font-size: 1.25em;
    }

    .tiptap :is(h5, [data-mdx-component-content][aria-level='5']) {
        font-size: 1.1em;
    }

    .tiptap :is(h6, [data-mdx-component-content][aria-level='6']) {
        font-size: 1em;
    }

    .tiptap :is(h1, h2, h3, h4, h5, h6) {
        font-weight: bold;
        margin-block: 0.8em 0.4em;
    }

    .tiptap [data-mdx-component-content][role='heading'] {
        font-weight: bold;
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

    .tiptap a,
    .tiptap [data-mdx-jsx-link] > [data-mdx-component-content] {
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

    .tiptap [data-mdx-component][data-mdx-collapsed] {
        border-color: transparent;
    }

    .tiptap:focus-within [data-mdx-parent-level]:not([data-mdx-collapsed]) {
        border-color: color-mix(in srgb, var(--mdx-border) 50%, hsl(var(--mdx-parent-hue) 55% 55%));
    }

    .tiptap:focus-within [data-mdx-active-component]:not([data-mdx-collapsed]) {
        border-color: var(--mdx-accent);
    }

    .tiptap div[data-mdx-component] {
        margin-block: 0.5em;
    }

    .tiptap span[data-mdx-component] {
        display: inline-block;
        box-sizing: border-box;
        max-width: 100%;
        vertical-align: middle;
    }

    .tiptap span[data-mdx-component][data-mdx-multiline] {
        display: block;
        width: 100%;
        margin-block: 0.5em;
    }

    .tiptap :is([data-mdx-component-label], [data-mdx-annotation], [data-mdx-opaque], [data-mdx-fragment]) {
        color: var(--mdx-muted);
        font: 0.85em monospace;
        background: var(--mdx-surface);
        border-radius: 3px;
        padding: 0.12em 0.35em;
    }

    .tiptap [data-mdx-comment] {
        display: flex;
        align-items: flex-start;
        gap: 0.35em;
        white-space: pre-wrap;
    }

    .tiptap span[data-mdx-comment] {
        display: inline-flex;
    }

    .tiptap [data-mdx-comment][hidden] {
        display: none;
    }

    .tiptap [data-mdx-comment] svg {
        flex: none;
        display: inline-block;
        vertical-align: middle;
    }

    .tiptap [data-mdx-comment-text] {
        display: -webkit-box;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 2;
        overflow: hidden;
    }

    .tiptap [data-mdx-comment][data-expanded='true'] [data-mdx-comment-text] {
        display: block;
        -webkit-line-clamp: unset;
    }

    .tiptap [data-mdx-comment-toggle],
    .tiptap [data-mdx-comment-edit] {
        box-sizing: border-box;
        flex: 0 0 24px;
        width: 24px;
        height: 24px;
        min-width: 0;
        min-height: 0;
        padding: 0;
    }

    .tiptap [data-mdx-comment-toggle][hidden] {
        display: none;
    }

    .tiptap [data-mdx-comment-toggle][aria-expanded='true'] svg {
        transform: rotate(180deg);
    }

    .tiptap :is(div[data-mdx-opaque], [data-mdx-fragment]) {
        width: fit-content;
        max-width: 100%;
    }

    .tiptap [data-mdx-fragment] {
        box-sizing: border-box;
        width: 100%;
        margin-block: 0.55em;
        padding: 8px 12px;
        border: 1px solid var(--mdx-border);
        border-radius: 8px;
        cursor: pointer;
        font: inherit;
    }

    .tiptap [data-mdx-fragment]:hover {
        border-color: var(--mdx-accent);
    }

    .tiptap .mdx-fragment-card-content {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
    }

    .tiptap [data-mdx-fragment-action] {
        flex-shrink: 0;
        display: inline-flex;
    }

    .tiptap [data-mdx-fragment].ProseMirror-selectednode {
        color: var(--mdx-color);
        background: var(--mdx-active);
        border-color: var(--mdx-accent);
        outline: none;
    }

    .tiptap :is([data-mdx-component-header], [data-mdx-image-header]) {
        display: inline-flex;
        align-items: stretch;
        gap: 0;
        border: 1px solid var(--mdx-border);
        border-radius: 4px;
        vertical-align: middle;
        white-space: nowrap;
        background: var(--mdx-surface);
    }

    .tiptap :is([data-mdx-component-header], [data-mdx-image-header]):has(> :focus-visible) {
        border-color: var(--mdx-accent);

        @media (forced-colors: active) {
            border-color: Highlight;
        }
    }

    .tiptap span[data-mdx-component] > [data-mdx-component-content]:not([hidden]) {
        margin-inline-start: 0.45em;
    }

    .tiptap div[data-mdx-component] > [data-mdx-component-content]:not([hidden]) {
        margin-block-start: 0.35em;
    }

    .tiptap span[data-mdx-component][data-mdx-multiline] > [data-mdx-component-content]:not([hidden]) {
        display: block;
        margin-block-start: 0.35em;
        margin-inline-start: 0;
    }

    .tiptap button[data-mdx-component-settings] {
        align-self: center;
        min-width: 24px;
        min-height: 24px;
        margin-inline-end: 4px;
        padding: 2px 5px;
        color: var(--mdx-muted);
        background: var(--mdx-active);
        border: 0;
        border-radius: 4px;
        font: 0.85em monospace;
    }

    .tiptap span[data-mdx-attribute-count] {
        align-self: center;
        padding-inline-end: 8px;
        color: var(--mdx-muted);
        font: 0.85em monospace;
    }

    .tiptap button[data-mdx-add-child] {
        align-self: center;
        min-width: 24px;
        min-height: 24px;
        margin-inline: 4px;
        padding: 2px 5px;
        color: var(--mdx-muted);
        background: var(--mdx-active);
        border: 0;
        border-radius: 4px;
        cursor: pointer;
        font: inherit;
    }

    &[data-mdx-read-only] .tiptap button[data-mdx-add-child] {
        display: none;
    }

    .tiptap button[data-mdx-add-child]:hover:not(:disabled) {
        color: var(--mdx-color);
        background: color-mix(in srgb, var(--mdx-active) 75%, var(--mdx-accent));
    }

    .tiptap [data-mdx-component-separator] {
        align-self: center;
        padding-inline: 2px 4px;
        color: var(--mdx-muted);
    }

    .tiptap button[data-mdx-component-label] {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        border: 0;
        border-radius: 3px 0 0 3px;
        white-space: nowrap;
    }

    .tiptap :is(button[data-mdx-component-label], button[data-mdx-image-toggle]),
    .tiptap :is(button[data-mdx-component-label], button[data-mdx-image-toggle]):hover:not(:disabled) {
        outline: none;
        background: transparent;
    }

    .tiptap [data-mdx-component][data-mdx-inline-link]:not([data-mdx-multiline]) {
        padding: 0 3px;
        vertical-align: baseline;
    }

    .tiptap [data-mdx-inline-link] > [data-mdx-component-header] {
        vertical-align: baseline;
        font: 1.2rem/1.2 monospace;
    }

    .tiptap [data-mdx-inline-link] > [data-mdx-component-header] > button[data-mdx-component-label],
    .tiptap [data-mdx-inline-link] > [data-mdx-component-header] > button[data-mdx-component-settings] {
        min-width: 18px;
        min-height: 18px;
        margin-inline-end: 0;
        padding: 0 3px;
        font: inherit;
    }

    .tiptap[contenteditable='true'] button[data-mdx-component-settings]:is(:hover, :focus-visible):not(:disabled) {
        outline: none;
        color: var(--mdx-color);
        background: color-mix(in srgb, var(--mdx-active) 75%, var(--mdx-accent));
    }

    .tiptap :is([data-mdx-component], [data-mdx-component-card]).ProseMirror-selectednode {
        background: var(--mdx-active);
        outline: 1px solid var(--mdx-accent);
    }

    .tiptap:focus-within [data-mdx-active-component].ProseMirror-selectednode:not([data-mdx-collapsed]) {
        outline: none;
    }

    .tiptap [data-mdx-component-card] {
        width: fit-content;
        max-width: 100%;
        padding: 6px 8px;
        margin-block: 0.45em;
        border: 1px solid var(--mdx-border);
        border-radius: 4px;
        background: var(--mdx-surface);
    }

    .tiptap [data-mdx-component-card]:not([data-mdx-component]) {
        display: flex;
        align-items: stretch;
        padding: 0;
        cursor: pointer;
    }

    .tiptap [data-mdx-image-header],
    .tiptap [data-mdx-component-card]:not([data-mdx-component], [data-mdx-image-card]) {
        box-sizing: border-box;
        min-height: 34px;
    }

    .tiptap[contenteditable='true'] {
        [data-mdx-component-card]:not([data-mdx-component]):not([data-mdx-image-card]):hover {
            border-color: var(--mdx-accent);
            background: var(--mdx-active);
        }
    }

    .tiptap span[data-mdx-component-card]:not([data-mdx-component]) {
        display: inline-flex;
        margin-block: 2px;
        margin-inline-start: 0.25em;
        margin-inline-end: 0.25em;
        vertical-align: middle;
    }

    .tiptap [data-mdx-component-card][data-mdx-image-card] {
        flex-direction: column;
        align-items: flex-start;
        border-color: transparent;
        background: transparent;
    }

    .tiptap [data-mdx-image-header] {
        align-items: center;
    }

    .tiptap button[data-mdx-image-toggle] {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        white-space: nowrap;
        padding: 4px 8px;
        color: inherit;
        font: inherit;
        cursor: pointer;
        border: 0;
        border-radius: 3px;
        background: transparent;
    }

    .tiptap [data-mdx-image-toggle]::after {
        content: '▸';
    }

    .tiptap [data-mdx-image-toggle][aria-expanded='true']::after {
        content: '▾';
    }

    .tiptap [data-mdx-image-card] img[hidden] {
        display: none;
    }

    .tiptap [data-mdx-image-card] img:not([hidden]) {
        display: block;
        margin-block-start: 8px;
        background: transparent;
    }

    .tiptap :is([data-mdx-image-loading], [data-mdx-image-size]):not([hidden]) {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        margin-block-start: 4px;
        color: var(--mdx-muted);
        font-size: 0.8em;
    }

    .tiptap [data-mdx-image-loading]::before {
        content: '';
        width: 1em;
        height: 1em;
        border: 1px solid var(--mdx-border);
        border-block-start-color: var(--mdx-accent);
        border-radius: 50%;
        animation: ${imageLoading} 0.8s linear infinite;
    }

    &[data-mdx-read-only] .tiptap :is([data-mdx-attribute-count], [data-mdx-component-separator]) {
        display: none;
    }

    .tiptap [data-mdx-component-card-label] {
        display: flex;
        align-items: center;
        padding: 4px 8px;
        white-space: nowrap;
        color: var(--mdx-muted);
        font: inherit;
    }

    .tiptap [data-mdx-diagnostic='error'] {
        --mdx-diagnostic-color: ${({ theme }) => theme.colors?.danger700 || '#b72b1a'};
    }

    .tiptap [data-mdx-diagnostic='warning'] {
        --mdx-diagnostic-color: ${({ theme }) => theme.colors?.warning700 || '#8c5200'};
    }

    .tiptap [data-mdx-diagnostic='hint'] {
        --mdx-diagnostic-color: var(--mdx-accent);
    }

    .tiptap [data-mdx-diagnostic]:not([data-mdx-component]),
    .tiptap [data-mdx-diagnostic][data-mdx-component] > [data-mdx-component-label] {
        outline: 2px solid var(--mdx-diagnostic-color);
        outline-offset: 1px;

        @media (forced-colors: active) {
            outline-color: LinkText;
        }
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

    && button[data-mdx-add-component] {
        display: inline-flex;
        gap: 6px;
        white-space: nowrap;
    }
`;

export const LinkControls = styled.div`
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    padding: 8px;
    border-block-end: 1px solid var(--mdx-border);
`;

export const Diagnostics = styled.details`
    padding: 8px 16px;
    border-block-start: 1px solid var(--mdx-border);
    color: var(--mdx-muted);

    summary {
        cursor: pointer;
    }

    > .mdx-visual-diagnostic-list {
        margin: 8px 0;
        padding-inline-start: 20px;
    }

    li + li {
        margin-top: 4px;
    }

    && .mdx-visual-diagnostic-action {
        display: inline;
        min-height: 0;
        padding: 2px 4px;
        border-color: transparent;
        text-align: start;
        text-decoration: underline;
    }
`;

export const Status = styled.p`
    padding: 8px;
`;

export const AttributeSurface = styled(Surface)`
    margin: 0;
    border: 0;

    > [role='group'] {
        padding: 0;
        border: 0;
    }
`;
