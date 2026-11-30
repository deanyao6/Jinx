-- Split-season labels (migration 20261129230200).
begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

select ok((select season_spans_years from public.sports where id = 'nba'), 'the NBA season spans two years');
select ok(not (select season_spans_years from public.sports where id = 'nfl'), 'the NFL is called by its start year');

insert into public.games (id, sport_id, season, game_type, scheduled_start, home_team_id, away_team_id, status, provider, provider_game_id)
select '09300000-0000-4000-8000-000000000001', 'nba', 2024, 'postseason', '2025-06-22 20:00+00', h.id, a.id, 'scheduled', 'label_test', 'n1'
from (select id from public.teams where sport_id = 'nba' and active order by abbreviation limit 1) h,
     (select id from public.teams where sport_id = 'nba' and active order by abbreviation offset 1 limit 1) a;
select is((select season_label from public.games where id = '09300000-0000-4000-8000-000000000001'), '2024-25',
  'a June 2025 Finals game is in the 2024-25 season');

insert into public.games (id, sport_id, season, game_type, scheduled_start, home_team_id, away_team_id, status, provider, provider_game_id)
select '09300000-0000-4000-8000-000000000002', 'nba', 2099, 'regular', '2099-11-01 00:00+00', h.id, a.id, 'scheduled', 'label_test', 'n2'
from (select id from public.teams where sport_id = 'nba' and active order by abbreviation limit 1) h,
     (select id from public.teams where sport_id = 'nba' and active order by abbreviation offset 1 limit 1) a;
select is((select season_label from public.games where id = '09300000-0000-4000-8000-000000000002'), '2099-00',
  'the second year wraps at a century');

insert into public.games (id, sport_id, season, game_type, scheduled_start, home_team_id, away_team_id, status, provider, provider_game_id)
select '09300000-0000-4000-8000-000000000003', 'nfl', 2025, 'postseason', '2026-02-08 23:30+00', h.id, a.id, 'scheduled', 'label_test', 'f1'
from (select id from public.teams where sport_id = 'nfl' and active order by abbreviation limit 1) h,
     (select id from public.teams where sport_id = 'nfl' and active order by abbreviation offset 1 limit 1) a;
select is((select season_label from public.games where id = '09300000-0000-4000-8000-000000000003'), null,
  'an NFL game gets no label, so text prints its start year as before');

select * from finish();
rollback;
