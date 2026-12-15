import type { Expression } from 'estree';

import { GRAPHQL_TYPENAME } from '../../utils/componentManifest';

export type AttributeDefinition = {
    name: string;
    required?: boolean;
    type?: string;
    possibleValues?: readonly (string | number | boolean)[];
    possibleTypes?: readonly string[];
    valueDescriptions?: readonly { value: string | number | boolean; description: string }[];
    description?: string | null;
};
type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
type JsonContainer = JsonValue[] | { [key: string]: JsonValue };

export type AttributeField = AttributeDefinition & {
    value: string | number | boolean | undefined;
    json?: JsonContainer;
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
                          expression?: Expression;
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

function jsonLiteral(node?: Expression | null): JsonValue | undefined {
    if (!node) return undefined;

    if (node.type === 'Literal') {
        const { value } = node;

        if (value === null) return null;

        if (
            typeof value === 'string' ||
            typeof value === 'boolean' ||
            (typeof value === 'number' && Number.isFinite(value))
        ) {
            return value;
        }
    }

    if (node.type === 'UnaryExpression' && node.operator === '-') {
        const value = jsonLiteral(node.argument);

        if (typeof value === 'number') return -value;
    }

    if (node.type === 'ArrayExpression') {
        const values = node.elements.map((item) => (item?.type === 'SpreadElement' ? undefined : jsonLiteral(item)));

        if (values.every((value): value is JsonValue => value !== undefined)) return values;
    }

    if (node.type === 'ObjectExpression') {
        const entries = new Map<string, JsonValue>();

        for (const property of node.properties) {
            if (property.type !== 'Property' || property.computed || property.kind !== 'init' || property.method) {
                return undefined;
            }
            const { key, value } = property;
            const name = key.type === 'Identifier' ? key.name : key.type === 'Literal' ? key.value : undefined;

            if (typeof name !== 'string' && typeof name !== 'number') return undefined;

            if (String(name) === '__proto__' || entries.has(String(name))) return undefined;

            const item = jsonLiteral(value as Expression);

            if (item === undefined) return undefined;
            entries.set(String(name), item);
        }

        return Object.fromEntries(entries);
    }

    return undefined;
}

function structuredLiteral(attribute?: Attr): JsonContainer | undefined {
    const literalValue = attribute?.value;

    if (!literalValue || typeof literalValue !== 'object') return undefined;
    const expression = literalValue.data?.estree?.body?.[0]?.expression;

    if (expression?.type !== 'ArrayExpression' && expression?.type !== 'ObjectExpression') return undefined;
    const value = jsonLiteral(expression);

    return value && typeof value === 'object' ? value : undefined;
}

export function formatAttributeJson(text: string, kind: 'array' | 'object' | 'either'): string {
    const value = JSON.parse(text, (key, entry: unknown) => {
        if (key === '__proto__') throw new Error('Ключ __proto__ доступен в режиме JSX');

        if (typeof entry === 'number' && !Number.isFinite(entry)) throw new Error('Число вне диапазона JSON');

        return entry;
    }) as unknown;

    if (value === null || typeof value !== 'object') throw new Error('Введите массив или объект JSON');

    if (kind === 'array' && !Array.isArray(value)) throw new Error('Введите массив JSON');

    if (kind === 'object' && Array.isArray(value)) throw new Error('Введите объект JSON');

    return `{${JSON.stringify(value)}}`;
}

export async function readAttributeFields(
    opening: string,
    definitions: readonly AttributeDefinition[],
): Promise<AttributeField[]> {
    const attrs = (await parseOpening(opening)).filter((attribute) => attribute.name !== GRAPHQL_TYPENAME);

    let spread = 0;
    const entries = attrs.map((attr) => ({
        attr,
        name: attr.type === 'mdxJsxExpressionAttribute' ? `...#${++spread}` : attr.name,
    }));
    const known = new Map(
        definitions
            .filter((definition) => definition.name !== GRAPHQL_TYPENAME)
            .map((definition) => [definition.name, definition]),
    );
    const named = new Map<string, AttributeDefinition>();
    entries.forEach(({ name }) => {
        if (name && !named.has(name)) named.set(name, known.get(name) ?? { name });
    });
    known.forEach((definition, name) => {
        if (!named.has(name)) named.set(name, definition);
    });

    return Array.from(named.values(), (definition) => {
        const matches = entries.filter((entry) => entry.name === definition.name).map((entry) => entry.attr);
        const value = matches.length === 1 && matches[0].type === 'mdxJsxAttribute' ? literal(matches[0]) : undefined;
        const json = matches.length === 1 ? structuredLiteral(matches[0]) : undefined;
        const start = matches[0]?.position?.start.offset;
        const end = matches[0]?.position?.end.offset;

        return {
            ...definition,
            value,
            present: matches.length > 0,
            json,
            complex: matches.length > 1 || (matches.length === 1 && value === undefined && json === undefined),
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

export async function reorderAttributeFields(opening: string, order: readonly string[]): Promise<string> {
    // Each visible slot is replaced in place so hidden attributes and whitespace stay in the tag.
    const fields = (await readAttributeFields(opening, [])).filter(({ name }) => order.includes(name));
    const orderedFields = order.flatMap((name) => fields.filter((field) => field.name === name));
    const replacements = Object.fromEntries(fields.map(({ name }, index) => [name, orderedFields[index].raw ?? '']));

    return applyRawAttributeFields(opening, fields, replacements);
}

export function isAttributeName(name: string): boolean {
    return /^[A-Za-z_$][\w$:.-]*$/.test(name);
}

function appendAttribute(opening: string, attribute: string): string {
    if (!opening.endsWith('>')) throw new Error('Некорректный открывающий тег');

    const beforeCloser = opening.slice(0, -1).trimEnd();
    const prefix = beforeCloser.endsWith('/') ? beforeCloser.slice(0, -1).trimEnd() : beforeCloser;

    return `${prefix} ${attribute}${opening.slice(prefix.length)}`;
}

export function rawAttributeValue(field: AttributeField): string {
    if (!field.raw) return '';

    return isAttributeName(field.name) ? field.raw.slice(field.name.length).replace(/^\s*=\s*/, '') : field.raw;
}

export function javascriptAttributeValue(field: AttributeField): string {
    const source = rawAttributeValue(field).trim();

    if (source.startsWith('{') && source.endsWith('}')) return source.slice(1, -1);

    if (typeof field.value === 'string') return field.value;

    if (field.value === true && !source) return 'true';

    return source;
}

export function quoteAttributeString(value: string, preserveLineBreaks = false): string {
    const escaped = value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    const text = preserveLineBreaks ? escaped : escaped.replace(/\r/g, '&#13;').replace(/\n/g, '&#10;');

    return `"${text}"`;
}

export async function encodeJavascriptAttributeValue(input: string): Promise<string> {
    const source = input.trim();

    if (!source) return '';
    const expression = `{${source}}`;

    if (/^["']/.test(source)) {
        try {
            const [attribute] = await parseOpening(`<Component value=${expression} />`);
            const value = literal(attribute);

            if (typeof value === 'string') return quoteAttributeString(value);
        } catch {
            // An unfinished string can still appear in the live opening tag.
        }
    }

    return expression;
}

export function renameAttribute(field: AttributeField, name: string): string {
    if (!isAttributeName(name)) throw new Error('Недопустимое имя атрибута');

    return name + (field.raw?.slice(field.name.length) ?? '');
}

export async function formatRawAttribute(name: string, raw: string, forPreview = false): Promise<string> {
    if (!isAttributeName(name)) throw new Error('Недопустимое имя атрибута');

    const value = raw.trim();

    if (!value) return name;
    const number = Number(value);
    let expression = value;

    if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) {
        if (!Number.isFinite(number)) throw new Error('Число вне диапазона JSX');
        expression = `{${Object.is(number, -0) ? '-0' : number}}`;
    } else if (!/^["'{]/.test(value)) {
        expression = quoteAttributeString(raw);
    }
    const replacement = `${name}=${expression}`;

    if (forPreview) return replacement;
    const [attribute, extra] = await parseOpening(`<Component ${replacement} />`);

    if (extra || attribute?.name !== name) throw new Error(`Укажите одно JSX-значение для ${name}`);

    return replacement;
}

export async function insertRawAttributes(
    opening: string,
    entries: { name: string; raw: string }[],
    forPreview = false,
): Promise<string> {
    if (!entries.length) return opening;

    const attributes = await Promise.all(entries.map(({ name, raw }) => formatRawAttribute(name, raw, forPreview)));

    return appendAttribute(opening, attributes.join(' '));
}

export async function setAttributeField(
    opening: string,
    name: string,
    value: string | number | boolean | undefined,
    asFlag = false,
): Promise<string> {
    if (!isAttributeName(name) || (typeof value === 'number' && !Number.isFinite(value))) {
        throw new Error('Недопустимое значение атрибута');
    }
    const attrs = await parseOpening(opening);
    const matches = attrs.filter((attr) => attr.type === 'mdxJsxAttribute' && attr.name === name);

    if (matches.length > 1 || (!asFlag && matches.length && literal(matches[0]) === undefined)) {
        throw new Error('Измените выражение в исходном коде');
    }
    let replacement = '';

    if (value !== undefined) {
        if (asFlag && value === true) replacement = name;
        else if (typeof value === 'string') replacement = `${name}=${quoteAttributeString(value)}`;
        else replacement = `${name}={${JSON.stringify(value)}}`;
    }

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
