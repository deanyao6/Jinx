-- College soccer, men's and women's (session C, docs/prompts/college/03_soccer.md).
--
-- Soccer's arms of the shared functions: each sits between two "-- ncaams/ncaaws (session C)"
-- marker lines so the integrator can compose football's, basketball's and soccer's arms into the
-- last create-or-replace mechanically (README section 5). Every other line of each body is
-- college's current one, untouched. MLS is the model: a draw is a draw, a shootout records the
-- side that won the kicks, and a pledge on a level match is void (reason `draw`).
--
-- 1. The decision method and the shootout kicks, allowed for the two college soccer sports.
alter table public.games drop constraint games_decision_method_check;
alter table public.games add constraint games_decision_method_check
  check (decision_method is null or (sport_id in ('mls'
    -- ncaams/ncaaws (session C)
    , 'ncaams', 'ncaaws'
    -- ncaams/ncaaws (session C)
    ) and status = 'final'
    and decision_method in ('regulation','extra_time','shootout','aggregate_shootout')));
alter table public.games drop constraint games_shootout_check;
alter table public.games add constraint games_shootout_check check (
  (home_shootout_score is null and away_shootout_score is null
    and decision_method is distinct from 'shootout' and decision_method is distinct from 'aggregate_shootout')
  or (sport_id in ('mls'
    -- ncaams/ncaaws (session C)
    , 'ncaams', 'ncaaws'
    -- ncaams/ncaaws (session C)
    ) and status = 'final'
    and decision_method is not null and decision_method in ('shootout','aggregate_shootout')
    and home_shootout_score is not null and away_shootout_score is not null
    and home_shootout_score >= 0 and away_shootout_score >= 0 and home_shootout_score <> away_shootout_score
    and home_score is not null and away_score is not null
    and (
      (decision_method = 'shootout' and home_score = away_score and not is_tie
        and winner_team_id is not null
        and winner_team_id = case when home_shootout_score > away_shootout_score then home_team_id else away_team_id end)
      or (decision_method = 'aggregate_shootout' and (
        (home_score = away_score and is_tie and winner_team_id is null)
        or (home_score <> away_score and not is_tie and winner_team_id is not null
          and winner_team_id = case when home_score > away_score then home_team_id else away_team_id end)
      ))
    ))
);

-- 2. Pick a side locks at the first goal or halftime (features/checkin/lock.ts has the row).
create or replace function public.estimated_pledge_lock(p_sport text, p_start timestamptz)
returns timestamptz
language sql
immutable
as $$
  select case
    when p_sport = 'nfl' then p_start + interval '12 minutes'
    when p_sport = 'mls' then p_start + interval '15 minutes'
    -- ncaams/ncaaws (session C)
    -- The first goal or halftime; nothing reports the first goal, so halftime: kickoff + 45.
    when p_sport in ('ncaams', 'ncaaws') then p_start + interval '45 minutes'
    -- ncaams/ncaaws (session C)
    else p_start + interval '30 minutes'
  end;
$$;

