import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

/** @param {number} channel 0–255 */
function linear(channel) {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** @param {string} hex */
function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * linear((n >> 16) & 255) + 0.7152 * linear((n >> 8) & 255) + 0.0722 * linear(n & 255);
}

/** @param {string} a @param {string} b */
function contrast(a, b) {
  const lighter = Math.max(luminance(a), luminance(b));
  const darker = Math.min(luminance(a), luminance(b));
  return (lighter + 0.05) / (darker + 0.05);
}

const css = readFileSync(new URL('../../public/css/home.css', import.meta.url), 'utf8');
const root = css.slice(css.indexOf(':root'), css.indexOf('}', css.indexOf(':root')));
/** @type {Record<string, string>} */
const tokens = Object.fromEntries(
  [...root.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((match) => [match[1], match[2].toLowerCase()]),
);
const WHITE = '#ffffff';

/** Text on the surface it is actually painted on. Each must clear 4.5:1. */
const TEXT = [
  ['ink', 'panel'],
  ['ink', 'card'],
  ['ink', 'card-warm'],
  ['ink', 'paper'],
  ['ink', 'chip'],
  ['ink', 'pill'],
  ['ink', 'pill-hover'],
  ['taupe', 'panel'],
  ['taupe', 'card'],
  ['taupe', 'card-warm'],
  ['taupe', 'paper'],
  ['text-secondary', 'panel'],
  ['text-secondary', 'card'],
  ['text-secondary', 'card-warm'],
  ['text-secondary', 'paper'],
  ['text-secondary', 'chip'],
  ['text-muted', 'panel'],
  ['text-muted', 'card'],
  ['text-muted', 'card-warm'],
  ['text-muted', 'paper'],
  ['text-muted', 'chip'],
  ['placeholder', 'card'],
  ['placeholder', 'panel'],
  ['interim', 'card'],
  ['interim', 'card-warm'],
];

/** White label or icon on a filled control. */
const WHITE_ON = ['ink', 'taupe', 'end-call'];

/** The check is a mark, so it meets the 3:1 graphic threshold rather than 4.5:1. */
/** @type {[string, string, number][]} */
const GRAPHIC = [['check', 'chip', 3]];

/** Lines and the scene floor. They are not text colors. */
const NON_TEXT = ['border', 'border-soft', 'border-input', 'floor'];

test('every color token is classified, and text clears 4.5:1', () => {
  const classified = new Set([
    ...TEXT.flat(),
    ...WHITE_ON,
    ...GRAPHIC.map(([name]) => name),
    ...NON_TEXT,
  ]);
  assert.deepEqual([...classified].sort(), Object.keys(tokens).sort());

  for (const [fg, bg] of TEXT) {
    const ratio = contrast(tokens[fg], tokens[bg]);
    assert.ok(ratio >= 4.5, `${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
  }
  for (const bg of WHITE_ON) {
    const ratio = contrast(WHITE, tokens[bg]);
    assert.ok(ratio >= 4.5, `white on ${bg} is ${ratio.toFixed(2)}:1`);
  }
  for (const [fg, bg, minimum] of GRAPHIC) {
    const ratio = contrast(tokens[fg], tokens[bg]);
    assert.ok(ratio >= minimum, `${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
  }
});
