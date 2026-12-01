/**
 * College soccer seasons as ESPN's daily boards (session C). ESPN refuses date ranges for soccer
 * (400), so a season is one request a day, every day from late July to the end of December; the
 * 2020 season was played in the spring of 2021 (ESPN's `2020-21-ncaa-division-i-*`, year 2020),
 * so its window runs on to June 2021. Past days are cached for good; the last few days and the
 * days ahead are always asked again.
 */
import type { CollegeSoccerEvent, CollegeSoccerSport, EspnCollegeClient } from '@jinx/core';

const DAY = 86_400_000;

/** Every day (YYYYMMDD) ESPN could file a match of this season under. */
export function seasonDays(season: number): string[] {
  const from = Date.UTC(season, 6, 25);
  const to = season === 2020 ? Date.UTC(2021, 5, 15) : Date.UTC(season, 11, 31);
  const out: string[] = [];
  for (let t = from; t <= to; t += DAY)
    out.push(new Date(t).toISOString().slice(0, 10).replace(/-/g, ''));
  return out;
}

/** How long a day's board may be cached: forever once it is a week old, never before. */
export function boardTtl(day: string, nowMs: number): number {
  const t = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6, 8)));
  return nowMs - t > 7 * DAY ? Number.POSITIVE_INFINITY : 0;
}

/**
 * The season's events, deduped by id (a match postponed to another day is on both boards; the
 * later board wins), keeping only those of the season asked for and with a Division I side.
 */
export async function readSeason(
  client: EspnCollegeClient,
  sport: CollegeSoccerSport,
  season: number,
  isDivisionOne: (espnTeamId: string) => boolean,
  opts: { nowMs?: number; days?: string[]; log?: (s: string) => void } = {},
): Promise<CollegeSoccerEvent[]> {
  const nowMs = opts.nowMs ?? Date.now();
  const byId = new Map<string, CollegeSoccerEvent>();
  const days = opts.days ?? seasonDays(season);
  for (const [i, day] of days.entries()) {
    const board = (await client.scoreboard(sport, day, boardTtl(day, nowMs))) as unknown as {
      events: CollegeSoccerEvent[];
    };
    for (const e of board.events) {
      if (e.season?.year !== season) continue;
      if (!e.competitions[0]?.competitors.some((c) => isDivisionOne(c.team.id))) continue;
      byId.set(e.id, e);
    }
    if (opts.log && i % 30 === 29) opts.log(`${sport} ${season}: ${day}, ${byId.size} matches`);
  }
  return [...byId.values()];
}
