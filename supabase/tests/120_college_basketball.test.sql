-- College basketball (session B, docs/prompts/college/02_basketball.md): the sport-keyed rows of
-- 20261201020000 and B's arms in 20261201020100. Own "f120" fixtures; passes on CI's empty
-- database and on the loaded local one (the conference list uses season 2099, past any real one).
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

-- 1. A basketball season spans two years, and a game written without a label gets one.
select ok((select bool_and(season_spans_years) from public.sports where id in ('ncaamb', 'ncaawb')),
  'both basketball sports span two years');

insert into public.teams (id, sport_id, name, city, abbreviation, provider, provider_team_id, franchise_id, active) values
  ('f1200000-0000-4000-8000-0000000000a1', 'ncaamb', 'F120 Men Home', 'X', 'F120MH', 'espn_ncaamb', 'f120-m1', 'ncaamb-f120-m1', false),
  ('f1200000-0000-4000-8000-0000000000a2', 'ncaamb', 'F120 Men Away', 'X', 'F120MA', 'espn_ncaamb', 'f120-m2', 'ncaamb-f120-m2', false),
  ('f1200000-0000-4000-8000-0000000000b1', 'ncaawb', 'F120 Women 1', 'X', 'F120W1', 'espn_ncaawb', 'f120-w1', 'ncaawb-f120-w1', true),
  ('f1200000-0000-4000-8000-0000000000b2', 'ncaawb', 'F120 Women 2', 'X', 'F120W2', 'espn_ncaawb', 'f120-w2', 'ncaawb-f120-w2', true),
  ('f1200000-0000-4000-8000-0000000000b3', 'ncaawb', 'F120 Women 3', 'X', 'F120W3', 'espn_ncaawb', 'f120-w3', 'ncaawb-f120-w3', true),
  ('f1200000-0000-4000-8000-0000000000b4', 'ncaawb', 'F120 Women 4', 'X', 'F120W4', 'espn_ncaawb', 'f120-w4', 'ncaawb-f120-w4', true);

insert into public.games (sport_id, season, game_type, scheduled_start, home_team_id, away_team_id, status, provider, provider_game_id) values
  ('ncaamb', 2025, 'regular', '2026-01-10T19:00:00Z', 'f1200000-0000-4000-8000-0000000000a1', 'f1200000-0000-4000-8000-0000000000a2', 'scheduled', 'espn_ncaamb', 'f120-m'),
  ('ncaawb', 2009, 'regular', '2010-01-10T19:00:00Z', 'f1200000-0000-4000-8000-0000000000b1', 'f1200000-0000-4000-8000-0000000000b2', 'scheduled', 'espn_ncaawb', 'f120-w');
select is((select season_label from public.games where provider_game_id = 'f120-m'), '2025-26',
  'a men''s game written without a label reads 2025-26');
select is((select season_label from public.games where provider_game_id = 'f120-w'), '2009-10',
  'a women''s game across the century rollover reads 2009-10');

-- 2. The sport-keyed reference rows.
select is((select count(*) from public.honor_kinds where sport_id in ('ncaamb', 'ncaawb')), 8::bigint,
  'four honors for each sport');
select is((select array_agg(honor order by rank) from public.honor_kinds where sport_id = 'ncaawb'),
  array['wooden', 'naismith', 'most_outstanding_player', 'all_american'], 'player of the year first, All-Americans last');
select is((select label from public.honor_kinds where sport_id = 'ncaawb' and honor = 'all_american'),
  'AP All-American', 'women''s All-Americans are the AP team: there is no consensus team');
select is((select count(*) from public.famous_rounds where sport_id in ('ncaamb', 'ncaawb')), 4::bigint,
  'a final and a semifinal for each sport');
select ok((select story like '%women''s national championship.' from public.famous_rounds where sport_id = 'ncaawb' and round = 'final'),
  'the women''s final names itself');

-- 3. Reactions: ten points is big; halves and quarters both read as minutes left.
select is(public.reaction_margin_bucket('ncaamb', 10), 'up_big', 'men: ten points up is big');
select is(public.reaction_margin_bucket('ncaawb', -9), 'down', 'women: nine down is not');
select is(public.reaction_period_phrase('ncaamb', '2nd 7:40'), 'with 7 minutes left', 'a half reads its minutes');
select is(public.reaction_period_phrase('ncaawb', 'Q4 0:31'), 'with under a minute left', 'a quarter reads its minutes');
select is(public.reaction_period_phrase('ncaamb', 'OT 1:05'), 'with 1 minute left', 'overtime too');

-- 4. The estimated lock: 8:00 left in the first half, or the end of the first quarter.
select is(public.estimated_pledge_lock('ncaamb', '2026-01-10T19:00:00Z') - '2026-01-10T19:00:00Z'::timestamptz,
  interval '20 minutes', 'men lock 20 minutes after the tip');
select is(public.estimated_pledge_lock('ncaawb', '2026-01-10T19:00:00Z') - '2026-01-10T19:00:00Z'::timestamptz,
  interval '25 minutes', 'women lock 25 minutes after the tip');

-- 5. Bucket lists: each sport's Final Four, the March upset, and a conference's arenas.
insert into public.conferences (id, key, name, short_name) values
  ('f1200000-0000-4000-8000-0000000000c1', 'f120-conf', 'F120 Conference', 'F120');
insert into public.team_seasons (team_id, season, conference_id, division_level)
select id, 2099, 'f1200000-0000-4000-8000-0000000000c1', 'd1' from public.teams where provider_team_id like 'f120-w%';
select public.rebuild_curated_bucket_lists();

select is((select count(*) from public.bucket_lists where slug in
    ('ncaamb-see-a-final-four', 'ncaawb-see-a-final-four', 'see-a-seed-upset', 'see-a-40-point-game')),
  4::bigint, 'the four basketball achievement lists');
select is((select definition->'filter'->>'sport' from public.bucket_lists where slug = 'ncaawb-see-a-final-four'),
  'ncaawb', 'a Final Four list counts only its own sport');
select is((select title from public.bucket_lists where slug = 'ncaawb-conference-f120-conf'),
  'Every F120 arena, women''s', 'a women''s conference list says so');
select is((select definition from public.bucket_lists where slug = 'ncaawb-conference-f120-conf'),
  '{"type":"distinct_venues","target":4,"filter":{"sport":"ncaawb","home_conference":"f120-conf","neutral_site":false}}'::jsonb,
  'four schools, home games only, by the conference that season');

select * from finish();
rollback;
