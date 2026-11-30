-- College soccer (session C, migration 20261201030000): the decision method and the shootout
-- kicks are allowed for both college soccer sports, a draw voids a pledge (a shootout too, the
-- match drew), an extra-time winner scores, the fan's record takes the kicks' winner of a
-- single-match shootout, the lock estimate is kickoff plus 45 minutes, a pledge without a model
-- starts from the draw-aware prior, and the welcome wall leaves college soccer out. Inserts its
-- own data, so it passes on CI's empty seeded database and on the loaded local one.
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

insert into auth.users (id, email, aud, role)
values ('c1300000-0000-4000-8000-0000000000c1', 'csoc-neutral@test', 'authenticated', 'authenticated')
on conflict (id) do nothing;
insert into public.profiles (id, handle, display_name, is_private)
values ('c1300000-0000-4000-8000-0000000000c1', 'csocneutral', 'Soccer Neutral', false)
on conflict (id) do update set handle = excluded.handle;
insert into public.venues (id, key, name, lat, lng, geofence_m)
values ('c1300000-0000-4000-8000-0000000000f1', 'c130-field', 'C130 Field', 35.9, -79.0, 300)
on conflict (key) do nothing;
insert into public.teams (id, sport_id, name, city, abbreviation, provider, provider_team_id, franchise_id, nickname)
values ('c1300000-0000-4000-8000-0000000000a1', 'ncaaws', 'C130 Home', 'Testville', 'C13H', 'espn_ncaaws', 'c130-h', 'ncaaws-c130-h', 'C130 Home'),
       ('c1300000-0000-4000-8000-0000000000a2', 'ncaaws', 'C130 Away', 'Elsewhere', 'C13A', 'espn_ncaaws', 'c130-a', 'ncaaws-c130-a', 'C130 Away'),
       ('c1300000-0000-4000-8000-0000000000a3', 'ncaams', 'C130 Men H', 'Testville', 'C13M', 'espn_ncaams', 'c130-mh', 'ncaams-c130-mh', 'C130 Men H'),
       ('c1300000-0000-4000-8000-0000000000a4', 'ncaams', 'C130 Men A', 'Elsewhere', 'C13N', 'espn_ncaams', 'c130-ma', 'ncaams-c130-ma', 'C130 Men A')
on conflict (provider, provider_team_id) do nothing;

-- Four women's matches kicking off now (a regulation draw, a shootout, an extra-time win, a
-- regulation win) and one men's shootout.
insert into public.games (id, sport_id, season, game_type, scheduled_start, venue_id, home_team_id, away_team_id, status, provider, provider_game_id)
select ('c1300000-0000-4000-8000-0000000000' || suffix)::uuid, 'ncaaws', 2026, 'postseason', now() - interval '30 minutes',
       'c1300000-0000-4000-8000-0000000000f1', 'c1300000-0000-4000-8000-0000000000a1', 'c1300000-0000-4000-8000-0000000000a2',
       'scheduled', 'espn_ncaaws', 'c130-' || suffix
from unnest(array['b1','b2','b3','b4']) as suffix
on conflict (provider, provider_game_id) do nothing;
insert into public.games (id, sport_id, season, game_type, scheduled_start, venue_id, home_team_id, away_team_id, status, provider, provider_game_id)
values ('c1300000-0000-4000-8000-0000000000b5', 'ncaams', 2026, 'postseason', now() - interval '3 hours',
        'c1300000-0000-4000-8000-0000000000f1', 'c1300000-0000-4000-8000-0000000000a3', 'c1300000-0000-4000-8000-0000000000a4',
        'scheduled', 'espn_ncaams', 'c130-b5')
on conflict (provider, provider_game_id) do nothing;
insert into public.game_win_prob (game_id, home_win_prob, draw_prob, method)
values ('c1300000-0000-4000-8000-0000000000b1', 0.50, 0.22, 'elo_draw_v1')
on conflict (game_id) do update set home_win_prob = excluded.home_win_prob, draw_prob = excluded.draw_prob;

select is(public.estimated_pledge_lock('ncaaws', '2026-11-20T23:00:00Z'), '2026-11-20T23:45:00Z'::timestamptz,
  'the college soccer lock estimate is halftime: kickoff plus 45 minutes');
select is(public.estimated_pledge_lock('ncaams', '2026-11-20T23:00:00Z'), '2026-11-20T23:45:00Z'::timestamptz,
  'the same for the men');
select is((select count(*) from public.sports where id in ('ncaams', 'ncaaws') and not season_spans_years), 2::bigint,
  'a college soccer season is one calendar year (the label trigger leaves it to the season)');

set local role authenticated;
set local request.jwt.claims to '{"sub":"c1300000-0000-4000-8000-0000000000c1","role":"authenticated"}';
insert into public.checkins (user_id, game_id, distance_m, accuracy_m)
select 'c1300000-0000-4000-8000-0000000000c1', ('c1300000-0000-4000-8000-0000000000' || suffix)::uuid, 10, 5
from unnest(array['b1','b2','b3','b4']) as suffix
on conflict do nothing;

select is((public.make_pledge('c1300000-0000-4000-8000-0000000000b1', 'c1300000-0000-4000-8000-0000000000a2') ->> 'ok')::boolean, true,
  'a neutral fan can pick a side at a college soccer match');
select is((select win_prob_at_pledge from public.pledges where game_id = 'c1300000-0000-4000-8000-0000000000b1'), 0.28000,
  'the away pick carries its own probability: one minus home minus draw');
