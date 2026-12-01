/** Relive for college basketball, from the real ESPN summaries in ingest/fixtures/college/basketball. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import type { EspnSummary } from '../../ingest/nbaClient.js';
import { regulationPeriods } from '../../periods.js';
import type { CanonicalGame } from '../../types.js';
import { parseNcaabSummaryDetail } from './detail.js';
import type { NcaabEspnSummary } from './parse.js';
import { buildNcaabRelive, ncaabSecondsLeft } from './relive.js';
import { formatFor, type NcaabSport } from './rules.js';

const FIX = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../../ingest/fixtures/college/basketball',
);
const load = (name: string): NcaabEspnSummary =>
  JSON.parse(readFileSync(path.join(FIX, name), 'utf8')) as NcaabEspnSummary;

function story(name: string, sport: NcaabSport, season: number, withEspn: boolean) {
  const summary = load(name);
  const comp = summary.header!.competitions![0]!;
  const side = (h: 'home' | 'away') => comp.competitors!.find((c) => c.homeAway === h)!;
  const game = {
    provider: `espn_${sport}`,
    providerGameId: name.split('-')[2]!,
    sport,
    season,
    gameType: 'regular',
    scheduledStart: comp.date!,
    providerVenueId: null,
    venueName: null,
    homeProviderTeamId: side('home').id!,
    awayProviderTeamId: side('away').id!,
    status: 'final',
    homeScore: Number(side('home').score),
    awayScore: Number(side('away').score),
    isTie: false,
    doubleheaderNumber: null,
    rescheduledFromProviderGameId: null,
    rescheduledToProviderGameId: null,
    isNeutralSite: false,
    finalAt: null,
  } as CanonicalGame;
  const { detail } = parseNcaabSummaryDetail(summary, game);
  const format = formatFor(sport, regulationPeriods(sport, season));
  const relive = buildNcaabRelive(
    detail.timeline,
    { awayScore: game.awayScore!, homeScore: game.homeScore!, awayName: 'Away', homeName: 'Home' },
    format,
    withEspn ? (summary as unknown as EspnSummary) : null,
  );
  return { relive, game };
}

describe('college basketball Relive', () => {
  it("a men's game in halves: ESPN's line, steps labelled by half, overtime named", () => {
    const { relive, game } = story('mcbb-summary-401708437-overtime.json', 'ncaamb', 2024, true);
    expect(relive.source).toBe('espn');
    expect(relive.points.length).toBeGreaterThan(100);
    const labels = new Set(relive.steps.map((s) => s.label));
    expect(labels.has('Pregame') && labels.has('Final')).toBe(true);
    for (const l of labels) expect(l).toMatch(/^(Pregame|Final|1st half|2nd half|Overtime( \d)?)$/);
    expect(labels.has('Overtime')).toBe(true);
    const final = relive.steps.at(-1)!;
    expect([final.homeScore, final.awayScore]).toEqual([game.homeScore, game.awayScore]);
    // Every step sits on a real point.
    const seqs = new Set(relive.points.map((p) => p.seq));
    for (const s of relive.steps) expect(seqs.has(s.wpSeq)).toBe(true);
  });

  it("a women's game in quarters reads quarters", () => {
    const { relive } = story(
      'wcbb-summary-401746004-tournament-quarters.json',
      'ncaawb',
      2024,
      true,
    );
    const periods = relive.steps
      .map((s) => s.label)
      .filter((l) => l !== 'Pregame' && l !== 'Final');
    expect(periods.length).toBeGreaterThan(0);
    for (const l of periods) expect(l).toMatch(/quarter$|^Overtime/);
  });

  it('no ESPN line (2014, women in halves): the state model, ending certain for the winner', () => {
    const { relive, game } = story('wcbb-summary-400511380-halves-2014.json', 'ncaawb', 2014, true);
    expect(relive.source).toBe('model');
    const last = relive.points.at(-1)!;
    expect(last.homeWp).toBe(game.homeScore! > game.awayScore! ? 1 : 0);
    for (const s of relive.steps.slice(1, -1)) expect(s.label).toMatch(/half$|^Overtime/);
    expect(relive.steps.length).toBeLessThanOrEqual(42);
  });

  it('time left follows the format: half time is 1,200 s left in halves and quarters alike', () => {
    expect(ncaabSecondsLeft(2, 1200, formatFor('ncaamb', 2))).toBe(1200);
    expect(ncaabSecondsLeft(3, 600, formatFor('ncaawb', 4))).toBe(1200);
    expect(ncaabSecondsLeft(3, 120, formatFor('ncaamb', 2))).toBe(120);
  });
});
