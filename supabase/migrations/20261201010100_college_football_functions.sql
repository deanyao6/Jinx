-- College football's arms of the functions that branch on a sport (session A, 01_football.md).
--
-- Every other body here is college's current one, untouched. Each ncaaf part sits between two
-- "-- ncaaf (session A)" marker lines so the integrator can compose football's, basketball's
-- and soccer's arms into the last create-or-replace mechanically (README section 5; the SQL
-- half of the sport registry, pgTAP 101, is what proves the composition). Rows and tables are
-- in 20261201010000.


-- A two-score lead is big in college football, as in the NFL.
create or replace function public.reaction_margin_bucket(p_sport text, p_margin integer)
returns text
language sql
immutable
as $$
  select case
    when coalesce(p_margin, 0) = 0 then 'tied'
    when abs(coalesce(p_margin, 0)) >= case p_sport when 'nfl' then 9 when 'nba' then 10 when 'mls' then 2
      -- ncaaf (session A)
      when 'ncaaf' then 9
      -- ncaaf (session A)
      else 3 end
      then case when p_margin < 0 then 'down_big' else 'up_big' end
    else case when p_margin < 0 then 'down' else 'up' end
  end;
$$;

create or replace function public.reaction_period_phrase(p_sport text, p_period_label text)
returns text
language plpgsql
immutable
as $$
declare
  m text[];
begin
  if p_period_label is null or p_period_label = '' then return 'late in the game'; end if;
  if p_sport = 'mlb' then
    m := regexp_match(p_period_label, '^(Top|Bottom|Middle|End)\s+(\S+)');
    if m is not null then
      return case m[1] when 'Top' then 'heading into the ' || m[2] when 'Middle' then 'in the middle of the ' || m[2] else 'in the ' || m[2] end;
    end if;
  elsif p_sport in ('nfl', 'nba') then
    m := regexp_match(p_period_label, '^(Q\d|OT|\dOT)\s+(\d+):(\d+)');
    if m is not null then
      return 'with ' || case when m[2]::int = 0 then 'under a minute' when m[2]::int = 1 then '1 minute' else m[2]::int || ' minutes' end || ' left';
    end if;
  -- ncaaf (session A)
  elsif p_sport = 'ncaaf' then
    -- "Q4 6:12" is "with 6 minutes left"; overtime has no clock ("OT", "2OT").
    m := regexp_match(p_period_label, '^(Q\d)\s+(\d+):(\d+)');
    if m is not null then
      return 'with ' || case when m[2]::int = 0 then 'under a minute' when m[2]::int = 1 then '1 minute' else m[2]::int || ' minutes' end || ' left';
    end if;
    if p_period_label ~ '^(\d)?OT' then return 'in overtime'; end if;
  -- ncaaf (session A)
  elsif p_sport = 'mls' then
    m := regexp_match(p_period_label, '^(\d+)''');
    if m is not null then return 'in the ' || m[1] || case when m[1]::int % 10 = 1 and m[1]::int <> 11 then 'st' when m[1]::int % 10 = 2 and m[1]::int <> 12 then 'nd' when m[1]::int % 10 = 3 and m[1]::int <> 13 then 'rd' else 'th' end || ' minute'; end if;
  end if;
  return 'late in the game';
end;
$$;

-- College football: the first score or the end of the first quarter; 12 minutes without live data.
create or replace function public.estimated_pledge_lock(p_sport text, p_start timestamptz)
returns timestamptz
language sql
immutable
as $$
  select case
    when p_sport = 'nfl' then p_start + interval '12 minutes'
    when p_sport = 'mls' then p_start + interval '15 minutes'
    -- ncaaf (session A)
    when p_sport = 'ncaaf' then p_start + interval '12 minutes'
    -- ncaaf (session A)
    else p_start + interval '30 minutes'
  end;
$$;

