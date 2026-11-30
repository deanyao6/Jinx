-- The school picker's reads (migration 20261130000300): the directory groups schools by their
-- latest conference and carries their teams; search returns the same team columns. Own "f102"
-- fixtures, so it passes on CI's empty database and on the loaded local one.
begin;
create extension if not exists pgtap with schema extensions;
select plan(15);

insert into public.conferences (id, key, name, short_name) values
  ('f1020000-0000-4000-8000-0000000000c1', 'f102-old', 'F102 Old Conference', 'F102 Old'),
  ('f1020000-0000-4000-8000-0000000000c2', 'f102-new', 'F102 New Conference', 'F102 New');
insert into public.schools (id, key, short_name, name, espn_location, espn_school_id) values
  ('f1020000-0000-4000-8000-0000000000a1', 'f102-mover', 'Fmoverx', 'Fmoverx Owls', 'Fmoverx', 'f102-1'),
  ('f1020000-0000-4000-8000-0000000000a2', 'f102-hoops', 'Fhoopsx', 'Fhoopsx Hawks', 'Fhoopsx', 'f102-2'),
  ('f1020000-0000-4000-8000-0000000000a3', 'f102-indy', 'Findyx', 'Findyx Irish', 'Findyx', 'f102-3');
insert into public.teams (id, sport_id, name, city, abbreviation, provider, provider_team_id, franchise_id, school_id) values
  ('f1020000-0000-4000-8000-0000000000b1', 'ncaamb', 'Fmoverx Owls', 'X', 'FMV', 'espn_ncaamb', 'f102-1', 'f102-mb-1', 'f1020000-0000-4000-8000-0000000000a1'),
  ('f1020000-0000-4000-8000-0000000000b2', 'ncaaf',  'Fmoverx Owls', 'X', 'FMV', 'espn_ncaaf',  'f102-1', 'f102-f-1',  'f1020000-0000-4000-8000-0000000000a1'),
  ('f1020000-0000-4000-8000-0000000000b3', 'ncaawb', 'Fhoopsx Hawks', 'X', 'FHP', 'espn_ncaawb', 'f102-2', 'f102-wb-2', 'f1020000-0000-4000-8000-0000000000a2'),
  ('f1020000-0000-4000-8000-0000000000b4', 'ncaaf',  'Findyx Irish', 'X', 'FIN', 'espn_ncaaf',  'f102-3', 'f102-f-3',  'f1020000-0000-4000-8000-0000000000a3'),
  ('f1020000-0000-4000-8000-0000000000b5', 'ncaamb', 'Findyx Irish', 'X', 'FIN', 'espn_ncaamb', 'f102-3', 'f102-mb-3', 'f1020000-0000-4000-8000-0000000000a3');
-- The mover's football moved to the new conference in 2024; its basketball stays in the old one.
-- The independent plays football in no conference and basketball in the old one.
insert into public.team_seasons (team_id, season, conference_id, division_level) values
  ('f1020000-0000-4000-8000-0000000000b2', 2023, 'f1020000-0000-4000-8000-0000000000c1', 'fcs'),
  ('f1020000-0000-4000-8000-0000000000b2', 2024, 'f1020000-0000-4000-8000-0000000000c2', 'fbs'),
  ('f1020000-0000-4000-8000-0000000000b1', 2024, 'f1020000-0000-4000-8000-0000000000c1', 'd1'),
  ('f1020000-0000-4000-8000-0000000000b4', 2024, null, 'fbs'),
  ('f1020000-0000-4000-8000-0000000000b5', 2024, 'f1020000-0000-4000-8000-0000000000c1', 'd1');

insert into auth.users (id, email) values ('f1020000-0000-4000-8000-0000000000e1', 'f102-fan@test');
set local role authenticated;
set local request.jwt.claims to '{"sub":"f1020000-0000-4000-8000-0000000000e1","role":"authenticated"}';

select is((select array_agg(conference_key || ':' || array_to_string(conference_sports, '+') order by conference_key)
  from public.school_directory() where key = 'f102-mover'), array['f102-new:ncaaf', 'f102-old:ncaamb'],
  'a school whose football and basketball conferences differ sits under both, each with its sports');
select is((select array_agg(distinct array_to_string(sports, '+')) from public.school_directory() where key = 'f102-mover'), array['ncaaf+ncaamb'],
  'every row carries every sport the school plays');
select is((select distinct theme_team_id from public.school_directory() where key = 'f102-mover'), 'f1020000-0000-4000-8000-0000000000b2'::uuid,
  'and its football team as the palette to wear');
select is((select theme_team_id from public.school_directory() where key = 'f102-hoops'), 'f1020000-0000-4000-8000-0000000000b3'::uuid,
  'a school without football wears its basketball team');
select ok((select count(*) = 1 and bool_and(conference_key is null) from public.school_directory() where key = 'f102-hoops'),
  'a school with no season row has no conference, and is still listed once');
select is((select conference_key from public.school_directory() where key = 'f102-indy'), 'f102-old',
  'a football independent still sits under its basketball conference');
select is((select jsonb_array_length(conferences) from public.search_schools('fmoverx') where key = 'f102-mover'), 2,
  'search returns all of a school''s conferences');
select is((select conference_key from public.search_schools('fmoverx') where key = 'f102-mover'), 'f102-old',
  'basketball''s first');
select is((select team_ids from public.search_schools('fmoverx') where key = 'f102-mover'),
  array['f1020000-0000-4000-8000-0000000000b2','f1020000-0000-4000-8000-0000000000b1']::uuid[],
  'search returns the school''s teams');
select is((select distinct abbreviation from public.school_directory() where key = 'f102-mover'), 'FMV',
  'the badge reads the team''s abbreviation');
select is((select tier from public.search_schools('fmov') where key = 'f102-mover'), 1, 'a prefix is tier 1');

select is((select array_agg(short_label order by id) from public.sports where id like 'ncaa%'),
  array['CFB','MBB','MSOC','WBB','WSOC'], 'college short labels carry no association mark');
select is((select array_agg(short_label order by id) from public.sports where id in ('mlb','mls','nba','nfl')),
  array['MLB','MLS','NBA','NFL'], 'the pros read as before');

select is((select count(*) from public.sports where short_label is null), 0::bigint, 'every sport has a short label');

reset role;
select ok(not has_function_privilege('anon', 'public.school_directory()', 'execute')
  and not has_function_privilege('anon', 'public.search_schools(text, integer)', 'execute'),
  'the directory and search are for signed-in fans');

select * from finish();
rollback;