select ok((public.make_pledge('c1300000-0000-4000-8000-0000000000b2', 'c1300000-0000-4000-8000-0000000000a1') ->> 'ok')::boolean, 'pledge at the shootout match');
select is((select win_prob_at_pledge from public.pledges where game_id = 'c1300000-0000-4000-8000-0000000000b2'), 0.37500,
  'with no model the prior is the draw-aware 0.375, as MLS');
select ok((public.make_pledge('c1300000-0000-4000-8000-0000000000b3', 'c1300000-0000-4000-8000-0000000000a1') ->> 'ok')::boolean, 'pledge at the extra-time match');
select ok((public.make_pledge('c1300000-0000-4000-8000-0000000000b4', 'c1300000-0000-4000-8000-0000000000a2') ->> 'ok')::boolean, 'pledge at the regulation match');
reset role;

update public.games set status = 'final', home_score = 1, away_score = 1, is_tie = true, decision_method = 'regulation'
  where id = 'c1300000-0000-4000-8000-0000000000b1';
update public.games set status = 'final', home_score = 0, away_score = 0, is_tie = false, decision_method = 'shootout',
  home_shootout_score = 5, away_shootout_score = 4, winner_team_id = 'c1300000-0000-4000-8000-0000000000a1'
  where id = 'c1300000-0000-4000-8000-0000000000b2';
update public.games set status = 'final', home_score = 2, away_score = 1, is_tie = false, decision_method = 'extra_time',
  winner_team_id = 'c1300000-0000-4000-8000-0000000000a1' where id = 'c1300000-0000-4000-8000-0000000000b3';
update public.games set status = 'final', home_score = 0, away_score = 2, is_tie = false, decision_method = 'regulation',
  winner_team_id = 'c1300000-0000-4000-8000-0000000000a2' where id = 'c1300000-0000-4000-8000-0000000000b4';
select public.validate_pledges_for_game(('c1300000-0000-4000-8000-0000000000' || suffix)::uuid) from unnest(array['b1','b2','b3','b4']) as suffix;

select is((select status || '/' || coalesce(void_reason, '-') || '/' || coalesce(result, '-') from public.pledges where game_id = 'c1300000-0000-4000-8000-0000000000b1'),
  'void/draw/-', 'a college soccer draw voids the pledge');
select is((select status || '/' || coalesce(void_reason, '-') || '/' || coalesce(result, '-') from public.pledges where game_id = 'c1300000-0000-4000-8000-0000000000b2'),
  'void/draw/-', 'a College Cup shootout is a drawn match: void, even with a winner on penalties');
select is((select status || '/' || coalesce(result, '-') from public.pledges where game_id = 'c1300000-0000-4000-8000-0000000000b3'),
  'valid/win', 'an extra-time winner scores');

-- The men's shootout is written whole: the constraint now takes college soccer.
select lives_ok($$update public.games set status = 'final', home_score = 2, away_score = 2, is_tie = false,
  decision_method = 'shootout', home_shootout_score = 3, away_shootout_score = 4,
  winner_team_id = 'c1300000-0000-4000-8000-0000000000a4' where id = 'c1300000-0000-4000-8000-0000000000b5'$$,
  'a men''s college soccer shootout passes the shootout constraint');
select throws_ok($$update public.games set winner_team_id = 'c1300000-0000-4000-8000-0000000000a3' where id = 'c1300000-0000-4000-8000-0000000000b5'$$,
  '23514', null, 'and the winner must be the side that won the kicks');

-- The fan's record: attended the shootout and the draw, rooting for the home side.
insert into public.attendances (user_id, game_id, source, status, rooting_team_id, rooting_basis)
values ('c1300000-0000-4000-8000-0000000000c1', 'c1300000-0000-4000-8000-0000000000b2', 'manual', 'attended', 'c1300000-0000-4000-8000-0000000000a1', 'chosen'),
       ('c1300000-0000-4000-8000-0000000000c1', 'c1300000-0000-4000-8000-0000000000b1', 'manual', 'attended', 'c1300000-0000-4000-8000-0000000000a1', 'chosen')
on conflict do nothing;
-- Checking in already made an attendance, and inserting recomputes the side from favorites and
-- pledges (none counts here): mark both attended and choose the side after.
update public.attendances set status = 'attended', rooting_team_id = 'c1300000-0000-4000-8000-0000000000a1', rooting_basis = 'chosen'
  where user_id = 'c1300000-0000-4000-8000-0000000000c1' and game_id in ('c1300000-0000-4000-8000-0000000000b1', 'c1300000-0000-4000-8000-0000000000b2');
select diag((select coalesce(json_agg(a)::text, 'no attendances') from public.attendances a where a.user_id = 'c1300000-0000-4000-8000-0000000000c1'));
select diag((select coalesce(json_agg(u)::text, 'no results') from public.user_game_results('c1300000-0000-4000-8000-0000000000c1') u));
select is((select result from public.user_game_results('c1300000-0000-4000-8000-0000000000c1') where game_id = 'c1300000-0000-4000-8000-0000000000b2'),
  'win', 'a single-match shootout is the kicks'' winner''s in the record');
select is((select result from public.user_game_results('c1300000-0000-4000-8000-0000000000c1') where game_id = 'c1300000-0000-4000-8000-0000000000b1'),
  'tie', 'a draw is a D in the record');

select is((select count(*) from public.welcome_wall_score_games(now() - interval '1 day', now() + interval '1 day') w where w.sport_id in ('ncaams', 'ncaaws')),
  0::bigint, 'the welcome wall leaves college soccer out');

select * from finish();
rollback;
