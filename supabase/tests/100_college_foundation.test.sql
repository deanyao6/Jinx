-- College foundation (migration 20261130000100; docs/prompts/college/00_foundation.md): the five
-- sport rows, schools and their aliases, teams pointing at a school, conference membership per
-- season, the school and conference communities, the picker's search and follow_school().
-- Every fixture is made here with an "f100" prefix, so the file passes on CI's empty seeded
-- database and on the loaded local one, where real schools exist.
begin;
create extension if not exists pgtap with schema extensions;
select plan(28);

-- Sports
select is((select count(*) from public.sports where id in ('ncaaf','ncaamb','ncaawb','ncaams','ncaaws')), 5::bigint,
  'the five college sports exist');
select is((select name from public.sports where id = 'ncaawb'), 'Women''s college basketball', 'sport labels carry no association marks');
select throws_ok($$insert into public.sports (id, name, short_label) values ('ncaah', 'Hockey', 'HKY')$$, '23514', null,
  'a sport outside the list is refused');

-- Session I's finding: rooting, pledges and records join on franchise_id, so a franchise is one sport.
select is((select count(*) from (select franchise_id from public.teams group by 1 having count(distinct sport_id) > 1) x), 0::bigint,
  'no franchise_id is shared by teams of different sports');

-- Venue nouns
select is(public.venue_noun('ncaamb'), 'arena', 'college basketball plays in an arena');
select is(public.venue_noun('ncaawb', true), 'arenas', 'plural arena');
select is(public.venue_noun('ncaaf'), 'stadium', 'college football plays in a stadium');
select is(public.venue_noun('ncaams'), 'stadium', 'college soccer plays in a stadium');

-- Fixtures: two Miamis, a school with an alias, a conference across two sports.
insert into public.conferences (id, key, name, short_name, provider_ids) values
  ('f1000000-0000-4000-8000-0000000000c1', 'f100-big-conf', 'F100 Big Conference', 'F100 Big', '{"ncaaf":"9005","ncaamb":"9007"}');
insert into public.schools (id, key, short_name, name, espn_location, home_city, state, espn_school_id) values
  ('f1000000-0000-4000-8000-0000000000a1', 'f100-miami', 'Fmiamix', 'Fmiamix Hurricanes', 'Fmiamix', 'Coral Gables', 'FL', 'f100-2390'),
  ('f1000000-0000-4000-8000-0000000000a2', 'f100-miami-oh', 'Fmiamix (OH)', 'Fmiamix (OH) RedHawks', 'Fmiamix (OH)', 'Oxford', 'OH', 'f100-193'),
  ('f1000000-0000-4000-8000-0000000000a3', 'f100-alabama', 'Falabamax', 'Falabamax Crimson Tide', 'Falabamax', 'Tuscaloosa', 'AL', 'f100-333');
insert into public.school_aliases (school_id, alias) values
  ('f1000000-0000-4000-8000-0000000000a3', 'Fbamax');
insert into public.teams (id, sport_id, name, city, abbreviation, provider, provider_team_id, franchise_id, nickname, school_id) values
  ('f1000000-0000-4000-8000-0000000000b1', 'ncaaf',  'Fmiamix Hurricanes', 'Coral Gables', 'FMIA', 'espn_ncaaf',  'f100-2390', 'f100-ncaaf-2390', 'Fmiamix', 'f1000000-0000-4000-8000-0000000000a1'),
  ('f1000000-0000-4000-8000-0000000000b2', 'ncaamb', 'Fmiamix Hurricanes', 'Coral Gables', 'FMIA', 'espn_ncaamb', 'f100-2390', 'f100-ncaamb-2390', 'Fmiamix', 'f1000000-0000-4000-8000-0000000000a1'),
  ('f1000000-0000-4000-8000-0000000000b3', 'ncaawb', 'Fmiamix Hurricanes', 'Coral Gables', 'FMIA', 'espn_ncaawb', 'f100-2390', 'f100-ncaawb-2390', 'Fmiamix', 'f1000000-0000-4000-8000-0000000000a1'),
  ('f1000000-0000-4000-8000-0000000000b4', 'ncaaf',  'Fmiamix (OH) RedHawks', 'Oxford', 'FMOH', 'espn_ncaaf', 'f100-193', 'f100-ncaaf-193', 'Fmiamix (OH)', 'f1000000-0000-4000-8000-0000000000a2');
insert into public.team_seasons (team_id, season, conference_id, division_level) values
  ('f1000000-0000-4000-8000-0000000000b1', 2024, 'f1000000-0000-4000-8000-0000000000c1', 'fbs'),
  ('f1000000-0000-4000-8000-0000000000b2', 2024, 'f1000000-0000-4000-8000-0000000000c1', 'd1');

