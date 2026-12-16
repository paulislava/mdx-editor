import { Dictionary as EditorDictionary } from '../src/utils/eyo/lib/dictionary';

// The standalone demo has no site-wide dictionary asset.
export class Dictionary extends EditorDictionary {
    async loadSafe() {
        this.set(['ещё', 'всё']);
    }
}
