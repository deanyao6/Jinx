import type { Team } from '@/features/teams/queries';

import {
  conferenceLine,
  followedSports,
  groupByConference,
  isPicked,
  placeLine,
  toggleSchool,
  whichQuestion,
  type School,
} from '../picker';

const team = (id: string, sport_id: string, name = id): Team => ({
  id,
  sport_id,
  name,
  city: 'Columbus',
  nickname: name,
  abbreviation: 'OSU',
  franchise_id: `${sport_id}-${id}`,
  active: true,
});

const osuTeams = [
  team('f', 'ncaaf'),
  team('mb', 'ncaamb'),
  team('wb', 'ncaawb'),
  team('ws', 'ncaaws'),
];
const osu: School = {
  school_id: 's-osu',
  key: 'ohio-state',
  short_name: 'Ohio State',
  name: 'Ohio State Buckeyes',
  home_city: 'Columbus',
  state: 'OH',
  conference_key: 'big-ten',
  conference_name: 'Big Ten',
  sports: ['ncaaf', 'ncaamb', 'ncaawb', 'ncaaws'],
  team_ids: osuTeams.map((t) => t.id),
  theme_team_id: 'f',
};
const phillies = team('phi', 'mlb', 'Philadelphia Phillies');

describe('picking a school', () => {
  it('adds its teams in the sports the fan follows, and leaves the pros alone', () => {
    const next = toggleSchool([phillies], osu, osuTeams, ['ncaaf', 'ncaamb']);
    expect(next.map((t) => t.id)).toEqual(['phi', 'f', 'mb']);
    expect(isPicked(osu, next)).toBe(true);
  });

  it('unpicks the whole school, every sport of it, and nothing else', () => {
    const picked = [phillies, osuTeams[0]!, osuTeams[2]!];
    expect(toggleSchool(picked, osu, osuTeams, ['ncaaf']).map((t) => t.id)).toEqual(['phi']);
  });

  it('a school with none of the followed sports adds every team it has', () => {
    const soccerOnly = { ...osu, team_ids: ['ws'] };
    expect(toggleSchool([], soccerOnly, osuTeams, ['ncaaf']).map((t) => t.id)).toEqual(['ws']);
  });

  it('never adds a team twice', () => {
    const next = toggleSchool([osuTeams[1]!], { ...osu, team_ids: ['zz'] }, osuTeams, ['ncaamb']);
    expect(next).toHaveLength(1);
  });

  it("follows the sports a fan already picked, else football and men's basketball", () => {
    expect(followedSports([phillies])).toEqual(['ncaaf', 'ncaamb']);
    expect(followedSports([phillies, osuTeams[2]!, osuTeams[3]!])).toEqual(['ncaawb', 'ncaaws']);
  });
});

describe('the browse view', () => {
  it('one section per conference, alphabetical, the unaffiliated last', () => {
    const s = (
      short_name: string,
      conference_key: string | null,
      conference_name: string | null,
    ): School => ({
      ...osu,
      school_id: short_name,
      short_name,
      conference_key,
      conference_name,
    });
    const sections = groupByConference([
      s('Ohio State', 'big-ten', 'Big Ten'),
      s('Alabama', 'sec', 'SEC'),
      s('Indiana', 'big-ten', 'Big Ten'),
      s('Old Program', null, null),
    ]);
    expect(sections.map((x) => x.title)).toEqual(['Big Ten', 'SEC', 'Independents and others']);
    expect(sections[0]!.schools.map((x) => x.short_name)).toEqual(['Indiana', 'Ohio State']);
  });
});

describe('asking which', () => {
  it('"miami" names two schools equally, so the screen asks', () => {
    expect(
      whichQuestion('miami', [
        { short_name: 'Miami', tier: 0 },
        { short_name: 'Miami (OH)', tier: 1 },
      ]),
    ).toBe('2 schools match "miami". Which one?');
  });

  it('"penn" is Penn and Penn State: it asks', () => {
    expect(
      whichQuestion('penn', [
        { short_name: 'Penn', tier: 0 },
        { short_name: 'Penn State', tier: 1 },
      ]),
    ).not.toBeNull();
  });

  it('an exact name that beats the rest does not ask', () => {
    expect(
      whichQuestion('penn state', [
        { short_name: 'Penn State', tier: 0 },
        { short_name: 'Penn', tier: 3 },
      ]),
    ).toBeNull();
  });

  it('places a school', () => {
    expect(placeLine(osu)).toBe('Columbus, OH');
    expect(placeLine({ home_city: null, state: 'OH' })).toBe('OH');
  });
});

describe('a school in two conferences', () => {
  it('a search result names every conference, basketball first', () => {
    expect(
      conferenceLine({
        conference_name: 'Big East',
        conferences: [
          { key: 'big-east', name: 'Big East', sports: ['ncaamb', 'ncaawb'] },
          { key: 'pioneer-football', name: 'Pioneer', sports: ['ncaaf'] },
        ],
      }),
    ).toBe('Big East · Pioneer');
    expect(conferenceLine({ conference_name: 'SEC', conferences: null })).toBe('SEC');
  });
});