create or replace function public.rebuild_curated_bucket_lists()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record;
begin
  -- All current venues of each league, in its own word.
  for r in
    select id as sport_id,
           case id
             when 'mlb' then 'All 30 MLB ballparks'
             when 'nba' then 'Every NBA arena'
             when 'mls' then 'Every MLS stadium'
             when 'nfl' then 'Every NFL stadium'
           end as title
    from public.sports
  loop
    -- A sport without a title here has no league-wide list (college lists are by conference,
    -- written by sessions A, B and C), rather than one wrongly called "Every NFL stadium".
    continue when r.title is null;
    insert into public.bucket_lists (slug, title, description, is_curated, definition)
    select r.sport_id || '-all-venues', r.title,
           'Every current home venue in the league.', true,
           jsonb_build_object('type', 'distinct_venues', 'target', count(distinct t.home_venue_id),
                              'filter', jsonb_build_object('venue_ids', jsonb_agg(distinct t.home_venue_id)))
    from public.teams t where t.sport_id = r.sport_id and t.active and t.home_venue_id is not null
    having count(distinct t.home_venue_id) > 0
    on conflict (slug) do update set title = excluded.title, definition = excluded.definition;
  end loop;

  -- Each division's venues.
  for r in select distinct sport_id, division from public.teams where active and division is not null and home_venue_id is not null loop
    insert into public.bucket_lists (slug, title, description, is_curated, definition)
    select r.sport_id || '-division-' || lower(regexp_replace(r.division, '[^a-zA-Z0-9]+', '-', 'g')),
           r.division || ' ' || public.venue_noun(r.sport_id, true),
           'Every home venue in the ' || r.division || '.', true,
           jsonb_build_object('type', 'distinct_venues', 'target', count(distinct t.home_venue_id),
                              'filter', jsonb_build_object('venue_ids', jsonb_agg(distinct t.home_venue_id)))
    from public.teams t where t.sport_id = r.sport_id and t.division = r.division and t.active and t.home_venue_id is not null
    on conflict (slug) do update set title = excluded.title, definition = excluded.definition;
  end loop;

  -- ncaaf (session A)
  -- College football lists are by conference, and by the conference in the season of the visit:
  -- a 2019 game at Texas counts toward the Big 12's list, not the SEC's. So the list is a
  -- filter (`home_conference`, read per game from team_seasons by goal_games), not a set of
  -- venue ids, and its target is the conference's size in the latest season loaded.
  insert into public.bucket_lists (slug, title, description, is_curated, definition)
  select 'ncaaf-conference-' || c.key,
         'Every ' || c.short_name || ' stadium',
         'A home game at every school in the conference, counted by the conference each school was in that season.',
         true,
         jsonb_build_object('type', 'distinct_venues', 'target', count(*),
                            'filter', jsonb_build_object('sport', 'ncaaf', 'home_conference', c.key, 'neutral_site', false))
  from public.team_seasons ts
  join public.teams t on t.id = ts.team_id and t.sport_id = 'ncaaf' and t.active
  join public.conferences c on c.id = ts.conference_id
  where ts.season = (select max(x.season) from public.team_seasons x join public.teams xt on xt.id = x.team_id where xt.sport_id = 'ncaaf')
  group by c.key, c.short_name
  having count(*) >= 4
  on conflict (slug) do update set title = excluded.title, description = excluded.description, definition = excluded.definition;

  insert into public.bucket_lists (slug, title, description, is_curated, definition) values
    ('ncaaf-playoff-sites', 'The Playoff sites', 'See College Football Playoff games at five different stadiums.', true,
     '{"type":"distinct_venues","target":5,"filter":{"sport":"ncaaf","postseason_rounds":["cfp_first_round","cfp_quarterfinal","cfp_semifinal","national_championship"]}}'),
    ('ncaaf-ten-bowls', 'Ten bowls', 'See bowl games at ten different stadiums.', true,
     '{"type":"distinct_venues","target":10,"filter":{"sport":"ncaaf","postseason_rounds":["bowl","cfp_quarterfinal","cfp_semifinal"]}}'),
    ('see-a-21-point-comeback', 'See a 21-point comeback', 'Your side, down three touchdowns, wins.', true,
     '{"type":"exists","filter":{"event":"comeback_21","result":"win"}}'),
    ('see-a-top-ten-upset', 'See a top-ten upset', 'An unranked team beats one of the ten best in the country.', true,
     '{"type":"exists","filter":{"event":"upset"}}'),
    ('see-three-overtimes', 'See three overtimes', 'A game that needed at least three extra periods.', true,
     '{"type":"exists","filter":{"event":"multi_overtime"}}')
  on conflict (slug) do update set title = excluded.title, description = excluded.description, definition = excluded.definition;
  -- ncaaf (session A)

  -- Achievement lists.
  insert into public.bucket_lists (slug, title, description, is_curated, definition) values
    ('see-a-walk-off', 'See a walk-off', 'Be there when the home team wins it in their last at-bat.', true, '{"type":"exists","filter":{"event":"walk_off"}}'),
    ('see-a-no-hitter', 'See a no-hitter', 'One of the rarest things in baseball.', true, '{"type":"exists","filter":{"event":"no_hitter"}}'),
    ('see-a-grand-slam', 'See a grand slam', 'Bases loaded, gone.', true, '{"type":"exists","filter":{"event":"grand_slam"}}'),
    ('see-extra-innings', 'See extra innings', 'Free baseball.', true, '{"type":"exists","filter":{"event":"extra_innings"}}'),
    ('see-overtime', 'See an overtime game', 'Regulation was not enough.', true, '{"type":"exists","filter":{"event":"overtime"}}'),
    ('see-a-pick-six', 'See a pick-six', 'An interception returned for a touchdown.', true, '{"type":"exists","filter":{"event":"pick_six"}}'),
    ('see-a-comeback', 'See a 14-point comeback', 'Your side, down two scores, wins.', true, '{"type":"exists","filter":{"event":"comeback_14","result":"win"}}'),
    ('see-a-buzzer-beater', 'See a buzzer-beater', 'A shot at the horn that ties it or wins it.', true, '{"type":"exists","filter":{"event":"buzzer_beater"}}'),
    ('see-a-50-point-game', 'See a 50-point game', 'One player, fifty points, in front of you.', true, '{"type":"exists","filter":{"event":"fifty_points"}}'),
    ('see-a-triple-double', 'See a triple-double', 'Double figures in three columns.', true, '{"type":"exists","filter":{"event":"triple_double"}}'),
    ('win-ten-pledges', 'Win 10 pledges', 'Pick the right side ten times at neutral games.', true, '{"type":"count","target":10,"filter":{"rooting_basis":"pledge","result":"win"}}')
  on conflict (slug) do update set title = excluded.title, description = excluded.description, definition = excluded.definition;
