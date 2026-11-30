import { describe, expect, it } from 'vitest';

import { readJson } from './fixtures.test-helpers.js';
import { NCAAF_ROUNDS, parseNcaafPostseason } from './postseason.js';

describe('college football postseason names', () => {
  it('names every postseason note sportsdataverse has carried since 2001', () => {
    // note -> [first season, last season, games]
    const notes = readJson<Record<string, [number, number, number]>>(
      'sdv-postseason-notes-2001-2025.json',
    );
    expect(Object.keys(notes).length).toBeGreaterThan(250);
    const unnamed = Object.entries(notes)
      .filter(([note, [first, last]]) =>
        [first, last].some((season) => parseNcaafPostseason(note, season) == null),
      )
      .map(([note]) => note);
    expect(unnamed).toEqual([]);
    for (const [note, [first]] of Object.entries(notes)) {
      const p = parseNcaafPostseason(note, first)!;
      expect(NCAAF_ROUNDS).toContain(p.round);
      // The display name never shouts and never carries a presenting sponsor.
      expect(p.note).not.toMatch(/PRES|Presented|[A-Z]{6}/);
    }
  });

  it('strips the sponsor and keeps the bowl', () => {
    expect(parseNcaafPostseason('Cheez-It Citrus Bowl', 2024)).toEqual({
      round: 'bowl',
      note: 'Citrus Bowl',
      bowl: 'citrus',
    });
    expect(parseNcaafPostseason('ROSE BOWL GAME PRESENTED BY VIZIO', 2012)?.note).toBe('Rose Bowl');
    expect(parseNcaafPostseason('EasyPost Hawaiʻi Bowl', 2023)?.note).toBe('Hawaii Bowl');
    expect(parseNcaafPostseason("HAWAI'I BOWL", 2016)?.bowl).toBe('hawaii');
  });

  it('keeps a bowl whose only name was its sponsor under the name of its day, on one lineage', () => {
    const then = parseNcaafPostseason('CAPITAL ONE BOWL', 2012)!;
    const now = parseNcaafPostseason('Cheez-It Citrus Bowl', 2024)!;
    expect(then.note).toBe('Capital One Bowl');
    expect(then.bowl).toBe(now.bowl);
    expect(parseNcaafPostseason('OUTBACK BOWL', 2015)?.bowl).toBe('reliaquest');
  });

  it('knows the Cheez-It Bowl changed cities', () => {
    expect(parseNcaafPostseason('CHEEZ-IT BOWL', 2019)?.bowl).toBe('rate');
    expect(parseNcaafPostseason('Cheez-It Bowl', 2021)?.bowl).toBe('pop-tarts');
  });

  it('names the playoff by round, with the bowl that hosted it', () => {
    expect(
      parseNcaafPostseason(
        'College Football Playoff Quarterfinal at the Rose Bowl Presented by Prudential',
        2024,
      ),
    ).toEqual({ round: 'cfp_quarterfinal', note: 'CFP Quarterfinal, Rose Bowl', bowl: 'rose' });
    expect(parseNcaafPostseason('ALLSTATE SUGAR BOWL - SEMIFINAL', 2014)?.round).toBe(
      'cfp_semifinal',
    );
    expect(
      parseNcaafPostseason('College Football Playoff First Round Game Presented by Allstate', 2024),
    ).toEqual({ round: 'cfp_first_round', note: 'CFP First Round', bowl: null });
    expect(
      parseNcaafPostseason('College Football Playoff National Championship Presented by AT&T', 2024)
        ?.note,
    ).toBe('CFP National Championship');
    expect(parseNcaafPostseason('TOSTITOS BCS NATIONAL CHAMPIONSHIP GAME', 2010)).toEqual({
      round: 'national_championship',
      note: 'BCS National Championship',
      bowl: null,
    });
  });

  it('reads the FCS playoff and conference championships from the note', () => {
    expect(parseNcaafPostseason('FCS Championship - Second Round', 2024)?.round).toBe(
      'fcs_second_round',
    );
    expect(parseNcaafPostseason('FCS Championship - Semifinals', 2024)?.note).toBe('FCS Semifinal');
    expect(parseNcaafPostseason('FCS Championship', 2024)).toEqual({
      round: 'national_championship',
      note: 'FCS Championship',
      bowl: null,
    });
    expect(parseNcaafPostseason('Dr Pepper Big 12 Championship', 2024)).toEqual({
      round: 'conference_championship',
      note: 'Big 12 Championship',
      bowl: null,
    });
    expect(parseNcaafPostseason('SEC Championship Game', 2019)?.note).toBe('SEC Championship');
    expect(parseNcaafPostseason('American Athletic Championship', 2024)?.note).toBe(
      'American Championship',
    );
  });

  it('leaves a kickoff classic or a rivalry alone', () => {
    for (const note of ['Aflac Kickoff', 'Allstate Red River Rivalry', 'Florida Classic', '', null])
      expect(parseNcaafPostseason(note, 2024)).toBeNull();
  });
});
