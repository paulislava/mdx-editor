import React, { useId, useMemo, useState } from 'react';
import type { Extension } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { startCompletion } from '@codemirror/autocomplete';
import { linter } from '@codemirror/lint';
import styled from 'styled-components';

import { ActionIcon } from '../Editor/ActionIcon';
import { ActionTooltip } from '../Editor/ActionTooltip';
import { CodeMirror } from '../Editor/Editor.styled';

import type { AttributeDraft } from './attributeSource';
import { LinkControls } from './VisualEditor.styled';

const Draft = styled.div`
    flex: 1;
    min-width: min(100%, 12rem);
    max-height: 12rem;
    overflow: auto;
    border: 1px solid var(--mdx-border);

    &[hidden] {
        display: none;
    }
`;

export function VisualAttributesEditor({
    draft,
    language,
    onApply,
    onClose,
}: {
    draft: AttributeDraft;
    language?: Extension;
    onApply(source: string, opening: string): Promise<void>;
    onClose(): void;
}) {
    const [value, setValue] = useState(draft.opening);
    const [error, setError] = useState<string>();
    const [expanded, setExpanded] = useState(true);
    const [applying, setApplying] = useState(false);
    const draftId = useId();
    const foldLabel = expanded ? 'Свернуть атрибуты' : 'Развернуть атрибуты';
    const extensions = useMemo(
        () => [
            ...(language ? [language] : []),
            keymap.of([{ key: 'Mod-k', run: startCompletion }]),
            linter(
                (view) =>
                    draft.diagnostics(view.state.doc.toString()).map((diagnostic) => ({
                        ...diagnostic,
                        severity: 'error',
                    })),
                { delay: 200 },
            ),
        ],
        [draft, language],
    );

    const apply = async () => {
        const [diagnostic] = draft.diagnostics(value);

        if (diagnostic) {
            setError(diagnostic.message);

            return;
        }
        setApplying(true);
        try {
            await onApply(draft.apply(value), value);
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'Не удалось изменить атрибуты');
        } finally {
            setApplying(false);
        }
    };

    return (
        <LinkControls role="group" aria-label={`Атрибуты компонента ${draft.name}`}>
            <ActionTooltip text={foldLabel}>
                <button
                    type="button"
                    aria-label={foldLabel}
                    aria-expanded={expanded}
                    aria-controls={draftId}
                    onClick={() => setExpanded((current) => !current)}
                >
                    <ActionIcon name={expanded ? 'collapse' : 'expand'} />
                </button>
            </ActionTooltip>
            {!expanded && <span>Атрибуты {draft.name}</span>}
            <Draft id={draftId} hidden={!expanded}>
                <CodeMirror
                    aria-label="Открывающий тег компонента"
                    value={value}
                    readOnly={applying}
                    onChange={(next) => {
                        setValue(next);
                        setError(undefined);
                    }}
                    extensions={extensions}
                    basicSetup={{ lineNumbers: false, foldGutter: false, highlightActiveLine: false }}
                />
            </Draft>
            <ActionTooltip text="Применить атрибуты">
                <button type="button" aria-label="Применить атрибуты" disabled={applying} onClick={apply}>
                    <ActionIcon name="check" />
                </button>
            </ActionTooltip>
            <ActionTooltip text="Закрыть атрибуты">
                <button type="button" aria-label="Закрыть атрибуты" disabled={applying} onClick={onClose}>
                    <ActionIcon name="close" />
                </button>
            </ActionTooltip>
            {error && <span role="alert">{error}</span>}
        </LinkControls>
    );
}
