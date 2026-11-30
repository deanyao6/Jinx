-- The famous-games final is the title game by its round, and a season reads by its label
-- (migration 20261130000900). A basketball season whose NIT final is played after the title game
-- still crowns the title game, and the story says "2024-25". Own "f105" fixtures.
begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

insert into public.famous_rounds (sport_id, round, title, story) values
  ('ncaamb', 'final', 'National championship', 'The {winner} beat the {loser} {score} to win the {season} national championship.'),
  ('ncaamb', 'semifinal', 'Final Four', 'The {winner} beat the {loser} {score} to reach the {season} national championship.')
on conflict (sport_id, round) do update set title = excluded.title, story = excluded.story;

insert into public.teams (id, sport_id, name, city, abbreviation, provider, provider_team_id, franchise_id, nickname)
select ('f1050000-0000-4000-8000-00000000000' || n)::uuid, 'ncaamb', 'F105 Team ' || n, 'X', 'F5' || n, 'espn_ncaamb', 'f105-' || n, 'ncaamb-f105-' || n, 'F105 ' || n
from generate_series(1, 6) n;

-- Final Four on Apr 5, the title on Apr 7, the NIT final on Apr 9 between two other teams.
insert into public.games (id, sport_id, season, season_label, game_type, scheduled_start, home_team_id, away_team_id,
  status, home_score, away_score, winner_team_id, provider, provider_game_id, postseason_round)
values
  ('f1050000-0000-4000-8000-0000000000a1', 'ncaamb', 2024, '2024-25', 'postseason', '2025-04-05T22:00:00Z',
   'f1050000-0000-4000-8000-000000000001', 'f1050000-0000-4000-8000-000000000002', 'final', 70, 65, 'f1050000-0000-4000-8000-000000000001', 'espn_ncaamb', 'f105-semi-1', 'final_four'),
  ('f1050000-0000-4000-8000-0000000000a2', 'ncaamb', 2024, '2024-25', 'postseason', '2025-04-06T00:30:00Z',
   'f1050000-0000-4000-8000-000000000003', 'f1050000-0000-4000-8000-000000000004', 'final', 80, 75, 'f1050000-0000-4000-8000-000000000003', 'espn_ncaamb', 'f105-semi-2', 'final_four'),
  ('f1050000-0000-4000-8000-0000000000a3', 'ncaamb', 2024, '2024-25', 'postseason', '2025-04-08T01:00:00Z',
   'f1050000-0000-4000-8000-000000000001', 'f1050000-0000-4000-8000-000000000003', 'final', 65, 63, 'f1050000-0000-4000-8000-000000000001', 'espn_ncaamb', 'f105-title', 'national_championship'),
  ('f1050000-0000-4000-8000-0000000000a4', 'ncaamb', 2024, '2024-25', 'postseason', '2025-04-10T00:00:00Z',
   'f1050000-0000-4000-8000-000000000005', 'f1050000-0000-4000-8000-000000000006', 'final', 72, 70, 'f1050000-0000-4000-8000-000000000005', 'espn_ncaamb', 'f105-nit', 'nit_final');

select lives_ok($$select public.rebuild_schedule_famous_games()$$, 'the rebuild runs');
select is((select category from public.famous_games where game_id = 'f1050000-0000-4000-8000-0000000000a3' and source = 'schedule'),
  'championship', 'the title game is the championship, though the NIT final came later');
select is((select count(*) from public.famous_games where game_id = 'f1050000-0000-4000-8000-0000000000a4'), 0::bigint,
  'the NIT final is not');
select ok((select story like '%2024-25 national championship%' from public.famous_games
  where game_id = 'f1050000-0000-4000-8000-0000000000a3' and source = 'schedule'), 'the season reads by its label');
select is((select count(*) from public.famous_games where game_id in ('f1050000-0000-4000-8000-0000000000a1', 'f1050000-0000-4000-8000-0000000000a2')
  and source = 'schedule' and category = 'playoff'), 2::bigint, 'both Final Four games are the semifinals');

select * from finish();
rollback;
