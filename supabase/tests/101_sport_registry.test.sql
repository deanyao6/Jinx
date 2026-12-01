-- The SQL half of the sport registry (docs/prompts/college/00_foundation.md step 3; the app half
-- is apps/mobile/src/features/sports/__tests__/sportRegistry.test.ts). For every row of `sports`:
--   * the sport-keyed reference tables hold rows for it (honor_kinds, famous_rounds), and
--   * every public function that compares against a quoted sport id (`= 'nba'`, `in ('mlb'`,
--     `when 'mls'`) names it too, rather than letting it fall through to another sport's `else`.
-- The function list is discovered from the catalog (session I's rule), so it never depends on
-- what someone remembered. A pro gap is allowed only by an explicit entry below with its reason;
-- a college sport is allowed everywhere until it is in `registry_complete`, which sessions A, B
-- and C each add their sports to as their last step (the integrator checks all five are in on
-- the merged tree). An explicit entry whose gap is closed is stale and fails: delete it.
-- Seeded by migrations only, so it passes on CI's empty database and on the loaded local one.
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

-- Sports whose gaps must all be closed or explicitly allowed.
create temp table registry_complete (sport text primary key) on commit drop;
-- College football (session A, 20261201010100), basketball (session B, 20261201020100) and
-- soccer (session C, 20261201030000) joined on 2026-11-29 and 2026-11-30; the functions they
-- need no arm in are allowlisted below, each with why.
insert into registry_complete values ('mlb'), ('nfl'), ('nba'), ('mls'), ('ncaaf'), ('ncaamb'), ('ncaawb'), ('ncaams'), ('ncaaws');

create temp table registry_allow (object text, sport text, reason text, primary key (object, sport)) on commit drop;
insert into registry_allow (object, sport, reason) values
  ('famous_rounds', 'mls', 'no championship round model for MLS yet (MLS_ROLLOUT.md)'),
  ('estimated_pledge_lock', 'mlb', 'MLB and the NBA share the else arm: 30 minutes'),
  ('estimated_pledge_lock', 'nba', 'MLB and the NBA share the else arm: 30 minutes'),
  ('games_needing_live_poll', 'mls', 'the phone reads MLS live itself (features/live/feeds.ts); the server polls MLB and the NBA'),
  ('games_needing_live_poll', 'nfl', 'the phone reads the NFL live itself; the server polls MLB and the NBA'),
  ('generate_wrapped', 'mlb', 'one season rule for every sport but the NFL'),
  ('generate_wrapped', 'mls', 'one season rule for every sport but the NFL'),
  ('generate_wrapped', 'nba', 'one season rule for every sport but the NFL'),
  ('make_pledge', 'mlb', 'only MLS has a draw rule; the others share the default'),
  ('make_pledge', 'nba', 'only MLS has a draw rule; the others share the default'),
  ('make_pledge', 'nfl', 'only MLS has a draw rule; the others share the default'),
  ('reaction_margin_bucket', 'mlb', 'MLB is the else arm: a 3-run margin'),
  ('report_live_moment', 'mls', 'refuses MLB reports only (mlb-live judges MLB server-side)'),
  ('report_live_moment', 'nba', 'refuses MLB reports only (mlb-live judges MLB server-side)'),
  ('report_live_moment', 'nfl', 'refuses MLB reports only (mlb-live judges MLB server-side)'),
  ('school_directory', 'mlb', 'college only: prefers a school''s football team for its palette'),
  ('school_directory', 'mls', 'college only: prefers a school''s football team for its palette'),
  ('school_directory', 'nba', 'college only: prefers a school''s football team for its palette'),
  ('school_directory', 'nfl', 'college only: prefers a school''s football team for its palette'),
  ('seed_official_communities', 'mlb', 'its only literal is FBS stadiums (ncaaf); team communities follow sports.team_communities'),
  ('seed_official_communities', 'mls', 'its only literal is FBS stadiums (ncaaf); team communities follow sports.team_communities'),
  ('seed_official_communities', 'nba', 'its only literal is FBS stadiums (ncaaf); team communities follow sports.team_communities'),
  ('seed_official_communities', 'nfl', 'its only literal is FBS stadiums (ncaaf); team communities follow sports.team_communities'),
  ('user_game_results', 'mlb', 'only an MLS shootout overrides the score'),
  ('user_game_results', 'nba', 'only an MLS shootout overrides the score'),
  ('user_game_results', 'nfl', 'only an MLS shootout overrides the score'),
  ('validate_pledges_for_game', 'mlb', 'only an MLS draw voids a pledge'),
  ('validate_pledges_for_game', 'nba', 'only an MLS draw voids a pledge'),
  ('validate_pledges_for_game', 'nfl', 'only an MLS draw voids a pledge'),
  ('venue_noun', 'mls', 'stadium is the else arm'),
  ('venue_noun', 'nfl', 'stadium is the else arm'),
  ('welcome_wall_score_games', 'mls', 'MLS is the else arm of each weight'),
  -- College football (session A): read on college's bodies, no arm needed.
  ('games_needing_live_poll', 'ncaaf', 'the phone reads college football live itself (scoreboard/{eventId}); Supabase cannot reach ESPN'),
  ('make_pledge', 'ncaaf', 'two outcomes: the 0.5 default is right, and the lock comes from estimated_pledge_lock'),
  ('publish_wrapped_if_season_over', 'ncaaf', 'the four pros are named to keep their initials in the title; every other sport reads its name from sports'),
  ('recompute_user_leaderboard_stats', 'ncaaf', 'generic stats only for now; per-sport stats are a follow-up after the merge (session I)'),
  ('report_live_moment', 'ncaaf', 'refuses MLB reports only; college football is phone-reported like the NFL'),
  ('user_game_results', 'ncaaf', 'only an MLS shootout overrides the score'),
  ('validate_pledges_for_game', 'ncaaf', 'only an MLS draw voids a pledge; college football has no ties'),
  ('venue_noun', 'ncaaf', 'stadium is the else arm'),
  -- College basketball (session B): read on college's bodies, no arm needed. Rows are checked
  -- against the real test during B's Docker turn; any the catalog does not flag are dropped.
  ('games_needing_live_poll', 'ncaamb', 'the phone reads men''s college basketball live (ESPN scoreboard, groups=50); Supabase cannot reach ESPN'),
  ('games_needing_live_poll', 'ncaawb', 'the phone reads women''s college basketball live (ESPN scoreboard, groups=50); Supabase cannot reach ESPN'),
  ('make_pledge', 'ncaamb', 'basketball cannot draw, so the 0.5 default is right; the lock comes from estimated_pledge_lock'),
  ('make_pledge', 'ncaawb', 'basketball cannot draw, so the 0.5 default is right; the lock comes from estimated_pledge_lock'),
  ('publish_wrapped_if_season_over', 'ncaamb', 'the title reads the season from games.season_label (2025-26) and the name from sports; only the four pros are named, for their initials'),
  ('publish_wrapped_if_season_over', 'ncaawb', 'the title reads the season from games.season_label (2025-26) and the name from sports; only the four pros are named, for their initials'),
  ('recompute_user_leaderboard_stats', 'ncaamb', 'per-sport stats show only in a community of that sport, and college has no team communities (D7)'),
  ('recompute_user_leaderboard_stats', 'ncaawb', 'per-sport stats show only in a community of that sport, and college has no team communities (D7)'),
  ('report_live_moment', 'ncaamb', 'refuses MLB reports only; men''s college basketball is phone-reported like the NBA'),
  ('report_live_moment', 'ncaawb', 'refuses MLB reports only; women''s college basketball is phone-reported like the NBA'),
  -- Rewrite when F lands the picker fix (a school under every conference its teams are in).
  ('school_directory', 'ncaawb', 'palette tie-break only (all of a school''s teams share one palette); the conference listing prefers football, which misfiles 46 schools for basketball (finding sent to F)'),
  ('seed_official_communities', 'ncaamb', 'no arena communities for college (D7: venue communities for FBS stadiums only); team communities follow sports.team_communities'),
  ('seed_official_communities', 'ncaawb', 'no arena communities for college (D7: venue communities for FBS stadiums only); team communities follow sports.team_communities'),
  ('user_game_results', 'ncaamb', 'only an MLS shootout overrides the score; a basketball game always has a winner'),
  ('user_game_results', 'ncaawb', 'only an MLS shootout overrides the score; a basketball game always has a winner'),
  ('validate_pledges_for_game', 'ncaamb', 'only an MLS draw voids a pledge; basketball cannot draw'),
  ('validate_pledges_for_game', 'ncaawb', 'only an MLS draw voids a pledge; basketball cannot draw'),
  ('generate_wrapped', 'ncaamb', 'one season rule for every sport but the NFL; the year a goal counts in is the start year, as for the NBA'),
  ('generate_wrapped', 'ncaawb', 'one season rule for every sport but the NFL; the year a goal counts in is the start year, as for the NBA'),
  -- College soccer (session C): read on college's bodies, no arm needed.
  ('honor_kinds', 'ncaams', 'no honors source for college soccer (03_soccer.md: scores first)'),
  ('honor_kinds', 'ncaaws', 'no honors source for college soccer (03_soccer.md: scores first)'),
  ('famous_rounds', 'ncaams', 'the schedule picker names a final''s winner by score, so a College Cup final on penalties (2016, 2019, 2022 men) would read backwards; needs winner_team_id first'),
  ('famous_rounds', 'ncaaws', 'the schedule picker names a final''s winner by score, so a College Cup final on penalties (2016, 2019, 2022 men) would read backwards; needs winner_team_id first'),
  ('games_needing_live_poll', 'ncaams', 'the phone reads college soccer live itself (features/live/feeds.ts); Supabase cannot reach ESPN'),
  ('games_needing_live_poll', 'ncaaws', 'the phone reads college soccer live itself (features/live/feeds.ts); Supabase cannot reach ESPN'),
  ('generate_wrapped', 'ncaams', 'no Wrapped for college soccer: the wrapped-daily cron names its sports and soccer is not one'),
  ('generate_wrapped', 'ncaaws', 'no Wrapped for college soccer: the wrapped-daily cron names its sports and soccer is not one'),
  ('reaction_margin_bucket', 'ncaams', 'no reactions for college soccer (core SCHEDULED_WINDOWS never opens)'),
  ('reaction_margin_bucket', 'ncaaws', 'no reactions for college soccer (core SCHEDULED_WINDOWS never opens)'),
  ('reaction_period_phrase', 'ncaams', 'no reactions for college soccer (core SCHEDULED_WINDOWS never opens)'),
  ('reaction_period_phrase', 'ncaaws', 'no reactions for college soccer (core SCHEDULED_WINDOWS never opens)'),
  ('rebuild_curated_bucket_lists', 'ncaams', 'no league-wide list for college soccer, and ESPN''s soccer feed has no conference groups to make one per conference'),
  ('rebuild_curated_bucket_lists', 'ncaaws', 'no league-wide list for college soccer, and ESPN''s soccer feed has no conference groups to make one per conference'),
  ('recompute_user_leaderboard_stats', 'ncaams', 'generic stats only; per-sport stats are a follow-up after the merge (session I)'),
  ('recompute_user_leaderboard_stats', 'ncaaws', 'generic stats only; per-sport stats are a follow-up after the merge (session I)'),
  ('report_live_moment', 'ncaams', 'refuses MLB reports only; college soccer reports no moments'),
  ('report_live_moment', 'ncaaws', 'refuses MLB reports only; college soccer reports no moments'),
  ('school_directory', 'ncaams', 'college only: prefers a school''s football or men''s basketball team for its palette; every team of a school shares one'),
  ('school_directory', 'ncaaws', 'college only: prefers a school''s football or men''s basketball team for its palette; every team of a school shares one'),
  ('seed_official_communities', 'ncaams', 'its only literal is FBS stadiums (ncaaf); team communities follow sports.team_communities'),
  ('seed_official_communities', 'ncaaws', 'its only literal is FBS stadiums (ncaaf); team communities follow sports.team_communities'),
  ('venue_noun', 'ncaams', 'stadium is the else arm'),
  ('venue_noun', 'ncaaws', 'stadium is the else arm'),
  -- Session I at merge: publish_wrapped_if_season_over carries B's title arm, which names every
  -- sport but the four pros from sports (C's db:test caught the missing rows).
  ('publish_wrapped_if_season_over', 'ncaams', 'the title reads the season from games.season_label and the name from sports; only the four pros are named, for their initials'),
  ('publish_wrapped_if_season_over', 'ncaaws', 'the title reads the season from games.season_label and the name from sports; only the four pros are named, for their initials');

-- Every public function that compares against a quoted sport id.
create temp view registry_functions as
select distinct p.proname::text as name
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
cross join public.sports s
where n.nspname = 'public'
  and p.prosrc ~ ('(=|<>|\min\s*\(|,|\mwhen)\s*''' || s.id || '''');

create temp view registry_cover as
select 'honor_kinds'::text as object, s.id as sport,
  exists (select 1 from public.honor_kinds h where h.sport_id = s.id) as covered
from public.sports s
union all
select 'famous_rounds', s.id, exists (select 1 from public.famous_rounds f where f.sport_id = s.id) from public.sports s
union all
select f.name, s.id, exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = f.name and p.prosrc ilike '%''' || s.id || '''%')
from registry_functions f cross join public.sports s;

create temp view registry_gaps as
select c.object, c.sport from registry_cover c
where not c.covered
  and not exists (select 1 from registry_allow a where a.object = c.object and a.sport = c.sport)
  and (c.sport in (select sport from registry_complete) or c.sport not like 'ncaa%');

select is((select count(*) from public.sports), 9::bigint, 'nine sports: the registry covers all of them');

select ok((select count(*) from registry_functions) >= 6,
  'the catalog scan finds the functions that branch on a sport');

select is((select coalesce(array_agg(object || '|' || sport order by 1), '{}') from registry_gaps),
  '{}'::text[], 'every sport-keyed table and function covers every complete sport, or is allowlisted');

select is(
  (select coalesce(array_agg(a.object || '|' || a.sport order by 1), '{}') from registry_allow a
   join registry_cover c using (object, sport) where c.covered),
  '{}'::text[], 'no stale allowlist entries');

select is(
  (select coalesce(array_agg(a.object || '|' || a.sport order by 1), '{}') from registry_allow a
   where not exists (select 1 from registry_cover c where c.object = a.object and c.sport = a.sport)),
  '{}'::text[], 'every allowlist entry names an object and sport the registry knows');

-- The seam this registry found: an unnamed sport used to get an "Every NFL stadium" list.
insert into public.venues (id, key, name) values ('f1010000-0000-4000-8000-0000000000f1', 'f101-field', 'F101 Field');
insert into public.teams (sport_id, name, city, abbreviation, provider, provider_team_id, franchise_id, home_venue_id)
values ('ncaaf', 'F101 Team', 'X', 'F101', 'espn_ncaaf', 'f101-team', 'f101-team', 'f1010000-0000-4000-8000-0000000000f1');
select public.rebuild_curated_bucket_lists();
select is((select count(*) from public.bucket_lists where slug like 'ncaa%-all-venues' or (slug like 'ncaa%' and title ilike '%NFL%')),
  0::bigint, 'a college sport gets no league-wide list under another league''s name');

select * from finish();
rollback;
