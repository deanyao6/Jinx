import { seasonInView, summarizeCounts, type CountRow } from '../counts';

const at = (iso: string) => new Date(`${iso}T12:00:00`);
const row = (sport_id: string, season: number, games: number, verified_games = 0): CountRow => ({
  sport_id,
  season,
  games,
  verified_games,
});

describe('seasonInView', () => {
  it('MLB in July is this season, in December the one just ended, in January last year', () => {
    expect(seasonInView('mlb', at('2026-07-04'))).toEqual({ season: 2026, inSeason: true });
    expect(seasonInView('mlb', at('2026-12-10'))).toEqual({ season: 2026, inSeason: false });
    expect(seasonInView('mlb', at('2027-01-10'))).toEqual({ season: 2026, inSeason: false });
  });

  it('the NFL crosses New Year: January is still the season that started in September', () => {
    expect(seasonInView('nfl', at('2026-11-29'))).toEqual({ season: 2026, inSeason: true });
    expect(seasonInView('nfl', at('2027-01-20'))).toEqual({ season: 2026, inSeason: true });
    expect(seasonInView('nfl', at('2027-05-01'))).toEqual({ season: 2026, inSeason: false });
  });

  it('the NBA in July shows the season that ended in June', () => {
    expect(seasonInView('nba', at('2027-07-15'))).toEqual({ season: 2026, inSeason: false });
    expect(seasonInView('nba', at('2027-03-01'))).toEqual({ season: 2026, inSeason: true });
  });

  it('knows nothing about a sport it has no row for', () => {
    expect(seasonInView('cricket', at('2026-07-04'))).toBeNull();
  });
});

describe('summarizeCounts', () => {
  const rows = [
    row('mlb', 2026, 17, 12),
    row('mlb', 2025, 20, 2),
    row('nfl', 2026, 3, 0),
    row('nba', 2025, 4, 0),
  ];

  it('per sport, most first, in season or labelled with the season that ended', () => {
    expect(summarizeCounts(rows, at('2026-11-29')).seasons).toEqual([
      '17 MLB in 2026',
      '3 NFL this season',
    ]);
    expect(summarizeCounts(rows, at('2026-04-10')).seasons).toEqual([
      '17 MLB this season',
      '4 NBA this season',
    ]);
  });

  it('the NBA label is the two-year season', () => {
    expect(summarizeCounts([row('nba', 2025, 4)], at('2026-08-01')).seasons).toEqual([
      '4 NBA in 2025-26',
    ]);
  });

  it('verified out of every game, all time', () => {
    expect(summarizeCounts(rows, at('2026-11-29')).verified).toBe('14 of 44 verified');
  });

  it('says nothing with no games', () => {
    expect(summarizeCounts([], at('2026-11-29'))).toEqual({ seasons: [], verified: null });
  });
});
