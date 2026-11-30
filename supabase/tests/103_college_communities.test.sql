-- College communities (migration 20261130000400; README D7): one per school, one per conference,
-- venue communities for FBS stadiums only, none per college team, and a pro venue's community
-- never moves to a same-named college venue. Own "f103" fixtures; passes empty and loaded.
begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

insert into public.venues (id, key, name, state) values
  ('f1030000-0000-4000-8000-0000000000d1', 'f103-pro-dome', 'F103 Memorial Stadium', 'NE'),
  ('f1030000-0000-4000-8000-0000000000d2', 'f103-fbs-field', 'F103 Memorial Stadium', 'IL'),
  ('f1030000-0000-4000-8000-0000000000d3', 'f103-fcs-field', 'F103 Small Field', 'MT'),
  ('f1030000-0000-4000-8000-0000000000d4', 'f103-gym', 'F103 Gym', 'MT');
insert into public.teams (id, sport_id, name, city, abbreviation, provider, provider_team_id, franchise_id, nickname, home_venue_id) values
  ('f1030000-0000-4000-8000-0000000000e9', 'nfl', 'F103 Pros', 'X', 'F13', 'test', 'f103-pro', 'f103-pro', 'F103 Pros', 'f1030000-0000-4000-8000-0000000000d1');
insert into public.conferences (id, key, name, short_name) values
  ('f1030000-0000-4000-8000-0000000000c1', 'f103-conf', 'F103 Conference', 'F103'),
  ('f1030000-0000-4000-8000-0000000000c2', 'f103-gone', 'F103 Defunct Conference', 'F103 Gone');
insert into public.schools (id, key, short_name, name, espn_location, espn_school_id) values
  ('f1030000-0000-4000-8000-0000000000a1', 'f103-big-u', 'F103 Big U', 'F103 Big U Owls', 'F103 Big U', 'f103-1'),
  ('f1030000-0000-4000-8000-0000000000a2', 'f103-small-u', 'F103 Small U', 'F103 Small U Elk', 'F103 Small U', 'f103-2');
insert into public.teams (id, sport_id, name, city, abbreviation, provider, provider_team_id, franchise_id, school_id, home_venue_id) values
  ('f1030000-0000-4000-8000-0000000000b1', 'ncaaf', 'F103 Big U Owls', 'X', 'FBU', 'espn_ncaaf', 'f103-1', 'f103-f-1', 'f1030000-0000-4000-8000-0000000000a1', 'f1030000-0000-4000-8000-0000000000d2'),
  ('f1030000-0000-4000-8000-0000000000b2', 'ncaaf', 'F103 Small U Elk', 'X', 'FSU', 'espn_ncaaf', 'f103-2', 'f103-f-2', 'f1030000-0000-4000-8000-0000000000a2', 'f1030000-0000-4000-8000-0000000000d3'),
  ('f1030000-0000-4000-8000-0000000000b3', 'ncaamb', 'F103 Small U Elk', 'X', 'FSU', 'espn_ncaamb', 'f103-2', 'f103-mb-2', 'f1030000-0000-4000-8000-0000000000a2', 'f1030000-0000-4000-8000-0000000000d4');
-- A lower-division opponent: college, active, no school. It must get no community.
insert into public.teams (id, sport_id, name, city, abbreviation, provider, provider_team_id, franchise_id, nickname, home_venue_id) values
  ('f1030000-0000-4000-8000-0000000000b9', 'ncaaf', 'F103 Div II Visitors', 'X', 'FDV', 'espn_ncaaf', 'f103-d2', 'f103-f-d2', 'F103 Div II', 'f1030000-0000-4000-8000-0000000000d3');
insert into public.team_seasons (team_id, season, conference_id, division_level) values
  ('f1030000-0000-4000-8000-0000000000b1', 2026, 'f1030000-0000-4000-8000-0000000000c1', 'fbs'),
  ('f1030000-0000-4000-8000-0000000000b2', 2021, 'f1030000-0000-4000-8000-0000000000c2', 'fcs'),
  ('f1030000-0000-4000-8000-0000000000b2', 2022, null, 'fbs'),
  ('f1030000-0000-4000-8000-0000000000b2', 2026, null, 'fcs');

select public.seed_official_communities();

select is((select count(*) from public.communities where kind = 'school' and school_id in
  ('f1030000-0000-4000-8000-0000000000a1', 'f1030000-0000-4000-8000-0000000000a2')), 2::bigint, 'one community per school');
select is((select slug from public.communities where school_id = 'f1030000-0000-4000-8000-0000000000a1'), 'f103-big-u',
  'a school community is slugged by the school key');
select is((select count(*) from public.communities where kind = 'conference' and conference_id = 'f1030000-0000-4000-8000-0000000000c1'),
  1::bigint, 'one community per conference');
select is((select count(*) from public.communities where conference_id = 'f1030000-0000-4000-8000-0000000000c2'), 0::bigint,
  'a conference with no member this season gets no community');
select is((select count(*) from public.communities where kind = 'team' and team_id in
  ('f1030000-0000-4000-8000-0000000000b1', 'f1030000-0000-4000-8000-0000000000b2', 'f1030000-0000-4000-8000-0000000000b3')),
  0::bigint, 'no community per college team');
select is((select count(*) from public.communities where kind = 'venue' and venue_id = 'f1030000-0000-4000-8000-0000000000d2'), 1::bigint,
  'an FBS stadium gets a community');
select is((select count(*) from public.communities where kind = 'venue' and venue_id in
  ('f1030000-0000-4000-8000-0000000000d3', 'f1030000-0000-4000-8000-0000000000d4')), 0::bigint,
  'a stadium whose team is FCS in its latest season, and a gym, do not');
select is((select count(*) from public.communities where team_id = 'f1030000-0000-4000-8000-0000000000b9'), 0::bigint,
  'an outside opponent (college, active, no school) gets no team community');
select is((select count(*) from public.communities where venue_id = 'f1030000-0000-4000-8000-0000000000d3'), 0::bigint,
  'nor does its home field');
select is((select venue_id from public.communities where slug = 'f103-memorial-stadium'), 'f1030000-0000-4000-8000-0000000000d1'::uuid,
  'the pro venue keeps its community and its slug');
select is((select slug from public.communities where venue_id = 'f1030000-0000-4000-8000-0000000000d2'), 'f103-memorial-stadium-il',
  'the same-named college stadium takes its state on the end');

select * from finish();
rollback;
