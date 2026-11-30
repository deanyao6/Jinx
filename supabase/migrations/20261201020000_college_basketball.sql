-- College basketball, men's and women's (session B, docs/prompts/college/02_basketball.md):
-- the sport-keyed rows. Shared function arms are in 20261201020100 (session I's rule S5).
-- A school is singular and takes no article ("Duke beat UConn"), as in college football.

-- 1. Honors (seed/ncaab_awards.json is hand-kept, a source on every row). Wooden and Naismith
--    are each the national player of the year; a winner of either is named for it first.
insert into public.honor_kinds (sport_id, honor, label, rank, season_first) values
  ('ncaamb', 'wooden', 'Wooden Award', 1, false),
  ('ncaamb', 'naismith', 'Naismith Trophy', 2, false),
  ('ncaamb', 'most_outstanding_player', 'Final Four Most Outstanding Player', 3, false),
  ('ncaamb', 'all_american', 'Consensus All-American', 4, true),
  ('ncaawb', 'wooden', 'Wooden Award', 1, false),
  ('ncaawb', 'naismith', 'Naismith Trophy', 2, false),
  ('ncaawb', 'most_outstanding_player', 'Final Four Most Outstanding Player', 3, false),
  ('ncaawb', 'all_american', 'Consensus All-American', 4, true)
on conflict (sport_id, honor) do nothing;

-- 2. The schedule's famous games: the national title game, and each finalist's game before it
--    (its Final Four semifinal). The final is the round-named title game once session F's fix
--    to rebuild_schedule_famous_games lands (postseason_round first, then date); {season} is
--    the season label there ("2024-25"), which reads right for a season spanning two years.
insert into public.famous_rounds (sport_id, round, title, story, edition_style, edition_base) values
  ('ncaamb', 'final', 'National championship game',
   '{winner} beat {loser} {score} to win the {season} national championship.', 'season', null),
  ('ncaamb', 'semifinal', 'Final Four',
   '{winner} beat {loser} {score} to reach the {season} national championship game.', 'season', null),
  ('ncaawb', 'final', 'National championship game',
   '{winner} beat {loser} {score} to win the {season} women''s national championship.', 'season', null),
  ('ncaawb', 'semifinal', 'Final Four',
   '{winner} beat {loser} {score} to reach the {season} women''s national championship game.', 'season', null)
on conflict (sport_id, round) do nothing;

-- 3. A basketball season spans two years ("2025-26"). main's 20261129230200 adds this column and
--    a games trigger that fills a null season_label from it; the statement below is main's, so
--    either migration may apply first. The writer also sets the label itself (core games.ts).
alter table public.sports add column if not exists season_spans_years boolean not null default false;
update public.sports set season_spans_years = true where id in ('ncaamb', 'ncaawb');
