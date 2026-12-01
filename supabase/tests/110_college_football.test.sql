-- College football's rows and the football arms of the sport-branching functions (migrations
-- 20261201010000 and 20261201010100; session A). Own "f110" fixtures, so it passes on CI's
-- empty, seeded database and on the loaded local one. Games are dated in 1995, where nothing
-- real lives, so a count over a window is the fixture's alone.
begin;
create extension if not exists pgtap with schema extensions;
select plan(28);

-- Rows --------------------------------------------------------------------------------------
select is((select array_agg(honor order by rank) from public.honor_kinds where sport_id = 'ncaaf'),
  array['heisman', 'heisman_finalist', 'all_american'], 'three honors make a college football superstar');
select is((select count(*) from public.famous_rounds where sport_id = 'ncaaf'), 2::bigint, 'the title game and the game before it are famous');
select is((select count(*) from public.famous_rounds where sport_id = 'ncaaf' and (title ~ 'NCAA' or story ~ 'NCAA' or story ~ '^The ')), 0::bigint,
  'no association mark, and a school takes no article');
select is((select count(*) from public.reaction_copy_templates where sport_id = 'ncaaf'), 15::bigint, 'fifteen prompts in the singular');

-- Function arms -----------------------------------------------------------------------------
select is(public.reaction_margin_bucket('ncaaf', 9), 'up_big', 'two scores is a big lead');
select is(public.reaction_margin_bucket('ncaaf', -8), 'down', 'one score is not');
select is(public.estimated_pledge_lock('ncaaf', '2026-11-28T17:00:00Z'), '2026-11-28T17:12:00Z'::timestamptz, 'the lock estimate is 12 minutes after kickoff');
select is(public.reaction_period_phrase('ncaaf', 'Q4 6:12'), 'with 6 minutes left', 'a fourth-quarter clock reads as time left');
select is(public.reaction_period_phrase('ncaaf', '2OT'), 'in overtime', 'overtime has no clock');
select is(public.reaction_prompt_copy('ncaaf', 'checkin', null, 'favorite', 'Ohio State', 'Michigan', -3, 'Q4 6:12'),
  'Ohio State is down 3 with 6 minutes left. One score changes it. Let''s see your reaction.', 'a school is singular: "is down", never "are down"');
select is(public.reaction_prompt_copy('ncaaf', 'checkin', null, 'neutral', 'Ohio State', 'Michigan', -10, 'Q4 6:12'),
  'Michigan leads by 10 with 6 minutes left. Show us the crowd.', 'and so is the other side');

-- Fixtures ----------------------------------------------------------------------------------
insert into public.conferences (id, key, name, short_name) values
  ('f1100000-0000-4000-8000-0000000000c1', 'f110-conf', 'F110 Conference', 'F110');
insert into public.venues (id, key, name) values
  ('f1100000-0000-4000-8000-0000000000d1', 'f110-stadium-1', 'F110 Stadium One'),
  ('f1100000-0000-4000-8000-0000000000d2', 'f110-stadium-2', 'F110 Stadium Two');
insert into public.teams (id, sport_id, name, nickname, city, abbreviation, provider, provider_team_id, franchise_id) values
  ('f1100000-0000-4000-8000-0000000000b1', 'ncaaf', 'F110 State Owls', 'F110 State', 'X', 'F1A', 'espn_ncaaf', 'f110-1', 'ncaaf-f110-1'),
  ('f1100000-0000-4000-8000-0000000000b2', 'ncaaf', 'F110 Tech Elk', 'F110 Tech', 'X', 'F1B', 'espn_ncaaf', 'f110-2', 'ncaaf-f110-2'),
  ('f1100000-0000-4000-8000-0000000000b3', 'ncaaf', 'F110 A&M Rams', 'F110 A&M', 'X', 'F1C', 'espn_ncaaf', 'f110-3', 'ncaaf-f110-3'),
  ('f1100000-0000-4000-8000-0000000000b4', 'ncaaf', 'F110 Poly Bees', 'F110 Poly', 'X', 'F1D', 'espn_ncaaf', 'f110-4', 'ncaaf-f110-4');
