-- The famous-games final is the title game by its round, and a season reads by its label
-- (session I's finding, from session B; pgTAP 105). rebuild_schedule_famous_games() took a
-- season's final as its last postseason game by date, which is right for college basketball only
-- by the calendar (the NIT, WBIT, Crown and CBI finish within days of the title game), and wrote
-- {season} as the start year, so the 2024-25 title read "the 2024 national championship". No
-- sport branch: the pros have no postseason_round and no season_label, so they read as before.

create or replace function public.rebuild_schedule_famous_games()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_count integer;
begin
  create temp table _famous_sched on commit drop as
  with complete as (
    select sport_id, season
    from public.games
    where game_type = 'postseason'
    group by sport_id, season
    having bool_and(status in ('final', 'cancelled'))
       and count(*) filter (where status = 'final') > 0
       and max(scheduled_start) < now() - interval '3 days'
  ),
  finals as (
    select distinct on (g.sport_id, g.season) g.*
    from public.games g
    join complete c on c.sport_id = g.sport_id and c.season = g.season
    where g.game_type = 'postseason' and g.status = 'final'
    -- The title game by its round when the provider names it, else the season's last game:
    -- college basketball's NIT, WBIT and Crown can finish after the title game (2025: Crown
    -- final Apr 6, men's title Apr 7). coalesce, because desc puts nulls first.
    order by g.sport_id, g.season, coalesce(g.postseason_round = 'national_championship', false) desc, g.scheduled_start desc
  ),
  finalists as (
    select f.sport_id, f.season, f.scheduled_start as final_start, t.team_id
    from finals f
    cross join lateral (values (f.home_team_id), (f.away_team_id)) as t (team_id)
  ),
  semis as (
    select distinct on (p.sport_id, p.season, p.team_id) g.*
    from finalists p
    join public.games g
      on g.sport_id = p.sport_id and g.season = p.season and g.game_type = 'postseason' and g.status = 'final'
     and (g.home_team_id = p.team_id or g.away_team_id = p.team_id)
     and g.scheduled_start < p.final_start
     and not exists (
       select 1 from finalists q
       where q.sport_id = p.sport_id and q.season = p.season and q.team_id <> p.team_id
         and q.team_id in (g.home_team_id, g.away_team_id))
    order by p.sport_id, p.season, p.team_id, g.scheduled_start desc
  ),
  picked as (
    select id, 'final'::text as round from finals
    union all
    select id, 'semifinal' from semis
  )
  select
    g.id as game_id,
    case r.round when 'final' then 'championship' else 'playoff' end as category,
    replace(replace(replace(replace(replace(replace(r.title,
      '{winner}', w.nickname), '{loser}', l.nickname), '{score}', sc.score),
      '{season}', coalesce(g.season_label, g.season::text)), '{edition}', ed.edition), '{n}', n.n::text) as title,
    replace(replace(replace(replace(replace(replace(r.story,
      '{winner}', w.nickname), '{loser}', l.nickname), '{score}', sc.score),
      '{season}', coalesce(g.season_label, g.season::text)), '{edition}', ed.edition), '{n}', n.n::text) as story
  from picked pk
  join public.games g on g.id = pk.id
  join public.famous_rounds r on r.sport_id = g.sport_id and r.round = pk.round
  join public.teams w on w.id = case when g.home_score >= g.away_score then g.home_team_id else g.away_team_id end
  join public.teams l on l.id = case when g.home_score >= g.away_score then g.away_team_id else g.home_team_id end
  cross join lateral (
    select greatest(g.home_score, g.away_score)::text || chr(8211) || least(g.home_score, g.away_score)::text as score
  ) sc
  cross join lateral (
    select case r.edition_style
      when 'roman' then public.roman_numeral(g.season - coalesce(r.edition_base, 0))
      else g.season::text end as edition
  ) ed
  cross join lateral (
    select count(*) as n
    from public.games x
    where x.sport_id = g.sport_id and x.season = g.season and x.game_type = 'postseason'
      and x.status = 'final' and x.scheduled_start <= g.scheduled_start
      and ((x.home_team_id = g.home_team_id and x.away_team_id = g.away_team_id)
        or (x.home_team_id = g.away_team_id and x.away_team_id = g.home_team_id))
  ) n
  where g.home_score is not null and g.away_score is not null and coalesce(w.nickname, '') <> '' and coalesce(l.nickname, '') <> '';

  delete from public.famous_games f
  where f.source = 'schedule' and not exists (select 1 from _famous_sched s where s.game_id = f.game_id);

  insert into public.famous_games (game_id, source, category, title, story)
  select game_id, 'schedule', category, title, story from _famous_sched
  on conflict (game_id, source) do update
    set category = excluded.category, title = excluded.title, story = excluded.story
    where famous_games.category is distinct from excluded.category
       or famous_games.title is distinct from excluded.title
       or famous_games.story is distinct from excluded.story;

  select count(*) into v_count from public.famous_games where source = 'schedule';
  drop table _famous_sched;
  return v_count;
end;
$function$;
