import React, { useEffect, useState } from 'react';

import type { VisualMdxNode } from '../src/components/VisualEditor/model';
import { DemoCatalogue, hasDemoComponent, inspectDemo } from './demo';

const markdownTags = {
    paragraph: 'p',
    emphasis: 'em',
    strong: 'strong',
    delete: 'del',
    inlineCode: 'code',
    listItem: 'li',
    blockquote: 'blockquote',
    tableRow: 'tr',
    tableCell: 'td',
};

export function renderDemoNode(node: VisualMdxNode, catalogue: DemoCatalogue, key = 0): React.ReactNode {
    const children = node.children?.map((child, index) => renderDemoNode(child, catalogue, index));
    const tag = markdownTags[node.type];
    if (tag) return React.createElement(tag, { key }, node.value ?? children);

    switch (node.type) {
        case 'root':
        case 'link':
        case 'linkReference':
            return <React.Fragment key={key}>{children}</React.Fragment>;
        case 'text':
            return node.value;
        case 'heading':
            return React.createElement(`h${node.depth}`, { key }, children);
        case 'list':
            return React.createElement(node.ordered ? 'ol' : 'ul', { key, start: node.start }, children);
        case 'table':
            return <table key={key}><tbody>{children}</tbody></table>;
        case 'code':
            return <pre key={key}><code>{node.value}</code></pre>;
        case 'break':
            return <br key={key} />;
        case 'thematicBreak':
            return <hr key={key} />;
        case 'image':
            return node.alt;
        case 'mdxJsxFlowElement':
        case 'mdxJsxTextElement': {
            if (!node.name) return <React.Fragment key={key}>{children}</React.Fragment>;
            if (!hasDemoComponent(catalogue, node.name)) return null;
            const accent = node.attributes?.some((attribute) => attribute.name === 'tone' && attribute.value === 'accent');
            return (
                <span key={key} style={{
                    display: node.type === 'mdxJsxFlowElement' ? 'block' : 'inline',
                    background: accent ? '#e0e7ff' : '#f1f5f9',
                    padding: '0.5em 0.75em',
                    borderRadius: '0.375em',
                }}>
                    {children}
                </span>
            );
        }
        default:
            return null;
    }
}

export function DemoPreview({ catalogue }: { catalogue: DemoCatalogue }) {
    const [report, setReport] = useState<Awaited<ReturnType<typeof inspectDemo>>>();
    useEffect(() => {
        const { parent, location } = window;
        const origin = location.origin;
        let revision = 0;
        async function receive(event: MessageEvent) {
            if (event.source !== parent || event.origin !== origin || typeof event.data?.mdx !== 'string') return;

            const current = ++revision;
            const { mdx, mdxValidationId } = event.data;
            const result = await inspectDemo(mdx, catalogue);
            if (current !== revision) return;

            if (mdxValidationId === undefined) setReport(result);
            parent.postMessage({ mdxSource: mdx, mdxDiagnostics: result.diagnostics, mdxValidationId }, origin);
        }
        window.addEventListener('message', receive);
        parent.postMessage({ mdxLoaded: true, mdxValidation: true }, origin);
        return () => {
            revision++;
            window.removeEventListener('message', receive);
        };
    }, [catalogue]);

    return (
        <main lang="ru" style={{ fontFamily: 'system-ui, sans-serif', lineHeight: 1.5, color: '#111827' }}>
            {catalogue.pr && <p>{catalogue.title} · PR #{catalogue.pr}</p>}
            {report?.tree && renderDemoNode(report.tree, catalogue)}
            {report?.diagnostics.length > 0 && (
                <ul aria-label="Диагностика MDX">
                    {report.diagnostics.map(({ message, line, column }, index) =>
                        <li key={index}>{line ? `${line}:${column ?? 1} ` : ''}{message}</li>
                    )}
                </ul>
            )}
        </main>
    );
}
