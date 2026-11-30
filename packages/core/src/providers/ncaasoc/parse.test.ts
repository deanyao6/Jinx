import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  COLLEGE_SOCCER_PROVIDER,
  decisionFromStatus,
  espnCupRound,
  parseCollegeSoccerEvent,
  parseCollegeSoccerLiveState,
  type CollegeCupGame,
  type CollegeSoccerEvent,
} from './parse.js';

const root = new URL('../../../../../ingest/fixtures/college/soccer/', import.meta.url);
const events = JSON.parse(readFileSync(new URL('events.json', root), 'utf8')) as {
  ncaams: CollegeSoccerEvent[];
  ncaaws: CollegeSoccerEvent[];
};
const men = (id: string) => events.ncaams.find((e) => e.id === id)!;
const women = (id: string) => events.ncaaws.find((e) => e.id === id)!;

describe('college soccer events', () => {
  it('parses every captured kind of event, men and women', () => {
    for (const e of events.ncaams)
      expect(parseCollegeSoccerEvent('ncaams', e).sport).toBe('ncaams');
    for (const e of events.ncaaws)
      expect(parseCollegeSoccerEvent('ncaaws', e).sport).toBe('ncaaws');
    expect(events.ncaams.length + events.ncaaws.length).toBeGreaterThan(70);
  });

  it('a level full time is a draw: no winner, a tie, and a D in the record', () => {
    const g = parseCollegeSoccerEvent('ncaams', men('401898410'));
    expect(g.status).toBe('final');
    expect(g.homeScore).toBe(g.awayScore);
    expect(g.isTie).toBe(true);
    expect(g.winnerProviderTeamId).toBeNull();
    expect(g.decisionMethod).toBe('regulation');
    expect(g.provider).toBe(COLLEGE_SOCCER_PROVIDER.ncaams);
    expect(g.seasonLabel).toBe('2026');
  });

  it('extra time decides a match normally: the winner after it wins', () => {
    const g = parseCollegeSoccerEvent('ncaams', men('468349')); // Dartmouth 1-0 St Francis, 2OT, 2016
    expect(g.decisionMethod).toBe('extra_time');
    expect(g.winnerProviderTeamId).toBe('5737');
    expect(g.isTie).toBe(false);
  });

  it('a shootout keeps the goals level and names the side that won the kicks', () => {
    const g = parseCollegeSoccerEvent('ncaams', men('761399')); // Virginia 2-2 UNCG, 3-4 pens
    expect([g.homeScore, g.awayScore]).toEqual([2, 2]);
    expect([g.homeShootoutScore, g.awayShootoutScore]).toEqual([3, 4]);
    expect(g.decisionMethod).toBe('shootout');
    expect(g.winnerProviderTeamId).toBe('5627');
    expect(g.isTie).toBe(false);
  });

  it('refuses a shootout with unequal goals or level kicks', () => {
    const bad = structuredClone(men('761399'));
    bad.competitions[0]!.competitors[0]!.score = '3';
    expect(() => parseCollegeSoccerEvent('ncaams', bad)).toThrow('shootout');
    const level = structuredClone(men('761399'));
    level.competitions[0]!.competitors[0]!.shootoutScore = 4;
    expect(() => parseCollegeSoccerEvent('ncaams', level)).toThrow('shootout');
  });

  it('postponed, cancelled and suspended matches carry no score', () => {
    for (const [id, status] of [
      ['401902242', 'postponed'],
      ['401892341', 'cancelled'],
      ['401929719', 'suspended'],
    ] as const) {
      const g = parseCollegeSoccerEvent('ncaams', men(id));
      expect(g.status).toBe(status);
      expect(g.homeScore).toBeNull();
      expect(g.finalAt).toBeNull();
    }
  });

  it('a match without a venue keeps a null venue rather than a guess', () => {
    const g = parseCollegeSoccerEvent('ncaams', men('464327'));
    expect(g.providerVenueId).toBeNull();
    expect(g.venueName).toBeNull();
  });

  it('ESPN round types make a College Cup match postseason from 2024', () => {
    const g = parseCollegeSoccerEvent('ncaams', men('723602')); // 2024 first round
    expect(g.gameType).toBe('postseason');
    expect(g.postseasonRound).toBe('first_round');
    expect(g.postseasonNote).toBe('College Cup, first round');
    expect(g.homeRank).toBeNull();
  });

  it('the College Cup seed overrides ESPN, which types some tournament matches as regular', () => {
    const e = men('761399'); // a 2025 second-round match ESPN types as regular season
    expect(parseCollegeSoccerEvent('ncaams', e).gameType).toBe('regular');
    const cup = new Map<string, CollegeCupGame>([
      ['761399', { round: 'second_round', neutral: false, homeSeed: 2 }],
    ]);
    const g = parseCollegeSoccerEvent('ncaams', e, { cup });
    expect(g.gameType).toBe('postseason');
    expect(g.postseasonRound).toBe('second_round');
    expect(g.homeSeed).toBe(2);
    expect(g.homeRank).toBeNull();
    expect(g.isNeutralSite).toBe(false);
  });

  it('a College Cup semifinal or final from the seed is neutral, though ESPN sends null', () => {
    const e = men('401932623');
    expect(e.competitions[0]!.neutralSite ?? null).toBeNull();
    const cup = new Map<string, CollegeCupGame>([
      ['401932623', { round: 'college_cup_final', neutral: true }],
    ]);
    expect(parseCollegeSoccerEvent('ncaams', e, { cup }).isNeutralSite).toBe(true);
  });

  it('a ranked regular-season side keeps its poll rank; 99 is unranked', () => {
    const g = parseCollegeSoccerEvent('ncaams', men('401892246'));
    expect([g.homeRank, g.awayRank].some((r) => r != null && r >= 1 && r <= 25)).toBe(true);
  });

  it('unknown season types throw rather than import another competition', () => {
    expect(() => espnCupRound('spring-exhibition')).toThrow('Unknown college soccer season type');
    expect(espnCupRound('2020-21-ncaa-division-i-women')).toBeNull();
    expect(espnCupRound('college-cup---championship')).toBe('college_cup_final');
    expect(espnCupRound('college-cup')).toBe('college_cup_final');
    expect(espnCupRound('semifinals')).toBe('college_cup_semifinal');
  });

  it('reads how a final was decided from the status name', () => {
    expect(decisionFromStatus('STATUS_FULL_TIME')).toBe('regulation');
    expect(decisionFromStatus('STATUS_FINAL_OT')).toBe('extra_time');
    expect(decisionFromStatus('STATUS_FINAL_2OT')).toBe('extra_time');
    expect(decisionFromStatus('STATUS_FINAL_PEN')).toBe('shootout');
  });

  it('women: a College Cup shootout typed by ESPN', () => {
    const g = parseCollegeSoccerEvent('ncaaws', women('723451'));
    expect(g.gameType).toBe('postseason');
    expect(g.decisionMethod).toBe('shootout');
    expect(g.winnerProviderTeamId).not.toBeNull();
  });
});

