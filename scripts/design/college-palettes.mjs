#!/usr/bin/env node
/**
 * College palettes (session F, step 6): one per school, shared by all its teams, generated from
 * ESPN's `color` and `alternateColor` (seed/college_schools.json) and tuned to the contrast rule
 * of seed/scripts/check_team_colors.py:
 *
 *   fill_hex            ESPN's primary, or its alternate when the primary is white or black
 *   on_fill_hex         white or the dark screen colour, whichever reads better on the fill
 *   primary_light_hex   the fill's hue, darkened until it clears 4.5:1 on #FFFFFF
 *   primary_dark_hex    the fill's hue, lightened until it clears 4.5:1 on #0E1115
 *   secondary_*         the alternate (rings and borders), white or black swapped for a grey
 *
 * Near-duplicates inside a conference are left alone (two maroons is the truth). Writes
 * seed/college_colors.json and prints the schools whose accents moved far from ESPN (a CIE76
 * distance over 25), which is the list for Dean's eye.
 *
 *   node scripts/design/college-palettes.mjs          # write
 *   node scripts/design/college-palettes.mjs --check  # fail if the file is out of date
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SCHOOLS = path.join(ROOT, 'seed/college_schools.json');
const OUT = path.join(ROOT, 'seed/college_colors.json');
const LIGHT = '#ffffff';
const DARK = '#0e1115';
const MIN = 4.5;
const FAR = 25;

const toRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (rgb) => '#' + rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
const lin = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const lum = (h) => {
  const [r, g, b] = toRgb(h).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function hslToRgb([h, s, l]) {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

function lab(h) {
  const [r, g, b] = toRgb(h).map(lin);
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}
export const distance = (a, b) => Math.hypot(...lab(a).map((v, i) => v - lab(b)[i]));

/** Walk the colour's lightness toward the screen's opposite until it clears MIN on `screen`. */
export function tune(hex, screen) {
  if (contrast(hex, screen) >= MIN) return hex;
  const [h, s, l0] = rgbToHsl(toRgb(hex));
  const darker = screen === LIGHT;
  // A saturated mid colour keeps more of itself lightened through a slightly lower saturation.
  for (let i = 1; i <= 100; i++) {
    const l = darker ? l0 * (1 - i / 100) : l0 + (1 - l0) * (i / 100);
    const out = toHex(hslToRgb([h, darker ? s : Math.min(s, 0.95), l]));
    if (contrast(out, screen) >= MIN) return out;
  }
  return darker ? '#000000' : '#ffffff';
}

const isBlankish = (h) => !h || distance(h, '#ffffff') < 6 || distance(h, '#000000') < 6;

export function palette(school) {
  const primary = school.color_hex;
  const alt = school.alternate_color_hex;
  let fill = primary;
  if (isBlankish(fill) && alt && !isBlankish(alt)) fill = alt;
  if (!fill) fill = '#5b6470'; // no colour anywhere: the neutral grey, said in the report
  const secondaryBase = fill === primary ? alt : primary;
  const second = isBlankish(secondaryBase) || !secondaryBase ? (distance(fill, '#000000') < 30 ? '#9aa3ad' : '#c7ccd2') : secondaryBase;
  const onFill = contrast('#ffffff', fill) >= contrast(DARK, fill) ? '#ffffff' : DARK;
  const row = {
    school_key: school.key,
    espn_school_id: school.espn_school_id,
    team: school.short_name,
    fill_hex: fill,
    on_fill_hex: onFill,
    primary_light_hex: tune(fill, LIGHT),
    secondary_light_hex: second,
    primary_dark_hex: tune(fill, DARK),
    secondary_dark_hex: second,
    source: 'espn_tuned',
  };
  const moved = Math.max(distance(row.primary_light_hex, fill), distance(row.primary_dark_hex, fill));
  return { row, moved, fellBack: fill !== primary };
}

function main() {
  const schools = JSON.parse(readFileSync(SCHOOLS, 'utf8'));
  const rows = [];
  const far = [];
  const fallbacks = [];
  for (const s of schools) {
    const { row, moved, fellBack } = palette(s);
    rows.push(row);
    if (moved > FAR) far.push([s.short_name, s.color_hex, row.primary_light_hex, row.primary_dark_hex, moved.toFixed(0)]);
    if (fellBack) fallbacks.push(`${s.short_name} (${s.color_hex ?? 'none'} -> ${row.fill_hex})`);
  }
  const doc = {
    _comment: [
      'College palettes, one per school; every team of the school wears it (team_colors rows per team).',
      'Generated by scripts/design/college-palettes.mjs from ESPN colours in seed/college_schools.json.',
      'Accents tuned to 4.5:1 on #FFFFFF (light) and #0E1115 (dark). No logos. Edit by rerunning, or by hand',
      'and then marking the row "source": "hand_tuned" so the next run keeps it.',
    ],
    schools: rows,
  };
  // Hand-tuned rows in the existing file survive a rerun.
  try {
    const prev = JSON.parse(readFileSync(OUT, 'utf8'));
    const hand = new Map(prev.schools.filter((r) => r.source === 'hand_tuned').map((r) => [r.school_key, r]));
    doc.schools = doc.schools.map((r) => hand.get(r.school_key) ?? r);
  } catch {
    /* first run */
  }
  const text = JSON.stringify(doc, null, 1) + '\n';
  if (process.argv.includes('--check')) {
    if (readFileSync(OUT, 'utf8') !== text) {
      console.error('seed/college_colors.json is out of date: rerun scripts/design/college-palettes.mjs');
      process.exit(1);
    }
  } else writeFileSync(OUT, text);
  console.log(`${rows.length} school palettes; ${fallbacks.length} took the alternate as the fill; ${far.length} moved more than ${FAR} from ESPN`);
  for (const f of far.sort((a, b) => b[4] - a[4])) console.log(`  far: ${f[0]} ESPN ${f[1]} -> light ${f[2]}, dark ${f[3]} (${f[4]})`);
  for (const f of fallbacks) console.log(`  alternate as fill: ${f}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
