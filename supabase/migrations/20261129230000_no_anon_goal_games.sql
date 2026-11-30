-- goal_games and community_leaderboard are SECURITY DEFINER and were executable by anyone
-- holding the app's anon key (found 2026-11-29 by the college integrator session; pgTAP 091).
--
-- Neither function ever had a grant or a revoke, so Postgres's default (EXECUTE to PUBLIC) and
-- Supabase's default privileges (EXECUTE to anon) applied. goal_games guards with
-- `where auth.uid() is null or public.can_view_user(p_user)`, meant to let the service role
-- (evaluate-goals, evaluate-social) through; an anon caller has a null auth.uid() too, so it
-- passed, and the payload is a user's games, venues, companions, pledges and distance from home.
-- community_leaderboard listed members' handles, names and avatars to the same caller.
--
-- The callers that should exist: the app, signed in (authenticated), and the Edge Functions
-- (service_role). Both keep execute. With anon and PUBLIC gone, a null auth.uid() inside these
-- functions can only mean the service role, so the guards are right as written; their bodies
-- are left alone because the college branches replace goal_games' body.
revoke execute on function public.goal_games(uuid) from public, anon;
grant execute on function public.goal_games(uuid) to authenticated, service_role;

revoke execute on function public.community_leaderboard(uuid, text, integer, text, boolean, integer) from public, anon;
grant execute on function public.community_leaderboard(uuid, text, integer, text, boolean, integer) to authenticated, service_role;
