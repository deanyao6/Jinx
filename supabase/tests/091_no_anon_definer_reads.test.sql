-- SECURITY DEFINER functions that read other people's data are not executable by anon
-- (migration 20261129230000). The privilege checks need no data, so they hold on CI's empty
-- database; the last check calls goal_games as anon and expects a refusal.
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

select ok(not has_function_privilege('anon', 'public.goal_games(uuid)', 'execute'),
  'anon cannot execute goal_games');
select ok(has_function_privilege('authenticated', 'public.goal_games(uuid)', 'execute'),
  'a signed-in user still can (the goals screen)');
select ok(has_function_privilege('service_role', 'public.goal_games(uuid)', 'execute'),
  'and the service role (evaluate-goals, evaluate-social)');

select ok(not has_function_privilege('anon',
  'public.community_leaderboard(uuid, text, integer, text, boolean, integer)', 'execute'),
  'anon cannot execute community_leaderboard');
select ok(has_function_privilege('authenticated',
  'public.community_leaderboard(uuid, text, integer, text, boolean, integer)', 'execute'),
  'a signed-in user still can');

-- No SECURITY DEFINER function in public that anon may execute takes a user id and lets a null
-- auth.uid() through: the shape of the goal_games bug.
select is(
  (select count(*)::int
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef
     and has_function_privilege('anon', p.oid, 'execute')
     and p.prosrc ilike '%auth.uid() is null or%'),
  0,
  'no anon-executable definer function lets a null auth.uid() through');

set local role anon;
select throws_ok(
  $$ select public.goal_games('00000000-0000-0000-0000-000000000000'::uuid) $$,
  '42501',
  null,
  'calling goal_games as anon is refused');
reset role;

select * from finish();
rollback;