-- Season 2100 is the latest any database holds, so the conference list is built from these four.
insert into public.team_seasons (team_id, season, conference_id, division_level)
select id, 2100, 'f1100000-0000-4000-8000-0000000000c1', 'fbs' from public.teams where provider_team_id like 'f110-%';
-- In 1995 the first school sat in this conference; the second had no conference row at all.
insert into public.team_seasons (team_id, season, conference_id, division_level) values
  ('f1100000-0000-4000-8000-0000000000b1', 1995, 'f1100000-0000-4000-8000-0000000000c1', 'fbs');

create temp table f110_game as select
  'ncaaf'::text sport_id, 1995 season, 'espn_ncaaf'::text provider,
  'f1100000-0000-4000-8000-0000000000b1'::uuid home_team_id, 'f1100000-0000-4000-8000-0000000000b2'::uuid away_team_id;

-- Constraints -------------------------------------------------------------------------------
select lives_ok($$insert into public.games (id, sport_id, season, game_type, scheduled_start, venue_id, home_team_id, away_team_id, status, home_score, away_score, winner_team_id, provider, provider_game_id, postseason_note, postseason_round, is_neutral_site)
  select 'f1100000-0000-4000-8000-0000000000a1', sport_id, season, 'postseason', '1995-09-02T18:00:00Z', 'f1100000-0000-4000-8000-0000000000d2', home_team_id, away_team_id, 'final', 24, 21, home_team_id, provider, 'f110-bowl', 'Rose Bowl', 'bowl', true from f110_game$$,
  'a bowl is a football round');
select throws_ok($$insert into public.games (sport_id, season, game_type, scheduled_start, home_team_id, away_team_id, status, provider, provider_game_id, postseason_round)
  select sport_id, season, 'postseason', '1995-09-02T18:00:00Z', home_team_id, away_team_id, 'scheduled', provider, 'f110-wrong', 'sweet_16' from f110_game$$,
  '23514', null, 'basketball''s round is not football''s');
select throws_ok($$insert into public.games (sport_id, season, game_type, scheduled_start, home_team_id, away_team_id, status, home_score, away_score, provider, provider_game_id)
  select sport_id, season, 'regular', '1995-09-02T18:00:00Z', home_team_id, away_team_id, 'final', 17, 17, provider, 'f110-tie' from f110_game$$,
  '23514', null, 'a final cannot be level: there are no ties');
select lives_ok($$insert into public.games (sport_id, season, game_type, scheduled_start, home_team_id, away_team_id, status, provider, provider_game_id)
  select sport_id, season, 'regular', '1995-09-02T18:00:00Z', home_team_id, away_team_id, 'cancelled', provider, 'f110-cancelled' from f110_game$$,
  'a cancelled game has no score and is kept');

-- The welcome wall (D8): postseason, or ranked against ranked ---------------------------------
insert into public.games (id, sport_id, season, game_type, scheduled_start, venue_id, home_team_id, away_team_id, status, home_score, away_score, winner_team_id, provider, provider_game_id, home_rank, away_rank)
select v.id::uuid, g.sport_id, g.season, 'regular', '1995-09-02T19:00:00Z', 'f1100000-0000-4000-8000-0000000000d1', g.home_team_id, g.away_team_id, 'final', 31, 28, g.home_team_id, g.provider, v.pid, v.hr, v.ar
from f110_game g, (values
  ('f1100000-0000-4000-8000-0000000000a2', 'f110-unranked', null::smallint, null::smallint),
  ('f1100000-0000-4000-8000-0000000000a3', 'f110-one-ranked', 4::smallint, null::smallint),
  ('f1100000-0000-4000-8000-0000000000a4', 'f110-both-ranked', 4::smallint, 11::smallint)) v(id, pid, hr, ar);
