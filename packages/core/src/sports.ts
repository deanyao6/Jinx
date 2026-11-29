import type { CollegeSport, Sport } from './types.js';

/**
 * What the app calls each sport. College labels name the sport, never an association
 * (README D3: no association marks anywhere). Short labels fit a chip.
 */
export const SPORT_LABEL: Readonly<Record<Sport, string>> = {
  mlb: 'MLB',
  nfl: 'NFL',
  nba: 'NBA',
  mls: 'MLS',
  ncaaf: 'College football',
  ncaamb: "Men's college basketball",
  ncaawb: "Women's college basketball",
  ncaams: "Men's college soccer",
  ncaaws: "Women's college soccer",
};

export const SPORT_SHORT_LABEL: Readonly<Record<Sport, string>> = {
  mlb: 'MLB',
  nfl: 'NFL',
  nba: 'NBA',
  mls: 'MLS',
  ncaaf: 'CFB',
  ncaamb: 'MBB',
  ncaawb: 'WBB',
  ncaams: 'MSOC',
  ncaaws: 'WSOC',
};

/** The session that owns each college sport's rows (docs/prompts/college/README.md section 5). */
export const COLLEGE_OWNER: Readonly<Record<CollegeSport, 'A' | 'B' | 'C'>> = {
  ncaaf: 'A',
  ncaamb: 'B',
  ncaawb: 'B',
  ncaams: 'C',
  ncaaws: 'C',
};

const PENDING = new WeakMap<object, string>();

/**
 * Marks a row that exists only so a `Record<Sport, ...>` compiles. The sport registry
 * (`apps/mobile/src/features/sports/__tests__/sportRegistry.test.ts`) treats a pending row as
 * missing, so the session that owns the sport must replace it with a real one. Only objects can
 * be marked; a table of strings simply leaves the key out until its row is written.
 */
export function pending<T extends object>(row: T, note: string): T {
  PENDING.set(row, note);
  return row;
}

/** The note a pending row was marked with, or null for a real row. */
export function pendingNote(row: unknown): string | null {
  return row !== null && typeof row === 'object' ? (PENDING.get(row) ?? null) : null;
}

export function sportLabel(sport: string | null | undefined): string {
  return (sport && (SPORT_LABEL as Record<string, string>)[sport]) || '';
}
