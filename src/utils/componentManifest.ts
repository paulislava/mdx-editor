import type { MdxComponentDefinition } from '../components/Editor/Editor.types';

export const GRAPHQL_TYPENAME = '__typename';

export function componentAttributes(component?: MdxComponentDefinition) {
    const attributes = Array.isArray(component) ? component : component?.attributes ?? [];

    return attributes.filter((attribute) => attribute.name !== GRAPHQL_TYPENAME);
}

export function componentDescription(component?: MdxComponentDefinition) {
    return Array.isArray(component) ? undefined : component?.description?.trim() || undefined;
}
