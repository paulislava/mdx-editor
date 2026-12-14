import { hoverTooltip, type Tooltip } from '@codemirror/view';
import { StateEffect, StateField } from '@codemirror/state';

import type { FixChange } from '../components/Editor/Editor.types';

import { highlightChanges } from './highlightChanges';

export const setChangesData = StateEffect.define<FixChange[]>();

export const changesDataField = StateField.define<FixChange[]>({
    create() {
        return [];
    },
    update(value, tr) {
        if (tr.docChanged) {
            value = [];
        }

        for (const effect of tr.effects) {
            if (effect.is(setChangesData)) {
                return effect.value;
            }
        }

        return value;
    },
});

function findChangeAt(changes: FixChange[], pos: number): FixChange | null {
    for (const change of changes) {
        if (pos >= change.from && pos <= change.to) {
            return change;
        }
    }

    return null;
}

export const changesHoverTooltip = hoverTooltip((view, pos) => {
    const decorations = view.state.field(highlightChanges);
    let hasMark = false;

    decorations.between(pos, pos, (from, to) => {
        if (pos >= from && pos <= to) {
            hasMark = true;
        }
    });

    if (!hasMark) {
        return null;
    }

    const storedChanges = view.state.field(changesDataField, false);

    if (storedChanges) {
        const change = findChangeAt(storedChanges, pos);

        if (change) {
            return {
                pos,
                above: true,
                create() {
                    const dom = document.createElement('div');
                    dom.className = 'cm-autofix-tooltip';
                    dom.textContent = change.explanation;

                    return { dom };
                },
            } as Tooltip;
        }
    }

    return null;
});
