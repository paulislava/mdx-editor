import { css, cssLanguage } from '@codemirror/lang-css';
import { LanguageSupport } from '@codemirror/language';
import type { Diagnostic } from '@codemirror/lint';

import { STYLE_TAG } from '../../constants';
import { formatCss } from '../../utils/formatMdx';

import { isAttributeName, quoteAttributeString, rawAttributeValue, type AttributeField } from './attributeForm';

export const cssAttributeLanguage = css();
const declarationsLanguage = cssLanguage.configure({ top: 'Styles' });
export const cssDeclarationsLanguage = new LanguageSupport(declarationsLanguage, cssAttributeLanguage.support);

export class CssAttributeError extends Error {
    constructor(name: string) {
        super(`Проверьте синтаксис CSS в атрибуте ${name}`);
    }
}

export function cssAttributeDiagnostics(source: string, declarationsOnly: boolean): Diagnostic[] {
    const tree = declarationsLanguage.parser.parse(source);
    const diagnostics: Diagnostic[] = [];
    tree.iterate({
        enter(node) {
            const colon = node.name === 'Declaration' && node.node.getChild(':');
            const hasEmptyValue = colon && !colon.nextSibling && !node.node.getChild('VariableName');
            const invalidDeclaration =
                declarationsOnly &&
                node.node.parent?.name === 'Styles' &&
                !['Declaration', 'Comment', ';'].includes(node.name) &&
                !node.type.isError;

            if (!node.type.isError && !hasEmptyValue && !invalidDeclaration) return;
            const from = Math.min(node.from, Math.max(0, source.length - 1));

            diagnostics.push({
                from,
                to: Math.min(source.length, Math.max(from + 1, node.to)),
                severity: 'error',
                message: hasEmptyValue
                    ? 'Укажите значение CSS-свойства'
                    : invalidDeclaration
                      ? 'Введите CSS-декларацию'
                      : 'Ошибка синтаксиса CSS',
            });

            return false;
        },
    });

    return diagnostics;
}

export function isCssAttribute(tag: string, attribute: string): boolean {
    return isAttributeName(attribute) && (tag === STYLE_TAG || attribute === 'style');
}

function cssProperty(name: string): string {
    if (name.startsWith('--')) return name;

    return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`).replace(/^ms-/, '-ms-');
}

function jsxProperty(name: string): string {
    if (name.startsWith('--')) return name;

    return name.replace(/^-ms-/, 'ms-').replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

function styleObject(field: AttributeField | undefined) {
    const value = field?.json;

    return value && !Array.isArray(value) ? value : undefined;
}

function restoreCssIndentation(field: AttributeField, value: string): string {
    const raw = rawAttributeValue(field).trim();

    if (!/^["']/.test(raw)) return value;
    const sourceLines = raw.slice(1, -1).split(/\r\n|\r|\n/);
    const valueLines = value.split(/\r\n|\r|\n/);

    if (sourceLines.length < 2 || sourceLines.length !== valueLines.length) return value;
    const indentation = sourceLines.map((line) => /^[ \t]*/.exec(line)?.[0] ?? '');
    const baseline = Math.min(
        ...sourceLines.slice(1).flatMap((line, index) => (line.trim() ? [indentation[index + 1].length] : [])),
    );

    // MDX trims the start of every continued line of a quoted attribute.
    return valueLines
        .map((line, index) => (index && sourceLines[index].trim() ? indentation[index].slice(baseline) + line : line))
        .join('\n')
        .trim();
}

export function readCssAttribute(field: AttributeField): { text: string; supported: boolean } {
    if (!field.present) return { text: '', supported: true };

    if (typeof field.value === 'string') return { text: restoreCssIndentation(field, field.value), supported: true };
    const object = styleObject(field);

    if (object && Object.values(object).every((value) => typeof value === 'string' || typeof value === 'number')) {
        return {
            text: Object.entries(object)
                .map(([name, value]) => `${cssProperty(name)}: ${value};`)
                .join('\n'),
            supported: true,
        };
    }

    return { text: rawAttributeValue(field), supported: false };
}

export async function formatCssAttribute(tag: string, field: AttributeField | undefined, input: string) {
    const text = input.trim();

    if (!text) return '';

    if (typeof field?.value === 'string' || (tag === STYLE_TAG && !styleObject(field))) {
        const formatted = await formatCss(text).catch(() => text);

        return quoteAttributeString(formatted.trimEnd(), true);
    }

    const formatted = await formatCss(`x {\n${text}\n}`);
    const root = cssAttributeLanguage.language.parser.parse(formatted).topNode;
    const rule = root.firstChild;
    const block = rule?.getChild('Block');

    if (!block || rule?.nextSibling) throw new Error('Введите CSS-декларации для атрибута style');
    const values = new Map<string, string | number>();
    const previous = styleObject(field);
    let invalid = false;

    block.cursor().iterate((node) => {
        if (node.type.isError) invalid = true;
    });

    if (invalid) throw new Error('Проверьте синтаксис CSS в атрибуте style');

    for (let node = block.firstChild; node; node = node.nextSibling) {
        if (!['{', '}', ';', 'Comment'].includes(node.name)) {
            const property = node.firstChild;
            const separator = property?.nextSibling;

            if (node.name !== 'Declaration' || !property || separator?.name !== ':') {
                throw new Error('Введите CSS-декларации для атрибута style');
            }

            const name = jsxProperty(formatted.slice(property.from, property.to));
            const value = formatted.slice(separator.to, node.to).trim();
            const oldValue = previous?.[name];

            if (!value) throw new Error(`Введите CSS-значение для ${name}`);
            values.set(name, typeof oldValue === 'number' && String(oldValue) === value ? oldValue : value);
        }
    }

    return `{${JSON.stringify(Object.fromEntries(values))}}`;
}
