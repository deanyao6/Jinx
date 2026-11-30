-- College football, FBS and FCS (session A, docs/prompts/college/01_football.md).
--
-- Rows only: the sport itself, its schools, teams, conferences and the shared game columns
-- (postseason_note, postseason_round, rank, seed) are the foundation's (20261130*). The
-- functions that branch on a sport are in 20261201010100. Idempotent, like every seed here:
-- local and hosted are already seeded, so seed.sql alone reaches neither.

-- 1. Honors that make a superstar (the players-seen rule). Hand-kept in seed/ncaaf_awards.json:
--    the Heisman and its finalists, and consensus All-Americans.
insert into public.honor_kinds (sport_id, honor, label, rank, season_first) values
  ('ncaaf', 'heisman', 'Heisman Trophy', 1, false),
  ('ncaaf', 'heisman_finalist', 'Heisman finalist', 2, false),
  ('ncaaf', 'all_american', 'Consensus All-American', 3, true)
on conflict (sport_id, honor) do nothing;

-- 2. The schedule's famous games. The last postseason game of a season is the title game (the
--    CFP's from 2014, the BCS's before; the FCS title is played earlier in January), and each
--    finalist's game before it is the one that sent it there: a playoff semifinal since 2014,
--    a conference championship before. A school is singular and takes no article.
insert into public.famous_rounds (sport_id, round, title, story, edition_style, edition_base) values
  ('ncaaf', 'final', 'National championship game',
   '{winner} beat {loser} {score} to win the {season} national championship.', 'season', null),
  ('ncaaf', 'semifinal', 'A win from the title game',
   '{winner} beat {loser} {score} to reach the {season} national championship game.', 'season', null)
on conflict (sport_id, round) do nothing;

-- 3. Reaction prompts. The defaults say "{team} are down"; a school is singular.
insert into public.reaction_copy_templates (sport_id, situation, side, template) values
  ('ncaaf', 'down_big', 'favorite', '{team} is down {margin} {period}. Still believe? Let''s see your reaction.'),
  ('ncaaf', 'down',     'favorite', '{team} is down {margin} {period}. One score changes it. Let''s see your reaction.'),
  ('ncaaf', 'tied',     'favorite', 'Tied {period}, {team} still in it. How are you holding up?'),
  ('ncaaf', 'up',       'favorite', '{team} up {margin} {period}. How are you holding up?'),
  ('ncaaf', 'up_big',   'favorite', '{team} up {margin} {period}. Soak it in and show us.'),
  ('ncaaf', 'down_big', 'pledged',  'You picked {team}, down {margin} {period}. React.'),
  ('ncaaf', 'down',     'pledged',  'You picked {team}, down {margin} {period}. React.'),
  ('ncaaf', 'tied',     'pledged',  'Tied {period} at a neutral game, you picked {team}. React.'),
  ('ncaaf', 'up',       'pledged',  'You picked {team}, up {margin} {period}. React.'),
  ('ncaaf', 'up_big',   'pledged',  'You picked {team}, up {margin} {period}. React.'),
  ('ncaaf', 'down_big', 'neutral',  '{other} leads by {margin} {period}. Show us the crowd.'),
  ('ncaaf', 'down',     'neutral',  '{other} leads by {margin} {period}. Show us the crowd.'),
  ('ncaaf', 'tied',     'neutral',  'Tied {period}. Show us the crowd.'),
  ('ncaaf', 'up',       'neutral',  '{team} leads by {margin} {period}. Show us the crowd.'),
  ('ncaaf', 'up_big',   'neutral',  '{team} leads by {margin} {period}. Show us the crowd.')
on conflict (sport_id, situation, side) do nothing;

-- 4. A game's postseason round is one of the sport's own. Football's are NCAAF_ROUNDS in
--    packages/core/src/providers/ncaaf/postseason.ts; the check names the sport, so basketball's
--    rounds are not football's and a typo cannot be stored.
alter table public.games drop constraint if exists games_ncaaf_postseason_round_check;
alter table public.games add constraint games_ncaaf_postseason_round_check
  check (sport_id <> 'ncaaf' or postseason_round is null or postseason_round in (
    'bowl', 'conference_championship', 'cfp_first_round', 'cfp_quarterfinal', 'cfp_semifinal',
    'national_championship', 'fcs_first_round', 'fcs_second_round', 'fcs_quarterfinal', 'fcs_semifinal'));

-- 5. No ties: overtime has decided every game since 1996, and the backfill starts in 2002.
alter table public.games drop constraint if exists games_ncaaf_no_ties_check;
alter table public.games add constraint games_ncaaf_no_ties_check
  check (sport_id <> 'ncaaf' or (not is_tie and (status <> 'final' or home_score is distinct from away_score)));

-- 6. Postseason games by round, for the lists and the schedule queries that read them.
create index if not exists games_postseason_round_idx
  on public.games (sport_id, postseason_round, season) where postseason_round is not null;
