/**
 * The sport registry (docs/prompts/college/00_foundation.md, step 3). Every table in the code
 * that is keyed by sport must have a real row for every sport in `SPORTS`, or an entry in
 * ALLOWLIST saying why not and who fills it. It replaces grepping for `'mlb' | 'nfl'`.
 *
 * Three ways it fails:
 *   1. a sport has no row (or only a `pending()` placeholder) and no allowlist entry;
 *   2. an allowlist entry whose row is now real: delete the entry, the work is done;
 *   3. a sport in COMPLETE still has an entry. Sessions A, B and C add their sports to COMPLETE
 *      as their last step, which turns every leftover entry into a failure.
 *
 * It also scans the source for a hand-written list of the four pro sports, the shape a new
 * sport silently misses. Each one found must be in LITERAL_LISTS with its reason.
 *
 * The SQL half (tables and functions keyed by sport_id) is pgTAP `101_sport_registry`.
 */

import {
  ELO_PARAMS,
  EVENT_BY_SPORT,
  GOOD_GAME_RULES,
  LOCK_RULES as CORE_LOCK_RULES,
  MOMENT_DETECTORS,
  SCHEDULED_WINDOWS,
  SITE_LABEL,
  SPORTS,
  SPORT_LABEL,
  SPORT_SHORT_LABEL,
  THREE_WAY_PARAMS,
  VENUE_NOUN,
  pendingNote,
  type Sport,
} from '@jinx/core';

import { LOCK_NOTE_COPY, LOCK_RULES, LOCK_RULE_COPY } from '../../checkin/lock';
import { EGG_SPORTS } from '../../eggs/live';
import { CLIENT_LIVE_FEEDS } from '../../live/feeds';
import { CHART_LABELS } from '../../relive/useReliveGame';

// The mobile tsconfig carries no node types (copy.test.ts does the same).
declare const __dirname: string;
declare function require(id: string): unknown;
type Dirent = { name: string; isDirectory(): boolean };
const fs = require('node:fs') as {
  existsSync: (p: string) => boolean;
  readFileSync: (p: string, enc: string) => string;
  readdirSync: (p: string, opts: { withFileTypes: true }) => Dirent[];
};
const path = require('node:path') as {
  join: (...parts: string[]) => string;
  resolve: (...parts: string[]) => string;
  relative: (from: string, to: string) => string;
};

const TABLES: Record<string, Readonly<Record<string, unknown>>> = {
  'core SPORT_LABEL': SPORT_LABEL,
  'core SPORT_SHORT_LABEL': SPORT_SHORT_LABEL,
  'core VENUE_NOUN': VENUE_NOUN,
  'core GOOD_GAME_RULES': GOOD_GAME_RULES,
  'core LOCK_RULES': CORE_LOCK_RULES,
  'core ELO_PARAMS + THREE_WAY_PARAMS': { ...ELO_PARAMS, ...THREE_WAY_PARAMS },
  'core MOMENT_DETECTORS': MOMENT_DETECTORS,
  'core EVENT_BY_SPORT (scoring copy)': EVENT_BY_SPORT,
  'core SCHEDULED_WINDOWS (reactions)': SCHEDULED_WINDOWS,
  'core SITE_LABEL (highlights)': SITE_LABEL,
  'app LOCK_RULES (check-in)': LOCK_RULES,
  'app LOCK_RULE_COPY': LOCK_RULE_COPY,
  'app LOCK_NOTE_COPY': LOCK_NOTE_COPY,
  'app EGG_SPORTS': EGG_SPORTS,
  'app CLIENT_LIVE_FEEDS': CLIENT_LIVE_FEEDS,
  'app CHART_LABELS (Relive)': CHART_LABELS,
};

const A = 'filled by session A (college football)';
const B = 'filled by session B (college basketball)';
const C = 'filled by session C (college soccer)';
const college = (table: string, a = A, b = B, c = C): Record<string, string> => ({
  [`${table}|ncaaf`]: a,
  [`${table}|ncaamb`]: b,
  [`${table}|ncaawb`]: b,
  [`${table}|ncaams`]: c,
  [`${table}|ncaaws`]: c,
});
const NO_LIVE_SOCCER = 'no live feed for college soccer (03_soccer.md): leave it out, say so';

