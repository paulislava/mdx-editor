import Typograf from 'typograf';

import { STYLE_TAG } from '../constants';

import Eyo from './eyo/lib/eyo';
import { formatCss, formatMdx } from './formatMdx';

export { formatMdx } from './formatMdx';

const tp = new Typograf({ locale: ['ru', 'en-US'] });
tp.enableRule('common/nbsp/afterNumber');
tp.disableRule('common/punctuation/quote');
tp.disableRule('common/space/afterExclamationMark');
tp.disableRule('common/space/delBeforePunctuation');

const TAB_STRING = '  ';

/* eslint-disable */
const styleRegexp = new RegExp(String.raw`<${STYLE_TAG}([\w\s!"'\/>:;,?{}#\[\]\.=\-\(\).]*?)\/>`, 'gm');
const attrsRegexp = /\n*(\s*)(.*?)=(("([^"]*?)")|('([^']*?)'))/gm;
/* eslint-enable */

function prefixStrings(text: string, prefix: string) {
    return text
        .split('\n')
        .map((line) => (line === '' ? TAB_STRING : `${prefix}${line}`))
        .join('\n');
}

async function formatHTML(html: string) {
    let result = await formatMdx(html);
    result = result.replace(/^-\s/gim, '* ');

    let tag;

    // eslint-disable-next-line no-cond-assign
    while ((tag = styleRegexp.exec(result)) !== null) {
        let tagResult = `<${STYLE_TAG}`;

        let attr;

        // eslint-disable-next-line no-cond-assign
        while ((attr = attrsRegexp.exec(tag[1])) !== null) {
            const space = attr[1];

            const attrContent = attr[5] || attr[7];

            let attrValue = '';

            if (attrContent) {
                // eslint-disable-next-line no-await-in-loop
                const formattedCss = await formatCss(attrContent).catch(() => attrContent);
                attrValue = `="\n${prefixStrings(formattedCss, space + TAB_STRING)}"`;
            }

            tagResult += `\n${space}${attr[2]}${attrValue}`;
        }

        tagResult += '\n/>';

        result = result.replace(tag[0], tagResult);
    }

    return result;
}

export const eyo = new Eyo();
eyo.dictionary.loadSafe();

export default function formatText(text: string) {
    return formatHTML(tp.execute(eyo.restore(text)));
}
