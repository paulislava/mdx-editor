import React, { useMemo, useState } from 'react';
import { Button, DesignSystemProvider, Field, Flex, lightTheme, Modal, SingleSelect, SingleSelectOption } from '@strapi/design-system';

import { Editor } from '../src/components/Editor/Editor';
import { DemoPreview } from './DemoPreview';
import type { DemoCatalogue } from './demo';
import { demoAutoFix, demoCatalogues, demoComponents, demoFragments, demoPrNumber, demoSource } from './demo';
import { PreviewSettings } from './PreviewSettings';

const prStorageKey = (id: DemoCatalogue['id']) => `mdx-editor-demo:pr:${id}`;

function readPr(id: DemoCatalogue['id']) {
    try {
        return demoPrNumber(window.localStorage.getItem(prStorageKey(id)));
    } catch {
        return undefined;
    }
}

function EditorDemo() {
    const [service, setService] = useState<DemoCatalogue>(demoCatalogues[0]);
    const [prs, setPrs] = useState(() => Object.fromEntries(demoCatalogues.map(({ id }) => [id, readPr(id)])));
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [drafts, setDrafts] = useState<Partial<Record<DemoCatalogue['id'], string>>>({});
    const catalogue = useMemo(() => ({ ...service, pr: prs[service.id] }), [service, prs]);
    const value = drafts[catalogue.id] ?? demoSource(catalogue);
    const components = useMemo(() => demoComponents(catalogue), [catalogue]);
    const autoFixAdapter = useMemo(() => demoAutoFix(catalogue), [catalogue]);
    const previewQuery = new URLSearchParams({ preview: catalogue.id });
    if (catalogue.pr) previewQuery.set('pr', catalogue.pr);

    function savePr(pr?: string) {
        setPrs((previous) => ({ ...previous, [catalogue.id]: pr }));
        try {
            if (pr) window.localStorage.setItem(prStorageKey(catalogue.id), pr);
            else window.localStorage.removeItem(prStorageKey(catalogue.id));
        } catch {
            // The active demo remains usable when browser storage is unavailable.
        }
        setSettingsOpen(false);
    }

    return (
        <main>
            <Editor
                key={service.id}
                name="Content"
                value={value}
                onChange={({ target }) => setDrafts((previous) => ({ ...previous, [service.id]: target.value ?? '' }))}
                components={components}
                fragments={demoFragments}
                previewUrl={`./index.html?${previewQuery}`}
                autoFixAdapter={autoFixAdapter}
                visualModeEnabled
                defaultVisualMode
                toolbarActions={(
                    <Flex gap={2} wrap="wrap">
                        <Field.Root name="demo-service">
                            <SingleSelect
                                aria-label="Сервис предпросмотра"
                                size="S"
                                value={service.id}
                                onChange={(value) => {
                                    const next = demoCatalogues.find(({ id }) => id === value);
                                    if (next) {
                                        setSettingsOpen(false);
                                        setService(next);
                                    }
                                }}
                            >
                                {demoCatalogues.map(({ id, title }) => <SingleSelectOption key={id} value={id}>{title}</SingleSelectOption>)}
                            </SingleSelect>
                        </Field.Root>
                        <Modal.Root open={settingsOpen} onOpenChange={setSettingsOpen}>
                            <Modal.Trigger>
                                <Button size="S" variant="tertiary">
                                    Настроить предпросмотр PR{catalogue.pr ? ` #${catalogue.pr}` : ''}
                                </Button>
                            </Modal.Trigger>
                            {settingsOpen && <PreviewSettings title={service.title} pr={catalogue.pr} onSave={savePr} />}
                        </Modal.Root>
                    </Flex>
                )}
            />
        </main>
    );
}

export function App() {
    if (typeof window !== 'undefined') {
        const query = new URLSearchParams(window.location.search);
        const catalogue = demoCatalogues.find(({ id }) => id === query.get('preview'));
        if (catalogue) return <DemoPreview catalogue={{ ...catalogue, pr: demoPrNumber(query.get('pr')) }} />;
    }
    return <DesignSystemProvider locale="ru" theme={lightTheme}><EditorDemo /></DesignSystemProvider>;
}
