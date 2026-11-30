-- goal_games gains three fields every college list reads (shared by football, basketball and
-- soccer; split out of session A's functions file at the integrator's request):
--   homeConference   the home side's conference key in the season of the game, from team_seasons,
--                    so a 2019 visit to Texas counts toward the Big 12 and not the SEC;
--   postseasonRound  games.postseason_round ("bowl", "final_four", ...);
--   isNeutralSite    games.is_neutral_site.
-- The matching filters are GoalFilter.home_conference, postseason_rounds and neutral_site in
-- packages/core/src/goals.ts. Additive: a pro game carries nulls and no pro filter reads them.
create or replace function public.goal_games(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'gameId', u.game_id,
    'sport', u.sport_id,
    'scheduledStart', u.scheduled_start,
    'year', extract(year from (u.scheduled_start at time zone 'America/New_York'))::integer,
    'venueId', u.venue_id,
    'homeTeamId', u.home_team_id,
    'awayTeamId', u.away_team_id,
    'homeFranchiseId', ht.franchise_id,
    'awayFranchiseId', at.franchise_id,
    'rootingTeamId', u.rooting_team_id,
    'rootingFranchiseId', rt.franchise_id,
    'rootingBasis', u.rooting_basis,
    'result', u.result,
    'events', (select coalesce(jsonb_agg(distinct e.type), '[]'::jsonb) from public.game_events e where e.game_id = u.game_id),
    'companions', (select coalesce(jsonb_agg(ac.person_id), '[]'::jsonb) from public.attendance_companions ac where ac.attendance_id = u.attendance_id),
    'isNewVenue', u.venue_id is not null and not exists (
      select 1 from public.user_game_results(p_user) x
      where x.venue_id = u.venue_id and x.counted
        and (x.scheduled_start < u.scheduled_start or (x.scheduled_start = u.scheduled_start and x.attendance_id < u.attendance_id))),
    'isNewState', v.state is not null and not exists (
      select 1 from public.user_game_results(p_user) x
      join public.venues xv on xv.id = x.venue_id
      where xv.state = v.state and x.counted
        and (x.scheduled_start < u.scheduled_start or (x.scheduled_start = u.scheduled_start and x.attendance_id < u.attendance_id))),
    'timezone', v.tz,
    'temperatureF', u.temperature_f,
    'isDoubleheader', g.doubleheader_number is not null,
    'isOpeningDay', u.scheduled_start::date = (
      select min(g2.scheduled_start::date) from public.games g2
      where g2.sport_id = u.sport_id and g2.season = u.season and g2.game_type = 'regular'),
    'distanceFromHomeMiles', case
      when pr.home_lat is null or pr.home_lng is null or v.lat is null or v.lng is null then null
      else round((public.distance_km(pr.home_lat, pr.home_lng, v.lat, v.lng) * 0.621371)::numeric, 1)
    end,
    'pledge', (select jsonb_build_object('status', p.status, 'winProbAtPledge', p.win_prob_at_pledge) from public.pledges p where p.user_id = p_user and p.game_id = u.game_id),
    -- The home side's conference in the season of the game (college), the postseason round and
    -- the neutral flag: what "Every Big Ten stadium", "The Playoff sites" and "Ten bowls" read.
    'homeConference', (select c.key from public.team_seasons ts join public.conferences c on c.id = ts.conference_id
                       where ts.team_id = u.home_team_id and ts.season = u.season),
    'postseasonRound', g.postseason_round,
    'isNeutralSite', g.is_neutral_site,
    'isFinal', u.counted
  ) order by u.scheduled_start), '[]'::jsonb)
  from public.user_game_results(p_user) u
  join public.games g on g.id = u.game_id
  join public.teams ht on ht.id = u.home_team_id
  join public.teams at on at.id = u.away_team_id
  left join public.teams rt on rt.id = u.rooting_team_id
  left join public.venues v on v.id = u.venue_id
  left join public.profiles pr on pr.id = p_user
  where auth.uid() is null or public.can_view_user(p_user);
$$;
