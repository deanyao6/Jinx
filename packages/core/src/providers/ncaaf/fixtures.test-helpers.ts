/** Shared fixture loading for the college football tests (not a test file itself). */
import { readFileSync } from 'node:fs';

import type { CollegeEspnEvent } from '../../ingest/espnCollegeClient.js';
import type { CanonicalGameDetail } from '../../types.js';
import { parseNcaafEvent, parseNcaafSummary, type NcaafGame, type NcaafSummary } from './parse.js';

const DIR = new URL('../../../../../ingest/fixtures/ncaaf/', import.meta.url);

/** Real ESPN summaries, fetched 2026-11-29 (docs/verification.md). */
export const FIXTURES = {
  rose2005: 'summary-260040030-2005-rose-texas-usc',
  iron2010: 'summary-303300333-2010-iron-bowl',
  kickSix: 'summary-333340002-2013-kick-six',
  eightOt: 'summary-401628439-2024-8ot-gt-uga',
  michOsu: 'summary-401628566-2024-mich-osu',
  miamiCal: 'summary-401635568-2024-comeback-miami-cal',
  smuDuke: 'summary-401635595-2024-ot-smu-duke',
  tcuBaylor: 'summary-401636912-2024-walkoff-fg-tcu-baylor',
  celebration: 'summary-401677076-2024-celebration-bowl',
  fcsSemi: 'summary-401729786-2024-fcs-semi-ndsu-sdsu',
} as const;
export type FixtureName = keyof typeof FIXTURES;

export function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(new URL(file, DIR), 'utf8')) as T;
}

type Header = NonNullable<NcaafSummary['header']> & { id: string };

/** The scoreboard event a summary's own header describes, so one fixture gives both halves. */
export function eventOf(summary: NcaafSummary): CollegeEspnEvent {
  const header = summary.header as Header;
  const c = header.competitions![0]!;
  return {
    id: header.id,
    date: c.date!,
    season: { year: header.season!.year!, type: header.season!.type! },
    status: c.status as NonNullable<CollegeEspnEvent['status']>,
    competitions: [
      {
        neutralSite: c.neutralSite ?? false,
        notes: header.gameNote ? [{ headline: header.gameNote }] : [],
        ...(summary.gameInfo?.venue?.id
          ? { venue: { id: summary.gameInfo.venue.id, fullName: summary.gameInfo.venue.fullName! } }
          : {}),
        competitors: c.competitors!.map((x) => ({
          id: x.id!,
          homeAway: x.homeAway as 'home' | 'away',
          score: x.score!,
          team: { id: x.id! },
          curatedRank: { current: x.rank ?? 99 },
        })),
      },
    ],
  };
}

export function load(name: FixtureName): {
  summary: NcaafSummary;
  game: NcaafGame;
  detail: CanonicalGameDetail;
} {
  const summary = readJson<NcaafSummary>(`${FIXTURES[name]}.json`);
  const game = parseNcaafEvent(eventOf(summary));
  return { summary, game, detail: parseNcaafSummary(summary, game) };
}
