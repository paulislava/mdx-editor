import React from 'react';

const paths = {
    fix: 'M12 2.5c.65 4.25 2.75 6.35 7 7-4.25.65-6.35 2.75-7 7-.65-4.25-2.75-6.35-7-7 4.25-.65 6.35-2.75 7-7ZM19 15v6m-3-3h6',
    format: 'M4 5h16M4 10h12M4 15h16M4 20h12',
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
