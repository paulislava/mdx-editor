import type { AutoFixAdapter, FixChange, Fragment, MdxComponents, MdxRenderError } from '../src/components/Editor/Editor.types';
import type { VisualMdxNode } from '../src/components/VisualEditor/model';

const tone = {
    name: 'tone',
    type: 'string',
    description: 'Цвет выделения',
    possibleValues: ['neutral', 'accent'],
};

export const demoCatalogues = [
    { id: 'guide', title: 'Справочный центр', component: 'Notice', description: 'Заметка в справочной статье' },
    { id: 'journal', title: 'Журнал продукта', component: 'Highlight', description: 'Выделение в журнале продукта' },
] as const;

export type DemoCatalogue = (typeof demoCatalogues)[number] & { pr?: string };

function prComponent(catalogue: DemoCatalogue) {
    return catalogue.pr ? `${catalogue.component}Preview` : undefined;
}

export function hasDemoComponent(catalogue: DemoCatalogue, component: string) {
    return component === catalogue.component || component === prComponent(catalogue);
}

export function demoPrNumber(value: string | null) {
    return value && /^[1-9][0-9]{0,8}$/.test(value) ? value : undefined;
}

export function demoComponents(catalogue: DemoCatalogue): MdxComponents {
    const components: MdxComponents = { [catalogue.component]: { description: catalogue.description, attributes: [tone] } };
    const component = prComponent(catalogue);
    if (component) components[component] = { description: `Образец компонента для PR #${catalogue.pr}`, attributes: [tone] };
    return components;
}

export const demoFragments: Fragment[] = [
    {
        documentId: 'demo-checklist',
        Title: 'Контрольный список',
        Description: 'Повторно используемый список',
        Content: '- Проверьте заголовок.\n- Откройте предпросмотр.',
    },
];

export function demoSource({ component }: DemoCatalogue) {
    return [
        '# Черновик статьи',
        'Измените текст, добавьте компонент или вставьте фрагмент.',
        `<${component} tone="info">Цвет этой заметки можно автоисправить.</${component}>`,
        '{/* mdx-fragment:demo-checklist */}',
    ].join('\n\n');
}

const unsupportedTone = 'demo-unsupported-tone';

export async function inspectDemo(source: string, catalogue: DemoCatalogue) {
    const { parseVisualMdx } = await import('@paulislava/mdx-editor-frontend/visual-parser');
    const diagnostics: MdxRenderError[] = [];
    const changes: FixChange[] = [];
    let tree: VisualMdxNode;

    function visit(node: VisualMdxNode) {
        if (node.name && (node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement')) {
            if (!hasDemoComponent(catalogue, node.name)) {
                diagnostics.push({
                    message: `Компонент «${node.name}» отсутствует в каталоге.`,
                    ruleId: 'demo-unknown-component',
                    ...node.position?.start,
                });
            } else {
                const attribute = node.attributes?.find((item) => item.name === 'tone');
                const from = attribute?.position?.start.offset;
                const to = attribute?.position?.end.offset;
                if (typeof attribute?.value === 'string' && !tone.possibleValues.includes(attribute.value)) {
                    diagnostics.push({
                        message: 'Выберите цвет neutral или accent.',
                        ruleId: unsupportedTone,
                        ...attribute.position?.start,
                    });
                    if (attribute.value === 'info' && from !== undefined && to !== undefined) {
                        changes.push({
                            from,
                            to,
                            originalText: source.slice(from, to),
                            fixedText: 'tone="accent"',
                            explanation: 'Заменить демонстрационное значение info на accent.',
                        });
                    }
                }
            }
        }
        node.children?.forEach(visit);
    }

    try {
        tree = parseVisualMdx(source);
        visit(tree);
    } catch (error) {
        diagnostics.push({ message: error.message, line: error.line, column: error.column });
    }
    return { tree, diagnostics, changes };
}

export function demoAutoFix(catalogue: DemoCatalogue): AutoFixAdapter {
    async function fix(source: string, diagnostic?: MdxRenderError) {
        const report = await inspectDemo(source, catalogue);
        const changes = diagnostic
            ? report.changes.filter(({ from }) => {
                const lines = source.slice(0, from).split(/\r\n|\n|\r/);
                return (
                    diagnostic.ruleId === unsupportedTone &&
                    diagnostic.line === lines.length &&
                    diagnostic.column === lines.at(-1).length + 1
                );
            })
            : report.changes;
        const fixedSource = [...changes].reverse().reduce(
            (value, { from, to, fixedText }) => value.slice(0, from) + fixedText + value.slice(to),
            source,
        );

        return { fixedSource, changes };
    }
    return { fix: (source) => fix(source), fixError: fix };
}
