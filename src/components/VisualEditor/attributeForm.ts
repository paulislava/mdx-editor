export type AttributeDefinition = {
    name: string;
    type?: string;
    possibleValues?: readonly (string | number | boolean)[];
    possibleTypes?: readonly string[];
    valueDescriptions?: readonly { value: string | number | boolean; description: string }[];
    description?: string | null;
};
export type AttributeField = AttributeDefinition & {
    value: string | number | boolean | undefined;
    complex: boolean;
    present: boolean;
    raw?: string;
    start?: number;
    end?: number;
};
type Attr = {
    type: string;
    name?: string;
    value?:
        | null
        | string
        | {
              data?: {
                  estree?: {
                      body?: {
                          expression?: {
                              type?: string;
                              value?: unknown;
                              operator?: string;
                              argument?: { type?: string; value?: unknown };
                          };
                      }[];
                  };
              };
          };
    position?: { start: { offset?: number }; end: { offset?: number } };
};

async function parseOpening(opening: string) {
    const name = /^<([A-Za-z][\w.:-]*)/.exec(opening)?.[1];

    if (!name) throw new Error('Некорректный открывающий тег');
    const { parseVisualMdx } = await import('@paulislava/mdx-editor-frontend/visual-parser');
    const sample = opening + (/\/\s*>$/.test(opening) ? '' : `</${name}>`);
    const find = (node: ReturnType<typeof parseVisualMdx>): ReturnType<typeof parseVisualMdx> | undefined =>
        node.name === name ? node : node.children?.map(find).find(Boolean);
    const node = find(parseVisualMdx(sample));

    if (!node) throw new Error('Некорректный открывающий тег');

    return (node.attributes ?? []) as Attr[];
}

function literal(attr: Attr): string | number | boolean | undefined {
    if (attr.value === null) return true;

    if (typeof attr.value === 'string') return attr.value;
    const body = attr.value?.data?.estree?.body;

    if (body?.length !== 1) return undefined;
    const { expression } = body[0];

    if (expression?.type === 'Literal' && ['string', 'number', 'boolean'].includes(typeof expression.value)) {
        return expression.value as string | number | boolean;
    }

    if (
        expression?.type === 'UnaryExpression' &&
        expression.operator === '-' &&
        expression.argument?.type === 'Literal' &&
        typeof expression.argument.value === 'number'
    ) {
        return -expression.argument.value;
    }

    return undefined;
}

export async function readAttributeFields(
    opening: string,
    definitions: readonly AttributeDefinition[],
): Promise<AttributeField[]> {
    const attrs = await parseOpening(opening);

    let spread = 0;
    const entries = attrs.map((attr) => ({
        attr,
        name: attr.type === 'mdxJsxExpressionAttribute' ? `...#${++spread}` : attr.name,
    }));
    const named = [...definitions];
    entries.forEach(({ name }) => {
        if (name && !named.some((definition) => definition.name === name)) named.push({ name });
    });

    return named.map((definition) => {
        const matches = entries.filter((entry) => entry.name === definition.name).map((entry) => entry.attr);
        const value = matches.length === 1 && matches[0].type === 'mdxJsxAttribute' ? literal(matches[0]) : undefined;
        const start = matches[0]?.position?.start.offset;
        const end = matches[0]?.position?.end.offset;

        return {
            ...definition,
            value,
            present: matches.length > 0,
            complex: matches.length > 1 || (matches.length === 1 && value === undefined),
            ...(start != null && end != null ? { start, end, raw: opening.slice(start, end) } : {}),
        };
    });
}

export function applyRawAttributeFields(
    opening: string,
    fields: AttributeField[],
    edits: Record<string, string>,
): string {
    let result = opening;
    const changes = fields
        .filter(
            (field) =>
                field.start != null && field.end != null && Object.prototype.hasOwnProperty.call(edits, field.name),
        )
        .sort((a, b) => b.start - a.start);
    for (const field of changes) result = result.slice(0, field.start) + edits[field.name] + result.slice(field.end);

    return result;
}

export function isAttributeName(name: string): boolean {
    return /^[A-Za-z_$][\w$:.-]*$/.test(name);
}

function appendAttribute(opening: string, attribute: string): string {
    const end = /\s*\/?\s*>$/.exec(opening)?.index;

    if (end == null) throw new Error('Некорректный открывающий тег');

    return `${opening.slice(0, end)} ${attribute}${opening.slice(end)}`;
}

export async function insertRawAttributes(opening: string, entries: { name: string; raw: string }[]): Promise<string> {
    if (!entries.length) return opening;

    const attributes = await Promise.all(
        entries.map(async ({ name, raw }) => {
            if (!isAttributeName(name)) throw new Error('Недопустимое имя атрибута');

            const replacement = `${name}=${raw.trim()}`;
            const [attribute, extra] = await parseOpening(`<Component ${replacement} />`);

            if (extra || attribute?.name !== name) throw new Error(`Укажите одно JSX-значение для ${name}`);

            return replacement;
        }),
    );

    return appendAttribute(opening, attributes.join(' '));
}

export async function setAttributeField(
    opening: string,
    name: string,
    value: string | number | boolean | undefined,
): Promise<string> {
    if (!isAttributeName(name) || (typeof value === 'number' && !Number.isFinite(value))) {
        throw new Error('Недопустимое значение атрибута');
    }
    const attrs = await parseOpening(opening);
    const matches = attrs.filter((attr) => attr.type === 'mdxJsxAttribute' && attr.name === name);

    if (matches.length > 1 || (matches.length && literal(matches[0]) === undefined)) {
        throw new Error('Измените выражение в исходном коде');
    }
    const replacement = value === undefined ? '' : `${name}={${JSON.stringify(value)}}`;

    if (matches.length) {
        const start = matches[0].position?.start.offset;
        const end = matches[0].position?.end.offset;

        if (start == null || end == null || end > opening.length) {
            throw new Error('Не удалось определить границы атрибута');
        }

        return opening.slice(0, start) + replacement + opening.slice(end);
    }

    if (value === undefined) return opening;

    return appendAttribute(opening, replacement);
}