describe('college soccer live state, from the 2026-11-29 snapshots', () => {
  const dir = new URL('2026-11-29/usa.ncaa.m.1/', root);
  const files = readdirSync(dir).filter((f) => f.startsWith('summary-401932613-'));
  const at = (stamp: string) =>
    JSON.parse(
      readFileSync(
        new URL(
          files.find((f) => f.includes(stamp))!,
          dir,
        ),
        'utf8',
      ),
    ) as Parameters<typeof parseCollegeSoccerLiveState>[0];

  it('before kickoff the match is scheduled, with no period', () => {
    const live = parseCollegeSoccerLiveState(at('2241Z-pre'), 'now')!;
    expect(live.status).toBe('scheduled');
    expect(live.inning).toBeNull();
  });

  it('in the second half: live, period 2, the match clock', () => {
    const live = parseCollegeSoccerLiveState(at('0012Z-in'), 'now')!;
    expect(live.status).toBe('live');
    expect(live.inning).toBe(2);
    expect(live.inningState).toBe('live');
    expect(live.clock).toBe("49'");
    expect([live.homeScore, live.awayScore]).toEqual([0, 0]);
  });

  it('after the whistle: final, end, Kansas City 1 Vermont 0', () => {
    const live = parseCollegeSoccerLiveState(at('0300Z-post'), 'now')!;
    expect(live.status).toBe('final');
    expect(live.inningState).toBe('end');
    expect([live.homeScore, live.awayScore]).toEqual([1, 0]);
  });

  it('every snapshot of every match parses, and the states only move forward', () => {
    const all = readdirSync(dir).filter((f) => f.startsWith('summary-'));
    expect(all.length).toBeGreaterThan(60);
    const order = { scheduled: 0, live: 1, final: 2 } as Record<string, number>;
    const byMatch = new Map<string, number>();
    for (const f of all.sort()) {
      const id = f.split('-')[1]!;
      const live = parseCollegeSoccerLiveState(
        JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as never,
        'now',
      );
      expect(live).not.toBeNull();
      const rankNow = order[live!.status]!;
      expect(rankNow).toBeGreaterThanOrEqual(byMatch.get(id) ?? 0);
      byMatch.set(id, rankNow);
    }
  });

  it('halftime reads as halftime with no clock', () => {
    const all = readdirSync(dir).filter((f) => f.startsWith('summary-'));
    const half = all
      .map(
        (f) =>
          JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as {
            header?: { competitions?: { status?: { type: { name: string } } }[] };
          },
      )
      .find((d) => d.header?.competitions?.[0]?.status?.type.name === 'STATUS_HALFTIME');
    if (!half) return; // no snapshot fell inside an interval
    const live = parseCollegeSoccerLiveState(half as never, 'now')!;
    expect(live.inningState).toBe('halftime');
    expect(live.clock).toBeNull();
  });
});