/** "table|sport" -> why it has no real row yet. */
const ALLOWLIST: Record<string, string> = {
  // Pro gaps that are deliberate, kept here so they stay visible.
  'app CLIENT_LIVE_FEEDS|mlb': 'MLB live state is server-side (mlb-live writes game_live_state)',
  ...college('core GOOD_GAME_RULES'),
  ...college('core LOCK_RULES'),
  ...college('core ELO_PARAMS + THREE_WAY_PARAMS'),
  ...college(
    'core MOMENT_DETECTORS',
    A,
    B,
    `${C}: no events in the soccer feed, so none, said plainly`,
  ),
  ...college(
    'core EVENT_BY_SPORT (scoring copy)',
    A,
    B,
    `${C}: no scoring plays in the soccer feed`,
  ),
  ...college('core SCHEDULED_WINDOWS (reactions)', A, B, `${C}: ${NO_LIVE_SOCCER}`),
  ...college(
    'core SITE_LABEL (highlights)',
    `${A}: until then it falls back to MLB.com`,
    `${B}: until then it falls back to MLB.com`,
    `${C}: until then it falls back to MLB.com`,
  ),
  ...college(
    'app LOCK_RULES (check-in)',
    `${A}: until then it falls back to MLB's rule`,
    `${B}: until then it falls back to MLB's rule`,
    `${C}: until then it falls back to MLB's rule`,
  ),
  ...college('app LOCK_RULE_COPY'),
  ...college('app LOCK_NOTE_COPY'),
  ...college('app EGG_SPORTS', A, B, `${C}: ${NO_LIVE_SOCCER}`),
  ...college('app CLIENT_LIVE_FEEDS', A, B, `${C}: ${NO_LIVE_SOCCER}`),
  ...college('app CHART_LABELS (Relive)', A, B, `${C}: no Relive for college soccer`),
};

/** Sports whose rows must all be real. A, B and C each add theirs as their last step. */
const COMPLETE: readonly Sport[] = ['mlb', 'nfl', 'nba', 'mls'];

function realRow(table: Readonly<Record<string, unknown>>, sport: string): boolean {
  if (!Object.prototype.hasOwnProperty.call(table, sport)) return false;
  const row = table[sport];
  return row != null && row !== '' && pendingNote(row) === null;
}

describe('sport registry', () => {
  it('every sport-keyed table has a real row for every sport, or an allowlist entry', () => {
    const missing: string[] = [];
    for (const [name, table] of Object.entries(TABLES))
      for (const sport of SPORTS)
        if (!realRow(table, sport) && !ALLOWLIST[`${name}|${sport}`])
          missing.push(`${name}|${sport}`);
    expect(missing).toEqual([]);
  });

  it('has no stale allowlist entries: a row that became real leaves the list', () => {
    const stale = Object.keys(ALLOWLIST).filter((key) => {
      const [name, sport] = key.split('|') as [string, string];
      const table = TABLES[name];
      if (!table) return true; // an entry for a table the registry no longer lists
      return realRow(table, sport);
    });
    expect(stale).toEqual([]);
  });

  it('a sport marked complete has no allowlist entries left', () => {
    const left = Object.keys(ALLOWLIST).filter((key) =>
      (COMPLETE as readonly string[]).includes(key.split('|')[1]!),
    );
    // MLB's live feed is the one deliberate pro gap.
    expect(left).toEqual(['app CLIENT_LIVE_FEEDS|mlb']);
  });

  it('labels name the sport, never an association', () => {
    for (const sport of SPORTS) {
      expect(SPORT_LABEL[sport]).not.toMatch(/NCAA|NAIA/);
      expect(SPORT_SHORT_LABEL[sport]).not.toMatch(/NCAA|NAIA/);
    }
  });
});

// ---------------------------------------------------------------------------------------------

const REPO = path.resolve(__dirname, '../../../../../..');
const ROOTS = ['packages/core/src', 'apps/mobile/src', 'ingest/src', 'supabase/functions'];
const SKIP = /(__tests__|\.test\.|node_modules|_shared|database\.types)/;
// The four pro sports written out by hand, in any order or quoting: a list a new sport misses.
const LITERAL = /\[\s*(['"](mlb|nfl|nba|mls)['"]\s*,\s*){3}['"](mlb|nfl|nba|mls)['"]\s*\]/;

/** file -> why its hand-written list stays. Fix the list, or say why it is pros only. */
const LITERAL_LISTS: Record<string, string> = {
  'apps/mobile/src/app/(tabs)/(passport)/passport/new-goal.tsx': `goal builder's league chips: ${A}, ${B}, ${C}`,
  'apps/mobile/src/features/games/ui/LogSegment.tsx': `log sheet league chips: ${A}, ${B}, ${C}`,
  'apps/mobile/src/features/games/search/SearchScreen.tsx': `search league filter: ${A}, ${B}, ${C}`,
  'apps/mobile/src/features/onboarding/ui/wall/types.ts': `welcome wall sports (D8 makes college eligible): ${A}, ${B}`,
  'apps/mobile/src/features/wrapped/seasons.ts': `Wrapped sports: ${A}, ${B}; ${C} has no Wrapped`,
};

function walk(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (SKIP.test(full)) continue;
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
}

describe('hand-written sport lists', () => {
  const files: string[] = [];
  for (const root of ROOTS) walk(path.join(REPO, root), files);
  const found = files
    .filter((f) => LITERAL.test(fs.readFileSync(f, 'utf8')))
    .map((f) => path.relative(REPO, f));

  it('scans the source', () => {
    expect(files.length).toBeGreaterThan(200);
  });

  it('every list of the four pro sports is accounted for', () => {
    expect(found.filter((f) => !LITERAL_LISTS[f])).toEqual([]);
  });

  it('and every accounted-for list still exists', () => {
    expect(Object.keys(LITERAL_LISTS).filter((f) => !found.includes(f))).toEqual([]);
  });
});
