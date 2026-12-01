-- College basketball's arms in the eight shared sport-keyed functions (session B,
-- docs/prompts/college/02_basketball.md; session I's rule S5). Written against the bodies on
-- `college`; session I adds session A's and C's arms at merge so the last create-or-replace
-- holds every sport. Each arm sits between two `-- ncaamb/ncaawb (session B)` lines.
--
-- Composed by session I at merge (2026-12-01): session A's `-- ncaaf (session A)` arms from
-- 20261201010100 are copied in verbatim, after B's arm at the same place, in
-- reaction_margin_bucket, reaction_period_phrase, estimated_pledge_lock,
-- rebuild_curated_bucket_lists and welcome_wall_score_games (nine arms there, and its comeback
-- test becomes A's `in ('comeback_14', ...)`). publish_wrapped_if_season_over keeps B's title
-- arm alone (rule S9): it already names the sport from `sports` the way A's arm does, and adds
-- the season label. Checked: with every arm removed, each body equals A's base token for token.
--
-- No arm, and why:
--   generate_wrapped   no sport branch basketball changes (v_year is the season for every sport).
--   goal_games         no sport branch at all; "opening day" is the first regular-season date
--                      of the sport and season, which holds for college basketball as is.


create or replace function public.reaction_margin_bucket(p_sport text, p_margin integer)
returns text
language sql
immutable
as $$
  select case
    when coalesce(p_margin, 0) = 0 then 'tied'
    when abs(coalesce(p_margin, 0)) >= case p_sport when 'nfl' then 9 when 'nba' then 10 when 'mls' then 2
        -- ncaamb/ncaawb (session B)
        -- Ten points is two possessions plus, as in the NBA.
        when 'ncaamb' then 10 when 'ncaawb' then 10
        -- ncaamb/ncaawb (session B)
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
  -- ncaamb/ncaawb (session B)
  -- Halves read "2nd 7:40", quarters "Q4 2:31" (periods.ts, clockedWhen).
  elsif p_sport in ('ncaamb', 'ncaawb') then
    m := regexp_match(p_period_label, '^(1st|2nd|Q\d|OT|\dOT)\s+(\d+):(\d+)');
    if m is not null then
      return 'with ' || case when m[2]::int = 0 then 'under a minute' when m[2]::int = 1 then '1 minute' else m[2]::int || ' minutes' end || ' left';
    end if;
  -- ncaamb/ncaawb (session B)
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

create or replace function public.estimated_pledge_lock(p_sport text, p_start timestamptz)
returns timestamptz
language sql
immutable
as $$
  select case
    when p_sport = 'nfl' then p_start + interval '12 minutes'
    when p_sport = 'mls' then p_start + interval '15 minutes'
    -- ncaamb/ncaawb (session B)
    -- 8:00 left in the first half; the end of the first quarter (pledge.ts LOCK_RULES).
    when p_sport = 'ncaamb' then p_start + interval '20 minutes'
    when p_sport = 'ncaawb' then p_start + interval '25 minutes'
    -- ncaamb/ncaawb (session B)
    -- ncaaf (session A)
    when p_sport = 'ncaaf' then p_start + interval '12 minutes'
    -- ncaaf (session A)
    else p_start + interval '30 minutes'
  end;
$$;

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
      -- ncaamb/ncaawb (session B)
      -- D8: college basketball reaches the wall only from the postseason or a ranked-versus-ranked
      -- game, so it never fills with non-conference blowouts. Rank is AP 1-25 (null otherwise).
      and (g.sport_id not in ('ncaamb', 'ncaawb')
           or g.game_type = 'postseason'
           or (g.home_rank is not null and g.away_rank is not null))
      -- ncaamb/ncaawb (session B)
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
                         'buzzer_beater', 'grand_slam', 'walk_off_score',
                         -- ncaamb/ncaawb (session B)
                         'upset', 'seed_upset', 'fifty_points'
                         -- ncaamb/ncaawb (session B)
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
        -- ncaamb/ncaawb (session B)
        when 'ncaamb' then 2 when 'ncaawb' then 4
        -- ncaamb/ncaawb (session B)
        -- ncaaf (session A)
        when 'ncaaf' then 4
        -- ncaaf (session A)
        else 2 end as regulation,
      case b.sport_id when 'mlb' then 1 when 'nfl' then 8 when 'nba' then 3
        -- ncaamb/ncaawb (session B)
        when 'ncaamb' then 3 when 'ncaawb' then 3
        -- ncaamb/ncaawb (session B)
        -- ncaaf (session A)
        when 'ncaaf' then 8
        -- ncaaf (session A)
        else 1 end as one_score,
      case b.sport_id when 'mlb' then 15 when 'nfl' then 55 when 'nba' then 250
        -- ncaamb/ncaawb (session B)
        when 'ncaamb' then 170 when 'ncaawb' then 160
        -- ncaamb/ncaawb (session B)
        -- ncaaf (session A)
        when 'ncaaf' then 80
        -- ncaaf (session A)
        else 5 end as high_combined,
      case b.sport_id when 'mlb' then 40000 when 'nfl' then 70000 when 'nba' then 19000
        -- ncaamb/ncaawb (session B)
        when 'ncaamb' then 15000 when 'ncaawb' then 10000
        -- ncaamb/ncaawb (session B)
        -- ncaaf (session A)
        when 'ncaaf' then 90000
        -- ncaaf (session A)
        else 25000 end as big_crowd,
      case b.sport_id when 'mlb' then 5
        -- ncaamb/ncaawb (session B)
        when 'ncaamb' then 15 when 'ncaawb' then 15
        -- ncaamb/ncaawb (session B)
        -- ncaaf (session A)
        when 'ncaaf' then 21
        -- ncaaf (session A)
        else 14 end as comeback_margin,
      -- The largest markets and the teams a casual fan knows, by abbreviation as the seed spells it.
      case b.sport_id
        when 'mlb' then array['NYY', 'NYM', 'LAD', 'BOS', 'CHC', 'SF', 'PHI', 'ATL', 'HOU']
        when 'nfl' then array['DAL', 'NE', 'GB', 'PHI', 'KC', 'NYG', 'SF', 'PIT', 'CHI']
        when 'nba' then array['LAL', 'GSW', 'BOS', 'NYK', 'CHI', 'MIA', 'PHI', 'DAL']
        -- ncaamb/ncaawb (session B)
        -- The programs a casual fan knows, as seed/college_teams.json abbreviates them.
        when 'ncaamb' then array['DUKE', 'UNC', 'UK', 'KU', 'CONN', 'IU', 'MSU', 'UCLA', 'GONZ', 'VILL']
        when 'ncaawb' then array['CONN', 'SC', 'IOWA', 'LSU', 'STAN', 'TENN', 'ND', 'TEX', 'UCLA']
        -- ncaamb/ncaawb (session B)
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
    values (u.user_id, 'wrapped_ready', 'Your ' ||
      -- ncaamb/ncaawb (session B)
      -- The season as the data names it ("2025-26" for basketball, from games.season_label),
      -- else the year: no branch on the sport, so football and the pros keep "2025".
      coalesce((select g.season_label from public.games g
                where g.sport_id = p_sport and g.season = p_season and g.season_label is not null
                limit 1), p_season::text)
      -- The sport's own label ("Men's college basketball"), never the id shouted (session A's form).
      || ' ' || coalesce((select case when s.id in ('mlb','nfl','nba','mls') then upper(s.id) else lower(s.name) end from public.sports s where s.id = p_sport), p_sport)
      -- ncaamb/ncaawb (session B)
      || ' Wrapped is ready', 'See your season in numbers.', jsonb_build_object('sport_id', p_sport, 'season', p_season));
    v_count := v_count + 1;
  end loop;
  return v_count;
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

  -- ncaamb/ncaawb (session B)
  -- College basketball lists are by conference in the season of the visit, as football's
  -- (session A's `home_conference` filter, read per game from team_seasons by goal_games).
  -- Conference tournaments are neutral-site, so they never count toward a conference's arenas.
  -- Men's and women's teams mostly share an arena but not always, so each sport has its own.
  insert into public.bucket_lists (slug, title, description, is_curated, definition)
  select t.sport_id || '-conference-' || c.key,
         'Every ' || c.short_name || ' arena' || case when t.sport_id = 'ncaawb' then ', women''s' else '' end,
         'A home game at every school in the conference, counted by the conference each school was in that season.',
         true,
         jsonb_build_object('type', 'distinct_venues', 'target', count(*),
                            'filter', jsonb_build_object('sport', t.sport_id, 'home_conference', c.key, 'neutral_site', false))
  from public.team_seasons ts
  join public.teams t on t.id = ts.team_id and t.sport_id in ('ncaamb', 'ncaawb') and t.active
  join public.conferences c on c.id = ts.conference_id
  where ts.season = (select max(x.season) from public.team_seasons x join public.teams xt on xt.id = x.team_id
                     where xt.sport_id = t.sport_id)
  group by t.sport_id, c.key, c.short_name
  having count(*) >= 4
  on conflict (slug) do update set title = excluded.title, description = excluded.description, definition = excluded.definition;

  insert into public.bucket_lists (slug, title, description, is_curated, definition) values
    -- One list per sport: `national_championship` is football's title game too (session A).
    ('ncaamb-see-a-final-four', 'See a Final Four', 'Be there for a national semifinal or the title game.', true,
     '{"type":"exists","filter":{"sport":"ncaamb","postseason_rounds":["final_four","national_championship"]}}'),
    ('ncaawb-see-a-final-four', 'See a women''s Final Four', 'Be there for a national semifinal or the title game.', true,
     '{"type":"exists","filter":{"sport":"ncaawb","postseason_rounds":["final_four","national_championship"]}}'),
    ('see-a-seed-upset', 'See a March upset', 'A 12 seed or lower beats a 5 or higher in the national tournament.', true,
     '{"type":"exists","filter":{"event":"seed_upset"}}'),
    ('see-a-40-point-game', 'See a 40-point game', 'One college player, forty points.', true,
     '{"type":"exists","filter":{"event":"forty_points"}}')
  on conflict (slug) do update set title = excluded.title, description = excluded.description, definition = excluded.definition;
  -- ncaamb/ncaawb (session B)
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

-- Session I at merge: this file holds the last body of rebuild_curated_bucket_lists, so it builds
-- the lists once more. 20261201010100 called it with football's body only; without this call a
-- database that takes these migrations (hosted) would get no basketball lists until the next seed.
select public.rebuild_curated_bucket_lists();
