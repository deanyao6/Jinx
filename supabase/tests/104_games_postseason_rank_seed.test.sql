-- The shared college game columns (migration 20261130000500): their checks, and that a pro game
-- written without them keeps nulls. Own "f104" fixtures.
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

insert into public.teams (id, sport_id, name, city, abbreviation, provider, provider_team_id, franchise_id) values
  ('f1040000-0000-4000-8000-0000000000b1', 'ncaaf', 'F104 Home', 'X', 'FH', 'espn_ncaaf', 'f104-1', 'ncaaf-f104-1'),
  ('f1040000-0000-4000-8000-0000000000b2', 'ncaaf', 'F104 Away', 'X', 'FA', 'espn_ncaaf', 'f104-2', 'ncaaf-f104-2');

create temp table f104_game as select
  'ncaaf'::text sport_id, 2024 season, 'postseason'::text game_type, '2025-01-01T21:00:00Z'::timestamptz scheduled_start,
  'f1040000-0000-4000-8000-0000000000b1'::uuid home_team_id, 'f1040000-0000-4000-8000-0000000000b2'::uuid away_team_id,
  'scheduled'::text status, 'espn_ncaaf'::text provider;

select lives_ok($$insert into public.games (sport_id, season, game_type, scheduled_start, home_team_id, away_team_id, status, provider, provider_game_id,
    postseason_note, postseason_round, home_rank, away_rank, home_seed, away_seed)
  select sport_id, season, game_type, scheduled_start, home_team_id, away_team_id, status, provider, 'f104-ok',
    'Rose Bowl', 'cfp_quarterfinal', 1, 8, 1, 8 from f104_game$$, 'a seeded, ranked bowl game');
select is((select postseason_round from public.games where provider_game_id = 'f104-ok'), 'cfp_quarterfinal', 'the round key is kept');

select throws_ok($$insert into public.games (sport_id, season, game_type, scheduled_start, home_team_id, away_team_id, status, provider, provider_game_id, postseason_round)
  select sport_id, season, game_type, scheduled_start, home_team_id, away_team_id, status, provider, 'f104-r', 'Final Four' from f104_game$$,
  '23514', null, 'a round is a key, never display text');
select throws_ok($$insert into public.games (sport_id, season, game_type, scheduled_start, home_team_id, away_team_id, status, provider, provider_game_id, home_rank)
  select sport_id, season, game_type, scheduled_start, home_team_id, away_team_id, status, provider, 'f104-k', 26 from f104_game$$,
  '23514', null, 'a rank is 1 to 25');
select throws_ok($$insert into public.games (sport_id, season, game_type, scheduled_start, home_team_id, away_team_id, status, provider, provider_game_id, away_seed)
  select sport_id, season, game_type, scheduled_start, home_team_id, away_team_id, status, provider, 'f104-s', 17 from f104_game$$,
  '23514', null, 'a seed is 1 to 16');
select throws_ok($$insert into public.games (sport_id, season, game_type, scheduled_start, home_team_id, away_team_id, status, provider, provider_game_id, postseason_note)
  select sport_id, season, game_type, scheduled_start, home_team_id, away_team_id, status, provider, 'f104-n', '' from f104_game$$,
  '23514', null, 'a note is never empty');
select lives_ok($$insert into public.games (sport_id, season, game_type, scheduled_start, home_team_id, away_team_id, status, provider, provider_game_id)
  select sport_id, season, 'regular', scheduled_start, home_team_id, away_team_id, status, provider, 'f104-plain' from f104_game$$,
  'a game without any of them');
select ok((select postseason_note is null and postseason_round is null and home_rank is null and home_seed is null
  from public.games where provider_game_id = 'f104-plain'), 'keeps nulls');

select * from finish();
rollback;