end;
$function$;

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
      and g.scheduled_start >= p_from
      and g.scheduled_start < p_to
      -- ncaaf (session A)
      -- D8: a college football game is eligible only in the postseason or between two ranked
      -- teams, so the wall does not fill with 70-point non-conference games.
      and (g.sport_id <> 'ncaaf' or g.game_type = 'postseason' or (g.home_rank is not null and g.away_rank is not null))
      -- ncaaf (session A)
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
                         'buzzer_beater', 'grand_slam', 'walk_off_score'
                         -- ncaaf (session A)
                         , 'final_play_return_td', 'top5_upset', 'multi_overtime'
                         -- ncaaf (session A)
                         )
      ) as has_moment,
      exists (
        select 1 from public.game_events e
        where e.game_id = b.id and e.type in ('overtime', 'extra_innings')
      ) as has_overtime_event,
      exists (
        select 1 from public.game_events e where e.game_id = b.id and e.type in ('comeback_14'
          -- ncaaf (session A)
          , 'comeback_21'
          -- ncaaf (session A)
          )
      ) as has_comeback_event,
      (
        -- The most the eventual winner trailed by, from the scoring timeline when it exists.
        select max(case when b.winner_team_id = b.home_team_id
                        then t.away_score - t.home_score
                        else t.home_score - t.away_score end)
        from public.game_scoring_timeline t
        where t.game_id = b.id
      ) as max_deficit,
      case b.sport_id when 'mlb' then 9 when 'nfl' then 4 when 'nba' then 4
        -- ncaaf (session A)
        when 'ncaaf' then 4
        -- ncaaf (session A)
        else 2 end as regulation,
      case b.sport_id when 'mlb' then 1 when 'nfl' then 8 when 'nba' then 3
        -- ncaaf (session A)
        when 'ncaaf' then 8
        -- ncaaf (session A)
        else 1 end as one_score,
      case b.sport_id when 'mlb' then 15 when 'nfl' then 55 when 'nba' then 250
        -- ncaaf (session A)
        when 'ncaaf' then 80
        -- ncaaf (session A)
        else 5 end as high_combined,
      case b.sport_id when 'mlb' then 40000 when 'nfl' then 70000 when 'nba' then 19000
        -- ncaaf (session A)
        when 'ncaaf' then 90000
        -- ncaaf (session A)
        else 25000 end as big_crowd,
      case b.sport_id when 'mlb' then 5
        -- ncaaf (session A)
        when 'ncaaf' then 21
        -- ncaaf (session A)
        else 14 end as comeback_margin,
      -- The largest markets and the teams a casual fan knows, by abbreviation as the seed spells it.
      case b.sport_id
        when 'mlb' then array['NYY', 'NYM', 'LAD', 'BOS', 'CHC', 'SF', 'PHI', 'ATL', 'HOU']
        when 'nfl' then array['DAL', 'NE', 'GB', 'PHI', 'KC', 'NYG', 'SF', 'PIT', 'CHI']
        when 'nba' then array['LAL', 'GSW', 'BOS', 'NYK', 'CHI', 'MIA', 'PHI', 'DAL']
        -- ncaaf (session A)
        -- The programmes a casual fan knows, by ESPN's abbreviation as the seed spells it.
        when 'ncaaf' then array['ALA', 'OSU', 'MICH', 'ND', 'TEX', 'UGA', 'USC', 'LSU', 'PSU', 'OU', 'CLEM', 'FSU']
        -- ncaaf (session A)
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

