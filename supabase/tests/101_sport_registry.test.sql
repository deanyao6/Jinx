-- The SQL half of the sport registry (docs/prompts/college/00_foundation.md step 3; the app half
-- is apps/mobile/src/features/sports/__tests__/sportRegistry.test.ts). For every row of `sports`:
--   * the sport-keyed reference tables hold rows for it (honor_kinds, famous_rounds), and
--   * every function that branches on the sport names it, rather than letting it fall through
--     to another sport's `else`,
-- unless the allowlist below says why not and who fills it. An allowlist entry whose sport is now
-- covered is stale and fails too: delete it. Sessions A, B and C remove their entries.
-- Seeded by migrations only, so it passes on CI's empty database and on the loaded local one.
begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

create temp table registry_allow (object text, sport text, reason text, primary key (object, sport)) on commit drop;
insert into registry_allow (object, sport, reason)
select o, s, r from (values
  -- Deliberate pro gaps.
  ('famous_rounds', 'mls', 'no championship round model for MLS yet (MLS_ROLLOUT.md)'),
  ('reaction_margin_bucket', 'mlb', 'MLB is the else branch: a 3-run margin'),
  ('estimated_pledge_lock', 'mlb', 'MLB and the NBA share the else branch: 30 minutes'),
  ('estimated_pledge_lock', 'nba', 'MLB and the NBA share the else branch: 30 minutes'),
  ('welcome_wall_score_games', 'mls', 'MLS is the else branch of each weight'),
  ('generate_wrapped', 'mlb', 'one season rule for every sport except the NFL'),
  ('generate_wrapped', 'nba', 'one season rule for every sport except the NFL'),
  ('generate_wrapped', 'mls', 'one season rule for every sport except the NFL')
) v(o, s, r)
union all
-- College: every object, every college sport, owned by the session that builds the sport.
select o.object, s.sport,
  case s.sport when 'ncaaf' then 'filled by session A'
               when 'ncaams' then 'filled by session C' when 'ncaaws' then 'filled by session C'
               else 'filled by session B' end
from (values ('honor_kinds'), ('famous_rounds'), ('reaction_margin_bucket'), ('reaction_period_phrase'),
             ('estimated_pledge_lock'), ('rebuild_curated_bucket_lists'), ('welcome_wall_score_games'),
             ('generate_wrapped')) o(object)
cross join (values ('ncaaf'), ('ncaamb'), ('ncaawb'), ('ncaams'), ('ncaaws')) s(sport);

create temp view registry_cover as
select 'honor_kinds'::text as object, s.id as sport, exists (select 1 from public.honor_kinds h where h.sport_id = s.id) as covered
from public.sports s
union all
select 'famous_rounds', s.id, exists (select 1 from public.famous_rounds f where f.sport_id = s.id) from public.sports s
union all
select f.name, s.id, exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = f.name and p.prosrc ilike '%''' || s.id || '''%')
from (values ('reaction_margin_bucket'), ('reaction_period_phrase'), ('estimated_pledge_lock'),
             ('rebuild_curated_bucket_lists'), ('welcome_wall_score_games'), ('generate_wrapped')) f(name)
cross join public.sports s;

select is((select count(*) from public.sports), 9::bigint, 'nine sports: the registry covers all of them');

select is(
  (select coalesce(array_agg(c.object || '|' || c.sport order by 1), '{}') from registry_cover c
   where not c.covered and not exists (select 1 from registry_allow a where a.object = c.object and a.sport = c.sport)),
  '{}'::text[], 'every sport-keyed table and function covers every sport, or is allowlisted');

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
