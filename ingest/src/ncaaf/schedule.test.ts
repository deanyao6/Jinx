import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import { NcaafTieError, gameRow } from '@jinx/core';

import { parseSdvFootball, sdvFootballRow } from './schedule.js';

const csv = readFileSync(
  new URL('../../fixtures/ncaaf/cfb_schedules_2024.sample.csv', import.meta.url),
  'utf8',
);

describe('sportsdataverse cfb_schedules -> college football games', () => {
  it('keeps games with a Division I side and drops the rest', async () => {
    const rows = await parseSdvFootball(csv);
    // 16 sampled rows, one of them Division II against Division II.
    expect(rows).toHaveLength(15);
    expect(rows.every((r) => r.game.provider === 'espn_ncaaf' && r.game.sport === 'ncaaf')).toBe(
      true,
    );
    const lower = rows.find((r) => r.awayDivision === 'ii')!;
    expect(lower.homeDivision).toBe('fcs');
  });

  it('reads Michigan 13, Ohio State 10 with the rank, the crowd and the stadium', async () => {
    const g = (await parseSdvFootball(csv)).find((r) => r.game.providerGameId === '401628566')!;
    expect(g.game).toMatchObject({
      season: 2024,
      gameType: 'regular',
      status: 'final',
      homeProviderTeamId: '194',
      awayProviderTeamId: '130',
      homeScore: 10,
      awayScore: 13,
      homeRank: 2,
      awayRank: null,
      homeSeed: null,
      awaySeed: null,
      providerVenueId: 'espn:3861',
      attendance: 106005,
      isNeutralSite: false,
      postseasonNote: null,
      postseasonRound: null,
    });
    expect(g).toMatchObject({ homeDivision: 'fbs', homeConference: 'Big Ten' });
  });

  it('a completed 0-0 is a cancelled game, kept, with no score', async () => {
    const rows = await parseSdvFootball(csv);
    for (const id of ['401637161', '401655664']) {
      const g = rows.find((r) => r.game.providerGameId === id)!.game;
      expect(g).toMatchObject({ status: 'cancelled', homeScore: null, awayScore: null });
    }
    expect(rows.filter((r) => r.game.status === 'cancelled')).toHaveLength(3);
    expect(rows.some((r) => r.game.isTie)).toBe(false);
  });

  it('refuses a completed game level at a real score', async () => {
    const [header, ...lines] = csv.trim().split('\n');
    const line = lines.find((l) => l.startsWith('401628566'))!;
    const cols = header!.split(',');
    const cells = line.split(',');
    cells[cols.indexOf('home_points')] = '13';
    const record = Object.fromEntries(cols.map((c, i) => [c, cells[i] || null]));
    expect(() => sdvFootballRow(record)).toThrow(NcaafTieError);
  });

  it('names the postseason from the note, whatever the season type says', async () => {
    const rows = await parseSdvFootball(csv);
    const by = (id: string) => rows.find((r) => r.game.providerGameId === id)!.game;
    expect(by('401677183')).toMatchObject({
      gameType: 'postseason',
      postseasonRound: 'cfp_quarterfinal',
      postseasonNote: 'CFP Quarterfinal, Rose Bowl',
      isNeutralSite: true,
      // The rank columns hold the seed in a playoff game.
      homeSeed: 1,
      awaySeed: 8,
      homeRank: null,
      awayRank: null,
    });
    expect(by('401677192').postseasonRound).toBe('national_championship');
    expect(by('401677192').postseasonNote).toBe('CFP National Championship');
    expect(by('401680057')).toMatchObject({
      postseasonRound: 'national_championship',
      postseasonNote: 'FCS Championship',
    });
    expect(by('401677076')).toMatchObject({
      postseasonRound: 'bowl',
      postseasonNote: 'Celebration Bowl',
    });
    const filedRegular = rows.filter((r) =>
      ['fcs_first_round', 'conference_championship'].includes(r.game.postseasonRound ?? ''),
    );
    expect(filedRegular).toHaveLength(3);
    expect(filedRegular.every((r) => r.game.gameType === 'postseason')).toBe(true);
  });

  it('every row of a batch writes the same columns', async () => {
    const rows = await parseSdvFootball(csv);
    const teamMap = new Map<string, string>();
    for (const r of rows) {
      teamMap.set(r.game.homeProviderTeamId, `t-${r.game.homeProviderTeamId}`);
      teamMap.set(r.game.awayProviderTeamId, `t-${r.game.awayProviderTeamId}`);
    }
    const keys = rows.map((r) =>
      Object.keys(gameRow(r.game, { teamMap, resolveVenue: () => null }))
        .sort()
        .join(','),
    );
    expect(new Set(keys).size).toBe(1);
    for (const col of [
      'postseason_note',
      'postseason_round',
      'home_rank',
      'away_rank',
      'home_seed',
      'away_seed',
    ])
      expect(keys[0]).toContain(col);
  });
});