-- 3. A pledge without a model probability starts from the draw-aware prior, as MLS.
create or replace function public.make_pledge(p_game_id uuid, p_team_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  g record;
  v_prob numeric;
  v_draw numeric;
  v_team_prob numeric;
  v_home_fav boolean;
  v_away_fav boolean;
  v_existing record;
begin
  if v_uid is null then raise exception 'not signed in' using errcode = 'insufficient_privilege'; end if;
  select gm.*, ht.franchise_id home_fr, at.franchise_id away_fr into g
  from public.games gm join public.teams ht on ht.id = gm.home_team_id join public.teams at on at.id = gm.away_team_id
  where gm.id = p_game_id;
  if not found then raise exception 'unknown game' using errcode = 'no_data_found'; end if;
  if p_team_id not in (g.home_team_id, g.away_team_id) then raise exception 'team not in game' using errcode = 'check_violation'; end if;
  if not exists (select 1 from public.checkins where user_id = v_uid and game_id = p_game_id) then
    return jsonb_build_object('ok', false, 'reason', 'not_checked_in');
  end if;
  v_home_fav := exists (select 1 from public.user_teams ut join public.teams t on t.id = ut.team_id where ut.user_id = v_uid and t.franchise_id = g.home_fr);
  v_away_fav := exists (select 1 from public.user_teams ut join public.teams t on t.id = ut.team_id where ut.user_id = v_uid and t.franchise_id = g.away_fr);
  if v_home_fav or v_away_fav then
    return jsonb_build_object('ok', false, 'reason', 'not_neutral');
  end if;
  if g.status = 'final' or now() > g.scheduled_start + interval '6 hours' then
    return jsonb_build_object('ok', false, 'reason', 'game_over');
  end if;
  select * into v_existing from public.pledges where user_id = v_uid and game_id = p_game_id;
  if v_existing.id is not null and v_existing.status <> 'provisional' then
    return jsonb_build_object('ok', false, 'reason', 'already_validated');
  end if;
  select home_win_prob, draw_prob into v_prob, v_draw from public.game_win_prob where game_id = p_game_id;
  v_team_prob := case
    when v_prob is null then (case when g.sport_id = 'mls' then 0.375
      -- ncaams/ncaaws (session C)
      -- A side's share of a match that can be drawn, as MLS: never one minus the other side.
      when g.sport_id in ('ncaams', 'ncaaws') then 0.375
      -- ncaams/ncaaws (session C)
      else 0.5 end)
    when p_team_id = g.home_team_id then v_prob
    else 1 - v_prob - coalesce(v_draw, 0) end;

  insert into public.pledges (user_id, game_id, team_id, pledged_at, win_prob_at_pledge, estimated_lock_at, status)
  values (v_uid, p_game_id, p_team_id, now(), v_team_prob, public.estimated_pledge_lock(g.sport_id, g.scheduled_start), 'provisional')
  on conflict (user_id, game_id) do update
    set team_id = excluded.team_id, pledged_at = excluded.pledged_at, win_prob_at_pledge = excluded.win_prob_at_pledge, status = 'provisional', void_reason = null, result = null;

  return jsonb_build_object('ok', true) || public.game_context(p_game_id);
end;
$$;

-- 4. A level college soccer match voids the pledge (reason `draw`), shootout or not.
create or replace function public.validate_pledges_for_game(p_game_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  g record;
  p record;
  v_status text;
  v_reason text;
  v_result text;
  v_count integer := 0;
  v_team_name text;
  v_stats jsonb;
begin
  select * into g from public.games where id = p_game_id;
  if not found or g.status <> 'final' or g.home_score is null or g.away_score is null then return 0; end if;
  for p in select * from public.pledges where game_id = p_game_id and status = 'provisional' loop
    if g.pledge_lock_at is null or coalesce(g.pledge_lock_reliable, false) = false then
      v_status := 'valid'; v_reason := 'unreliable_timestamps';
    elsif p.pledged_at <= g.pledge_lock_at + interval '60 seconds' then
      v_status := 'valid'; v_reason := null;
    else
      v_status := 'void'; v_reason := 'after_lock';
    end if;
    v_result := case
      when g.home_score = g.away_score then 'tie'
      when (p.team_id = g.home_team_id) = (g.home_score > g.away_score) then 'win'
      else 'loss' end;
    if g.sport_id in ('mls'
        -- ncaams/ncaaws (session C)
        , 'ncaams', 'ncaaws'
        -- ncaams/ncaaws (session C)
        ) and v_result = 'tie' and v_status = 'valid' then
      v_status := 'void'; v_reason := 'draw'; v_result := null;
    end if;
    update public.pledges set status = v_status, void_reason = v_reason, result = v_result, validated_at = now() where id = p.id;
    v_count := v_count + 1;

    select name into v_team_name from public.teams where id = p.team_id;
    if v_status = 'valid' then
      perform public.recompute_rooting_for_user(p.user_id);
      perform public.refresh_user_stats(p.user_id);
      select payload into v_stats from public.user_stats_cache where user_id = p.user_id;
      insert into public.feed_events (actor_user_id, type, game_id, payload)
      values (p.user_id, case when v_result = 'win' then 'pledge_won' else 'pledge_lost' end, p_game_id,
              jsonb_build_object('team_id', p.team_id, 'team_name', v_team_name, 'result', v_result, 'win_prob', p.win_prob_at_pledge));
      insert into public.notifications (user_id, kind, title, body, data)
      values (p.user_id, 'pledge_result',
              case v_result when 'win' then 'Your pledge won' when 'loss' then 'Your pledge lost' else 'Your pledge tied' end,
              format('Your pledge to the %s %s. Pledge record %s–%s, %s vs expected.', v_team_name,
                     case v_result when 'win' then 'won' when 'loss' then 'lost' else 'tied' end,
                     v_stats -> 'pledge' -> 'record' ->> 'wins', v_stats -> 'pledge' -> 'record' ->> 'losses',
                     to_char((v_stats -> 'pledge' ->> 'vs_expected')::numeric, 'FMS0.0')),
              jsonb_build_object('game_id', p_game_id, 'result', v_result));
    elsif v_reason = 'draw' then
      insert into public.notifications (user_id, kind, title, body, data)
      values (p.user_id, 'pledge_void', 'Drawn, no result',
              format('%s drew, so your pick does not count either way.', v_team_name),
              jsonb_build_object('game_id', p_game_id, 'reason', 'draw'));
    else
      insert into public.notifications (user_id, kind, title, body, data)
      values (p.user_id, 'pledge_void', 'Pledge did not count',
              'Your pledge was made after the first score, so it doesn''t count.',
              jsonb_build_object('game_id', p_game_id));
    end if;
  end loop;
  return v_count;
end;
$$;

-- 5. A single-match shootout is the kicks' winner's in the fan's record, as an MLS Cup one.
create or replace function public.user_game_results(p_user uuid)
returns table (
  attendance_id uuid, game_id uuid, sport_id text, season integer, scheduled_start timestamptz, status text,
  venue_id uuid, home_team_id uuid, away_team_id uuid, home_score integer, away_score integer,
  rooting_team_id uuid, rooting_basis text, result text, counted boolean,
  temperature_f integer, duration_minutes integer, innings_or_periods integer, attendance integer
)
language sql
stable
security definer
set search_path = public
as $$
  select a.id, g.id, g.sport_id, g.season, g.scheduled_start, g.status,
         g.venue_id, g.home_team_id, g.away_team_id, g.home_score, g.away_score,
         a.rooting_team_id, a.rooting_basis,
         case
           when g.status <> 'final' or a.rooting_team_id is null or g.home_score is null or g.away_score is null then null
           when g.sport_id in ('mls'
             -- ncaams/ncaaws (session C)
             , 'ncaams', 'ncaaws'
             -- ncaams/ncaaws (session C)
             ) and g.decision_method = 'shootout' then case when a.rooting_team_id = g.winner_team_id then 'win' else 'loss' end
           when g.home_score = g.away_score then 'tie'
           when (a.rooting_team_id = g.home_team_id) = (g.home_score > g.away_score) then 'win'
           else 'loss'
         end as result,
         (g.status = 'final') as counted,
         g.temperature_f, g.duration_minutes, g.innings_or_periods, g.attendance
  from public.attendances a
  join public.games g on g.id = a.game_id
  where a.user_id = p_user and a.status = 'attended';
$$;

-- 6. The welcome wall leaves college soccer out (D8).
create or replace function public.welcome_wall_score_games(p_from timestamptz, p_to timestamptz)
returns table (
  game_id uuid,
  sport_id text,
  scheduled_start timestamptz,
  local_date date,
  night boolean,
  home_team_id uuid,
  away_team_id uuid,
  winner_team_id uuid,
  home_score integer,
  away_score integer,
  venue_name text,
  score integer,
  reasons text[]
)
language sql
stable
security definer
set search_path = public
as $$
  with base as (
    select
      g.id,
      g.sport_id,
      g.scheduled_start,
      g.game_type,
      g.home_team_id,
      g.away_team_id,
      g.winner_team_id,
      g.home_score,
      g.away_score,
      g.attendance,
      g.innings_or_periods,
      v.name as venue_name,
      (g.scheduled_start at time zone coalesce(nullif(v.tz, ''), 'America/New_York')) as local_start,
      ht.division as home_division,
      at.division as away_division,
      ht.abbreviation as home_abbr,
      at.abbreviation as away_abbr,
      abs(g.home_score - g.away_score) as margin,
      g.home_score + g.away_score as combined
    from public.games g
    join public.teams ht on ht.id = g.home_team_id
    join public.teams at on at.id = g.away_team_id
    left join public.venues v on v.id = g.venue_id
    where g.status = 'final'
      and g.game_type in ('regular', 'postseason')
      and not g.is_tie
      and g.home_score is not null
      and g.away_score is not null
      and g.home_score <> g.away_score
      -- ncaams/ncaaws (session C)
      -- College soccer is not on the wall: the wall's client knows the pros (and, from A and B,
      -- football and basketball) only, and D8's ranked-versus-ranked rule has no rank to read
      -- before kickoff in most of soccer's history.
      and g.sport_id not in ('ncaams', 'ncaaws')
      -- ncaams/ncaaws (session C)
      and g.scheduled_start >= p_from
      and g.scheduled_start < p_to
  ),
  facts as (
    select
      b.*,
      extract(dow from b.local_start)::integer as local_dow,
      extract(hour from b.local_start)::integer as local_hour,
      exists (
        select 1 from public.game_events e
        where e.game_id = b.id
          and e.type in ('walk_off', 'walk_off_home_run', 'no_hitter', 'perfect_game', 'pick_six',
                         'buzzer_beater', 'grand_slam', 'walk_off_score')
      ) as has_moment,
      exists (
        select 1 from public.game_events e
        where e.game_id = b.id and e.type in ('overtime', 'extra_innings')
      ) as has_overtime_event,
      exists (
        select 1 from public.game_events e where e.game_id = b.id and e.type = 'comeback_14'
      ) as has_comeback_event,
      (
        -- The most the eventual winner trailed by, from the scoring timeline when it exists.
        select max(case when b.winner_team_id = b.home_team_id
                        then t.away_score - t.home_score
                        else t.home_score - t.away_score end)
        from public.game_scoring_timeline t
        where t.game_id = b.id
      ) as max_deficit,
      case b.sport_id when 'mlb' then 9 when 'nfl' then 4 when 'nba' then 4 else 2 end as regulation,
      case b.sport_id when 'mlb' then 1 when 'nfl' then 8 when 'nba' then 3 else 1 end as one_score,
      case b.sport_id when 'mlb' then 15 when 'nfl' then 55 when 'nba' then 250 else 5 end as high_combined,
      case b.sport_id when 'mlb' then 40000 when 'nfl' then 70000 when 'nba' then 19000 else 25000 end as big_crowd,
      case b.sport_id when 'mlb' then 5 else 14 end as comeback_margin,
      -- The largest markets and the teams a casual fan knows, by abbreviation as the seed spells it.
      case b.sport_id
        when 'mlb' then array['NYY', 'NYM', 'LAD', 'BOS', 'CHC', 'SF', 'PHI', 'ATL', 'HOU']
        when 'nfl' then array['DAL', 'NE', 'GB', 'PHI', 'KC', 'NYG', 'SF', 'PIT', 'CHI']
        when 'nba' then array['LAL', 'GSW', 'BOS', 'NYK', 'CHI', 'MIA', 'PHI', 'DAL']
        else array['LAFC', 'LA', 'MIA', 'ATL', 'SEA', 'NYC', 'RBNY']
      end as markets
    from base b
  ),
  scored as (
    select
      f.*,
      (f.game_type = 'postseason') as is_postseason,
      f.has_moment as is_moment,
      (f.sport_id = 'nfl' and f.local_hour >= 19 and f.local_dow in (0, 1, 4)) as is_primetime,
      (f.home_division is not null and f.home_division = f.away_division) as is_rivalry,
      (f.margin <= f.one_score) as is_one_score,
      (coalesce(f.innings_or_periods, 0) > f.regulation or f.has_overtime_event) as is_overtime,
      (f.has_comeback_event or coalesce(f.max_deficit, 0) >= f.comeback_margin) as is_comeback,
      (f.combined >= f.high_combined) as is_high_scoring,
      (f.home_abbr = any (f.markets) or f.away_abbr = any (f.markets)
        or coalesce(f.attendance, 0) >= f.big_crowd) as is_big_draw
    from facts f
  )
  select
    s.id,
    s.sport_id,
    s.scheduled_start,
    s.local_start::date,
    (s.local_hour >= 17),
    s.home_team_id,
    s.away_team_id,
    s.winner_team_id,
    s.home_score,
    s.away_score,
    s.venue_name,
    (case when s.is_postseason then 100 else 0 end
     + case when s.is_moment then 45 else 0 end
     + case when s.is_primetime then 40 else 0 end
     + case when s.is_rivalry then 35 else 0 end
     + case when s.is_one_score then 30 else 0 end
     + case when s.is_overtime then 30 else 0 end
     + case when s.is_comeback then 25 else 0 end
     + case when s.is_high_scoring then 15 else 0 end
     + case when s.is_big_draw then 10 else 0 end)::integer,
    array_remove(array[
      case when s.is_postseason then 'postseason' end,
      case when s.is_moment then 'moment' end,
      case when s.is_primetime then 'primetime' end,
      case when s.is_rivalry then 'rivalry' end,
      case when s.is_one_score then 'one_score' end,
      case when s.is_overtime then 'overtime' end,
      case when s.is_comeback then 'comeback' end,
      case when s.is_high_scoring then 'high_scoring' end,
      case when s.is_big_draw then 'big_draw' end
    ], null)
  from scored s
$$;