-- Schema rules
select is((select search_name from public.schools where key = 'f100-miami-oh'), public.search_normalize_v2('Fmiamix (OH)'),
  'a school keeps a normalized search name');
select is((select search_name from public.school_aliases where alias = 'Fbamax'), 'fbamax', 'an alias keeps a normalized search name');
select throws_ok($$insert into public.teams (sport_id, name, city, abbreviation, provider, provider_team_id, franchise_id, school_id)
  values ('ncaaf', 'Dup', 'X', 'DUP', 'espn_ncaaf', 'f100-dup', 'f100-dup', 'f1000000-0000-4000-8000-0000000000a1')$$,
  '23505', null, 'a school has one team per sport');
select throws_ok($$insert into public.teams (sport_id, name, city, abbreviation, provider, provider_team_id, franchise_id, school_id)
  values ('nba', 'Pro', 'X', 'PRO', 'test', 'f100-pro', 'f100-pro', 'f1000000-0000-4000-8000-0000000000a3')$$,
  '23514', null, 'a pro team cannot point at a school');
select throws_ok($$insert into public.team_seasons (team_id, season, division_level) values ('f1000000-0000-4000-8000-0000000000b4', 2024, 'd2')$$,
  '23514', null, 'division_level is fbs, fcs or d1');
select lives_ok($$insert into public.team_seasons (team_id, season, conference_id, division_level) values ('f1000000-0000-4000-8000-0000000000b4', 2021, null, 'fcs')$$,
  'an independent has no conference');
select throws_ok($$insert into public.communities (slug, name, kind) values ('f100-conf-x', 'X', 'conference')$$,
  '23514', null, 'a conference community names its conference');
select lives_ok($$insert into public.communities (slug, name, kind, school_id) values ('f100-miami', 'Fmiamix', 'school', 'f1000000-0000-4000-8000-0000000000a1')$$,
  'a school community');
select throws_ok($$insert into public.communities (slug, name, kind, school_id) values ('f100-miami-2', 'Fmiamix again', 'school', 'f1000000-0000-4000-8000-0000000000a1')$$,
  '23505', null, 'one official community per school');
select lives_ok($$insert into public.communities (slug, name, kind, conference_id) values ('f100-big', 'F100 Big', 'conference', 'f1000000-0000-4000-8000-0000000000c1')$$,
  'a conference community');
select lives_ok($$insert into public.team_colors (team_id, fill_hex, on_fill_hex, primary_light_hex, secondary_light_hex, primary_dark_hex, secondary_dark_hex, source)
  values ('f1000000-0000-4000-8000-0000000000b1', '#005030', '#ffffff', '#005030', '#f47321', '#3fa36b', '#f47321', 'espn_tuned')$$,
  'a generated palette is source espn_tuned');

-- As a signed-in fan
insert into auth.users (id, email) values ('f1000000-0000-4000-8000-0000000000e1', 'f100-fan@test');
set local role authenticated;
set local request.jwt.claims to '{"sub":"f1000000-0000-4000-8000-0000000000e1","role":"authenticated"}';

select is((select count(*) from public.schools where key like 'f100-%'), 3::bigint, 'a fan reads schools');
select is((select count(*) from public.team_seasons ts join public.teams t on t.id = ts.team_id where t.provider_team_id like 'f100-%'), 3::bigint,
  'a fan reads team seasons');
select throws_ok($$insert into public.schools (key, short_name, name, espn_location, espn_school_id) values ('f100-x', 'X', 'X', 'X', 'f100-x')$$,
  '42501', null, 'a fan cannot write schools');
select is((select array_agg(key order by key) from public.search_schools('fmiamix') where key like 'f100-%'),
  array['f100-miami','f100-miami-oh'], 'an ambiguous name returns both schools');
select is((select tier from public.search_schools('fmiamix') where key = 'f100-miami'), 0, 'the exact name ranks first');
select is((select key from public.search_schools('fbamax') where key like 'f100-%' limit 1), 'f100-alabama', 'an alias finds its school');
select is((select conference_key from public.search_schools('fmiamix') where key = 'f100-miami'), 'f100-big-conf',
  'a result carries the school''s latest conference');
select is((select count(*) from public.follow_school('f1000000-0000-4000-8000-0000000000a1', array['ncaaf','ncaawb'])), 2::bigint,
  'follow_school returns the school''s teams in the chosen sports');
select is((select array_agg(t.sport_id order by t.sport_id) from public.user_teams ut join public.teams t on t.id = ut.team_id
  where ut.user_id = 'f1000000-0000-4000-8000-0000000000e1'), array['ncaaf','ncaawb'], 'and makes them the fan''s favorites, nothing else');

select * from finish();
rollback;
