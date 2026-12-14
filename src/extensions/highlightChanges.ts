import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';

import type { FixChange } from '../components/Editor/Editor.types';

export const setChangesEffect = StateEffect.define<FixChange[]>();

const changeDecoration = Decoration.mark({ class: 'cm-autofix-change' });

export const highlightChanges = StateField.define<DecorationSet>({
    create() {
        return Decoration.none;
    },

    update(deco, tr) {
        // При любом ручном изменении документа — очищаем подсветку
        if (tr.docChanged) {
            deco = Decoration.none;
        }

        deco = deco.map(tr.changes);

        for (const effect of tr.effects) {
            if (effect.is(setChangesEffect)) {
                const changes = effect.value;

                if (changes.length === 0) {
                    return Decoration.none;
                }

                return Decoration.set(
                    changes
                        .filter(
                            (change) =>
                                Number.isInteger(change.from) &&
                                Number.isInteger(change.to) &&
                                change.from >= 0 &&
                                change.from < tr.newDoc.length &&
                                change.to > change.from,
                        )
                        .map((change) => changeDecoration.range(change.from, Math.min(change.to, tr.newDoc.length))),
                    true,
                );
            }
        }

        return deco;
    },

    provide: (field) => EditorView.decorations.from(field),
});