select is(
  (select array_agg(g.provider_game_id order by g.provider_game_id)
   from public.welcome_wall_score_games('1995-09-01T00:00:00Z', '1995-09-04T00:00:00Z') w join public.games g on g.id = w.game_id
   where g.provider_game_id like 'f110-%'),
  array['f110-both-ranked', 'f110-bowl'],
  'the wall takes a college football game only in the postseason or between two ranked teams');

-- Bucket lists ------------------------------------------------------------------------------
select public.rebuild_curated_bucket_lists();
select is((select title from public.bucket_lists where slug = 'ncaaf-conference-f110-conf'), 'Every F110 stadium', 'a conference gets its list, in the venue noun');
select is((select (definition ->> 'target')::int from public.bucket_lists where slug = 'ncaaf-conference-f110-conf'), 4, 'its target is the conference''s size in the latest season');
select is((select definition -> 'filter' from public.bucket_lists where slug = 'ncaaf-conference-f110-conf'),
  '{"sport":"ncaaf","home_conference":"f110-conf","neutral_site":false}'::jsonb, 'and it counts by the home side''s conference that season, never at a neutral site');
select is((select count(*) from public.bucket_lists where slug in ('ncaaf-playoff-sites', 'ncaaf-ten-bowls', 'see-a-21-point-comeback', 'see-a-top-ten-upset', 'see-three-overtimes')), 5::bigint,
  'the playoff sites, ten bowls and three football moments have lists');
select is((select count(*) from public.bucket_lists where slug like 'ncaaf-%' and (title ~ 'NCAA' or title ~* 'nfl')), 0::bigint, 'no list is named for an association or another league');

-- goal_games: what those lists read -----------------------------------------------------------
insert into auth.users (id, email) values ('f1100000-0000-4000-8000-0000000000e1', 'f110-fan@test');
insert into public.attendances (user_id, game_id, source, status) values
  ('f1100000-0000-4000-8000-0000000000e1', 'f1100000-0000-4000-8000-0000000000a1', 'manual', 'attended'),
  ('f1100000-0000-4000-8000-0000000000e1', 'f1100000-0000-4000-8000-0000000000a4', 'manual', 'attended');
select is((select g ->> 'homeConference' from jsonb_array_elements(public.goal_games('f1100000-0000-4000-8000-0000000000e1')) g where g ->> 'gameId' = 'f1100000-0000-4000-8000-0000000000a4'),
  'f110-conf', 'a game carries the home side''s conference in its own season');
select is((select g ->> 'postseasonRound' from jsonb_array_elements(public.goal_games('f1100000-0000-4000-8000-0000000000e1')) g where g ->> 'gameId' = 'f1100000-0000-4000-8000-0000000000a1'),
  'bowl', 'and its postseason round');
select is((select (g ->> 'isNeutralSite')::boolean from jsonb_array_elements(public.goal_games('f1100000-0000-4000-8000-0000000000e1')) g where g ->> 'gameId' = 'f1100000-0000-4000-8000-0000000000a1'),
  true, 'and whether it was at a neutral site');
select is((select count(*) from jsonb_array_elements(public.goal_games('f1100000-0000-4000-8000-0000000000e1'))), 2::bigint, 'both logged games are there');

-- Famous games and Wrapped --------------------------------------------------------------------
select ok((select prosrc ~ '''ncaaf''' from pg_proc where proname = 'generate_wrapped' and pronamespace = 'public'::regnamespace), 'Wrapped names college football');
select ok((select command ~ 'ncaaf' from cron.job where jobname = 'wrapped-daily'), 'and the daily publish covers it');
select ok((select prosrc !~ 'upper\(p_sport\)' from pg_proc where proname = 'publish_wrapped_if_season_over' and pronamespace = 'public'::regnamespace),
  'the Wrapped notification uses the sport''s label, never the id in capitals');

select * from finish();
rollback;
