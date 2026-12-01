import { describe, expect, it } from 'vitest';

import { load } from './fixtures.test-helpers.js';
import { buildNcaafStory, ncaafModelHomeWp } from './story.js';

const story = (
  name: Parameters<typeof load>[0],
  home: string,
  away: string,
  prior: number | null = null,
) => {
  const { detail, summary } = load(name);
  return buildNcaafStory(detail, summary, { homeName: home, awayName: away }, prior);
};

describe('college football Relive', () => {
  it("2024 Miami at Cal on ESPN's own line: Cal near certain, then not", () => {
    const s = story('miamiCal', 'California', 'Miami')!;
    expect(s.method).toBe('espn');
    expect(s.points.length).toBeGreaterThan(150);
    expect(s.points.map((p) => p.seq)).toEqual(s.points.map((_, i) => i + 1));
    expect(s.steps[0]).toMatchObject({ label: 'Pregame', awayScore: 0, homeScore: 0 });
    expect(s.steps).toHaveLength(14); // pregame, twelve scores, final
    const at = (i: number) => s.points[s.steps[i]!.wpSeq - 1]!.homeWp;
    // 35-10 Cal after the ninth-yard run in the third: ESPN had Cal above 95%.
    expect(s.steps[7]).toMatchObject({ awayScore: 10, homeScore: 35, label: '3rd quarter' });
    expect(at(7)).toBeGreaterThan(0.95);
    // Miami's go-ahead touchdown with 0:26 left.
    expect(s.steps[12]).toMatchObject({
      awayScore: 39,
      homeScore: 38,
      scorerName: 'Elijah Arroyo',
    });
    expect(at(12)).toBeLessThan(0.2);
    const final = s.steps[13]!;
    expect(final).toMatchObject({ label: 'Final', text: 'Miami wins 39–38.' });
    expect(s.points[final.wpSeq - 1]!.homeWp).toBe(0);
    for (const step of s.steps) expect(step.wpSeq).toBeLessThanOrEqual(s.points.length);
  });

  it('every step sits at or after the step before it', () => {
    for (const name of ['miamiCal', 'michOsu', 'smuDuke', 'celebration', 'fcsSemi'] as const) {
      const s = story(name, 'Home', 'Away')!;
      expect(s.method, name).toBe('espn');
      const seqs = s.steps.map((x) => x.wpSeq);
      expect(
        [...seqs].sort((a, b) => a - b),
        name,
      ).toEqual(seqs);
    }
  });

  it('an overtime final says so', () => {
    const s = story('smuDuke', 'Duke', 'SMU')!;
    expect(s.steps[s.steps.length - 1]!.text).toBe('SMU wins 28–27 in overtime.');
    expect(s.steps[s.steps.length - 2]!.label).toBe('Overtime');
  });

  it('a game ESPN never modelled gets the state model, and says model', () => {
    const s = story('rose2005', 'Texas', 'USC', 0.42)!;
    expect(s.method).toBe('model');
    expect(s.points[0]!.homeWp).toBe(0.42);
    expect(s.steps[0]!.text).toBe('Texas had a 42% chance to win at kickoff.');
    // USC by 12 with 6:42 left: Texas is a long shot, then wins.
    const down12 = s.steps.find((x) => x.awayScore === 38 && x.homeScore === 26)!;
    expect(s.points[down12.wpSeq - 1]!.homeWp).toBeLessThan(0.1);
    expect(s.steps[s.steps.length - 1]!.text).toBe('Texas wins 41–38.');
    expect(s.points[s.points.length - 1]!.homeWp).toBe(1);
    expect(story('rose2005', 'Texas', 'USC')!.steps[0]!.text).toBe('USC at Texas.');
  });

  it('no scoring list, no story', () => {
    expect(story('eightOt', 'Georgia', 'Georgia Tech')).toBeNull();
  });

  it('the model: a touchdown lead means more late than early', () => {
    const early = ncaafModelHomeWp(7, 1, '5:00');
    const late = ncaafModelHomeWp(7, 4, '2:00');
    expect(early).toBeGreaterThan(0.55);
    expect(early).toBeLessThan(0.75);
    expect(late).toBeGreaterThan(0.9);
    expect(ncaafModelHomeWp(-7, 4, '2:00')).toBeCloseTo(1 - late, 6);
  });
});
