#!/usr/bin/env node
/**
 * Rebuild living-dc-card.webp from the Living DC OG still (Jefferson Memorial).
 * Crops the text-free upper region — not social.mjs’s title overlay — then scales
 * to 486×340 to match how-close-card.webp.
 *
 * Source: living-dc cities/dc/static/media/social.jpg (Jefferson OG branch).
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE =
  'https://raw.githubusercontent.com/asbadatala/living-dc/cursor/og-image-jefferson-e773/cities/dc/static/media/social.jpg';
const OUT = fileURLToPath(new URL('../public/objects/projects/living-dc-card.webp', import.meta.url));
const TMP = join(tmpdir(), 'living-dc-social.jpg');

if (!existsSync(OUT)) {
  console.error('expected output path missing:', OUT);
  process.exit(1);
}

execFileSync('curl', ['-fsSL', '-o', TMP, SOURCE], { stdio: 'inherit' });
execFileSync(
  'ffmpeg',
  ['-y', '-i', TMP, '-vf', 'crop=640:448:300:0,scale=486:340:flags=lanczos', '-quality', '85', OUT],
  { stdio: 'inherit' },
);
console.log('wrote', OUT);