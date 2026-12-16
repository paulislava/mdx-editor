import React from 'react';

import { commentIconPath } from './commentIcon';

const paths = {
    comment: commentIconPath,
    error: 'M12 8v5m0 3h.01M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18Z',
    fullscreen: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
    exitFullscreen: 'M4 9h5V4m11 5h-5V4M9 20v-5H4m11 5v-5h5',
    fix: 'M12 2.5c.65 4.25 2.75 6.35 7 7-4.25.65-6.35 2.75-7 7-.65-4.25-2.75-6.35-7-7 4.25-.65 6.35-2.75 7-7ZM19 15v6m-3-3h6',
    format: 'M4 5h16M4 10h12M4 15h16M4 20h12',
    fragments: 'M9 5h11v11M4 9h12v11H4zM7 13h6m-6 3h4',
    attributes: 'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4',
    component: 'M13 4 4 9v8l9 5 7-4v-7m-7 3L4 9m9 5v8M18 3v6m-3-3h6',
    expand: 'm6 9 6 6 6-6',
    collapse: 'm6 15 6-6 6 6',
    bold: 'M7 4h6a4 4 0 0 1 0 8H7m0-8v16h6a4 4 0 0 0 0-8H7',
    italic: 'M11 4h8M5 20h8M15 4l-6 16',
    underline: 'M6 4v7a6 6 0 0 0 12 0V4M4 21h16',
    strike: 'M18 7a6 6 0 0 0-10-2c-2 2 0 4 4 5m1 4c4 1 6 3 4 5a7 7 0 0 1-11-1M3 12h18',
    link: 'm10 14 4-4m-6 7-1 1a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0m2 6a3.5 3.5 0 0 0 5 0l4-4a3.5 3.5 0 0 0-5-5l-1 1',
    bullets: 'M9 5h12M9 12h12M9 19h12M3 5h1m-1 7h1m-1 7h1',
    ordered: 'M10 5h11M10 12h11M10 19h11M3 3l2-1v6M3 8h4m-4 7a2 2 0 1 1 4 0c0 1-4 4-4 4v1h4',
    quote: 'M4 13c0-4 1-6 5-8v2c-2 1-2.5 2-2.5 4H10v6H4zm10 0c0-4 1-6 5-8v2c-2 1-2.5 2-2.5 4H20v6h-6z',
    code: 'm8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18',
    insertCode: 'M9 5H4v7m0 0h5m-5 0 3 3M13 8l-3 4 3 4m4-8 3 4-3 4',
    codeBlock: 'M3 4h18v16H3zM3 8h18m-11 3-3 3 3 3m4-6 3 3-3 3',
    clear: 'M4 5h15M11 5l-4 14m-4 0h8m4-4 6 6m0-6-6 6',
    undo: 'M9 5 4 10l5 5m-5-5h10a5 5 0 0 1 0 10h-3',
    redo: 'm15 5 5 5-5 5m5-5H10a5 5 0 0 0 0 10h3',
    check: 'm5 12 4 4 10-10',
    close: 'm6 6 12 12M6 18 18 6',
    drag: 'M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01',
    remove: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13m-8 4v5m4-5v5',
    unlink: 'm9 15-4 4a3.5 3.5 0 0 1-5-5l5-5m10 0 4-4a3.5 3.5 0 0 1 5 5l-5 5M5 5l14 14',
    preview:
        'M2.5 12s3.25-6 9.5-6 9.5 6 9.5 6-3.25 6-9.5 6-9.5-6-9.5-6Zm12.1 0a2.6 2.6 0 1 1-5.2 0 2.6 2.6 0 0 1 5.2 0Z',
};

export function ActionIcon({ name }: { name: keyof typeof paths }) {
    return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d={paths[name]}
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}