CREATE OR REPLACE FUNCTION public.generate_wrapped(p_user uuid, p_sport text, p_season integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_home_lat double precision;
  v_home_lng double precision;
  v_games integer;
  v_record jsonb;
  v_teams jsonb;
  v_pledge jsonb;
  v_stamps jsonb;
  v_player jsonb;
  v_moment jsonb;
  v_best jsonb;
  v_worst jsonb;
  v_km numeric;
  v_super jsonb := '{}'::jsonb;
  v_goals jsonb;
  v_year integer;
begin
  select home_lat, home_lng into v_home_lat, v_home_lng from public.profiles where id = p_user;
  create temp table if not exists _wg on commit drop as select * from public.user_game_results(p_user) where false;
  truncate _wg;
  insert into _wg select * from public.user_game_results(p_user) u where u.sport_id = p_sport and u.season = p_season and u.counted;

  select count(*) into v_games from _wg;
  if v_games = 0 then return null; end if;

  select public.record_json(count(*) filter (where result = 'win'), count(*) filter (where result = 'loss'), count(*) filter (where result = 'tie')) into v_record from _wg;

  select coalesce(jsonb_agg(jsonb_build_object('team_id', t.id, 'name', t.name, 'record', public.record_json(w, l, ti)) order by w desc), '[]'::jsonb) into v_teams
  from (
    select rooting_team_id, count(*) filter (where result = 'win') w, count(*) filter (where result = 'loss') l, count(*) filter (where result = 'tie') ti
    from _wg where rooting_team_id is not null group by rooting_team_id
  ) r join public.teams t on t.id = r.rooting_team_id;

  select jsonb_build_object(
    'record', public.record_json(count(*) filter (where u.result = 'win'), count(*) filter (where u.result = 'loss'), count(*) filter (where u.result = 'tie')),
    'vs_expected', round(coalesce(sum(case u.result when 'win' then 1 when 'tie' then 0.5 else 0 end - p.win_prob_at_pledge), 0)::numeric, 2)
  ) into v_pledge
  from _wg u join public.pledges p on p.game_id = u.game_id and p.user_id = p_user and p.status = 'valid'
  where u.rooting_basis = 'pledge';

  select jsonb_build_object(
    'venues', count(distinct venue_id),
    'new', coalesce(jsonb_agg(jsonb_build_object('venue_id', v.id, 'name', v.name) order by first_visit) filter (where is_new), '[]'::jsonb)
  ) into v_stamps
  from (
    select w.venue_id, min(w.scheduled_start) first_visit,
           not exists (select 1 from public.user_game_results(p_user) x where x.venue_id = w.venue_id and x.counted and x.scheduled_start < min(w.scheduled_start)) as is_new
    from _wg w where w.venue_id is not null group by w.venue_id
  ) s join public.venues v on v.id = s.venue_id;

  select jsonb_build_object('player_id', p.id, 'name', p.full_name, 'count', m.cnt) into v_player
  from (select ga.player_id, count(*) cnt from _wg u join public.game_appearances ga on ga.game_id = u.game_id group by ga.player_id order by cnt desc limit 1) m
  join public.players p on p.id = m.player_id;

  select jsonb_build_object('type', e.type, 'game_id', e.game_id, 'player', e.detail ->> 'playerName', 'occurred_at', e.occurred_at) into v_moment
  from _wg u join public.game_events e on e.game_id = u.game_id
  where e.type <> 'home_run'
  order by array_position(array['perfect_game','no_hitter','walk_off_home_run','cycle','walk_off','grand_slam','walk_off_score','comeback_14',
    -- ncaaf (session A)
    'final_play_return_td','top5_upset','multi_overtime','comeback_21','upset','rush_300','pass_500',
    -- ncaaf (session A)
    'pick_six','immaculate_inning','overtime','extra_innings','late_go_ahead_score','kick_return_td','fumble_return_td','long_field_goal','safety','shutout','hat_trick','shootout','comeback_2','red_card'], e.type) nulls last
  limit 1;

  with comp as (
    select p.id, p.display_name, count(*) games,
           count(*) filter (where u.result = 'win') w, count(*) filter (where u.result = 'loss') l, count(*) filter (where u.result = 'tie') ti
    from _wg u join public.attendance_companions ac on ac.attendance_id = u.attendance_id join public.people p on p.id = ac.person_id
    where u.result is not null group by p.id
  )
  select (select jsonb_build_object('person_id', id, 'name', display_name, 'record', public.record_json(w, l, ti)) from comp where w + l >= 2 order by w::numeric / greatest(w + l, 1) desc, games desc limit 1),
         (select jsonb_build_object('person_id', id, 'name', display_name, 'record', public.record_json(w, l, ti)) from comp where w + l >= 2 order by w::numeric / greatest(w + l, 1) asc, games desc limit 1)
  into v_best, v_worst;

  if v_home_lat is not null then
    select round(coalesce(sum(public.distance_km(v_home_lat, v_home_lng, v.lat, v.lng)), 0)::numeric) into v_km
    from _wg u join public.venues v on v.id = u.venue_id where v.lat is not null;
  end if;

  select jsonb_strip_nulls(jsonb_build_object(
    'coldest', (select jsonb_build_object('game_id', game_id, 'value', temperature_f) from _wg where temperature_f is not null order by temperature_f asc limit 1),
    'hottest', (select jsonb_build_object('game_id', game_id, 'value', temperature_f) from _wg where temperature_f is not null order by temperature_f desc limit 1),
    'longest', (select jsonb_build_object('game_id', game_id, 'minutes', duration_minutes, 'periods', innings_or_periods) from _wg where duration_minutes is not null or innings_or_periods is not null order by coalesce(duration_minutes, 0) desc, coalesce(innings_or_periods, 0) desc limit 1),
    'highest_scoring', (select jsonb_build_object('game_id', game_id, 'total', home_score + away_score) from _wg where home_score is not null order by home_score + away_score desc limit 1)
  )) into v_super;

  v_year := case when p_sport = 'nfl' then p_season
    -- ncaaf (session A)
    -- College football's season is named for the autumn it starts in, like the NFL's.
    when p_sport = 'ncaaf' then p_season
    -- ncaaf (session A)
    else p_season end;
  select coalesce(jsonb_agg(jsonb_build_object('goal_id', id, 'title', title)), '[]'::jsonb) into v_goals
  from public.goals where user_id = p_user and year = v_year and completed_at is not null;

  return jsonb_build_object(
    'sport_id', p_sport,
    'season', p_season,
    'cards', jsonb_build_array(
      jsonb_build_object('kind', 'games', 'games', v_games),
      jsonb_build_object('kind', 'record', 'record', v_record, 'teams', v_teams),
      jsonb_build_object('kind', 'pledge', 'pledge', v_pledge),
      jsonb_build_object('kind', 'stamps', 'stamps', v_stamps),
      jsonb_build_object('kind', 'player', 'player', v_player),
      jsonb_build_object('kind', 'moment', 'moment', v_moment),
      jsonb_build_object('kind', 'companions', 'best', v_best, 'worst', v_worst),
      jsonb_build_object('kind', 'miles', 'km', v_km),
      jsonb_build_object('kind', 'superlative', 'superlatives', v_super),
      jsonb_build_object('kind', 'goals', 'goals', v_goals)
    ),
    'generated_at', now()
  );
end;
$function$;

-- goal_games gains three fields for the college lists (additive; basketball reads the same three).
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
    -- ncaaf (session A)
    -- The home side's conference in the season of the game (college), the postseason round and
    -- the neutral flag: what "Every Big Ten stadium", "The Playoff sites" and "Ten bowls" read.
    'homeConference', (select c.key from public.team_seasons ts join public.conferences c on c.id = ts.conference_id
                       where ts.team_id = u.home_team_id and ts.season = u.season),
    'postseasonRound', g.postseason_round,
    'isNeutralSite', g.is_neutral_site,
    -- ncaaf (session A)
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

create or replace function public.publish_wrapped_if_season_over(p_sport text, p_season integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_over boolean;
  u record;
  v_payload jsonb;
  v_count integer := 0;
begin
  select exists (select 1 from public.games where sport_id = p_sport and season = p_season and game_type = 'postseason' and status = 'final')
     and not exists (select 1 from public.games where sport_id = p_sport and season = p_season and status in ('scheduled', 'live'))
     and (select max(scheduled_start) from public.games where sport_id = p_sport and season = p_season and status = 'final') < now() - interval '2 days'
  into v_over;
  if not v_over then return 0; end if;
  for u in
    select distinct a.user_id from public.attendances a join public.games g on g.id = a.game_id
    where g.sport_id = p_sport and g.season = p_season and a.status = 'attended'
      and not exists (select 1 from public.wrapped_snapshots w where w.user_id = a.user_id and w.sport_id = p_sport and w.season = p_season and w.published_at is not null)
  loop
    v_payload := public.generate_wrapped(u.user_id, p_sport, p_season);
    if v_payload is null then continue; end if;
    insert into public.wrapped_snapshots (user_id, sport_id, season, payload, generated_at, published_at)
    values (u.user_id, p_sport, p_season, v_payload, now(), now())
    on conflict (user_id, sport_id, season) do update set payload = excluded.payload, generated_at = now(), published_at = now();
    insert into public.feed_events (actor_user_id, type, payload) values (u.user_id, 'wrapped_published', jsonb_build_object('sport_id', p_sport, 'season', p_season));
    insert into public.notifications (user_id, kind, title, body, data)
    values (u.user_id, 'wrapped_ready',
            -- ncaaf (session A)
            -- The sport's own label ("College football"), never the id shouted ("NCAAF").
            'Your ' || p_season || ' ' || coalesce((select case when s.id in ('mlb','nfl','nba','mls') then upper(s.id) else lower(s.name) end from public.sports s where s.id = p_sport), p_sport) || ' Wrapped is ready'
            -- ncaaf (session A)
            , 'See your season in numbers.', jsonb_build_object('sport_id', p_sport, 'season', p_season));
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- Wrapped's daily publish covers college football: its season ends with the title game in January.
select cron.unschedule('wrapped-daily');
select cron.schedule('wrapped-daily', '0 9 * * *', $$
  select public.publish_wrapped_if_season_over('mlb', extract(year from now())::integer);
  select public.publish_wrapped_if_season_over('nfl', extract(year from now() - interval '2 months')::integer);
  select public.publish_wrapped_if_season_over('nba', extract(year from now() - interval '8 months')::integer);
  select public.publish_wrapped_if_season_over('mls', extract(year from now() - interval '1 month')::integer);
  -- ncaaf (session A)
  select public.publish_wrapped_if_season_over('ncaaf', extract(year from now() - interval '2 months')::integer);
  -- ncaaf (session A)
$$);

select public.rebuild_curated_bucket_lists();
