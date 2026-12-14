const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const styles = readFileSync(path.join(__dirname, '../src/components/FragmentsPopup/FragmentsPopup.styled.ts'), 'utf8');

function ruleFor(component) {
    const match = styles.match(new RegExp(`export const ${component} = styled\\.\\w+\x60([^\x60]+)\x60`));
    assert.ok(match, `${component} must have a style rule`);
    return match[1];
}

function rgb(hex) {
    const value = hex.replace('#', '');
    const expanded = value.length === 3 ? [...value].map((digit) => digit + digit).join('') : value;
    return [0, 2, 4].map((offset) => parseInt(expanded.slice(offset, offset + 2), 16));
}

function luminance(color) {
    const channels = rgb(color).map((channel) => {
        const normalized = channel / 255;
        return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

test('fragment title and description stay readable regardless of the Strapi theme', () => {
    const background = ruleFor('Fragment').match(/background:\s*(#[\da-f]{3,6})/i)?.[1];
    assert.ok(background, 'fragment card must have an explicit background');

    for (const component of ['FragmentTitle', 'Description']) {
        const rule = ruleFor(component);
        const foreground = rule.match(/color:\s*(#[\da-f]{3,6})/i)?.[1];
        assert.ok(foreground, `${component} must set its own color instead of inheriting the Strapi theme`);

        const opacity = Number(rule.match(/opacity:\s*([\d.]+)/)?.[1] ?? 1);
        const blended = rgb(foreground).map((channel, index) =>
            Math.round(channel * opacity + rgb(background)[index] * (1 - opacity)),
        );
        const blendedHex = `#${blended.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
        const contrast = (luminance(background) + 0.05) / (luminance(blendedHex) + 0.05);
        assert.ok(contrast >= 4.5, `${component} contrast must be at least 4.5:1; got ${contrast.toFixed(2)}:1`);
    }
});
