-- College foundation (session F, docs/prompts/college/00_foundation.md).
-- Five sport rows, schools as first-class rows that teams point at, conferences, conference
-- membership per season, and the community kinds D7 needs. No games: sessions A, B and C load
-- those. Reference rows (schools, teams, conferences, team_seasons, venues, palettes,
-- communities) are loaded by `ingest/src/college/reference.ts --write`, not here: they are
-- generated from ESPN and too many for a migration to carry by hand.

-- 1. Sports -----------------------------------------------------------------------------------
alter table public.sports drop constraint sports_id_check;
alter table public.sports add constraint sports_id_check
  check (id in ('mlb','nfl','nba','mls','ncaaf','ncaamb','ncaawb','ncaams','ncaaws'));
insert into public.sports (id, name) values
  ('ncaaf',  'College football'),
  ('ncaamb', 'Men''s college basketball'),
  ('ncaawb', 'Women''s college basketball'),
  ('ncaams', 'Men''s college soccer'),
  ('ncaaws', 'Women''s college soccer')
on conflict (id) do update set name = excluded.name;

-- 2. Conferences: one row per conference across sports (the Big Ten is one row whether it is
-- football's group 5 or basketball's group 7). provider_ids maps sport to ESPN group id.
create table public.conferences (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check (key ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null,
  short_name text not null,
  abbreviation text,
  provider_ids jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index conferences_provider_ids_idx on public.conferences using gin (provider_ids);
alter table public.conferences enable row level security;
create policy conferences_read_authenticated on public.conferences for select to authenticated using (true);

-- 3. Schools -----------------------------------------------------------------------------------
create table public.schools (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check (key ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  -- What a title shows: "Ohio State", "Ole Miss", "Miami (OH)". Copied to teams.nickname.
  short_name text not null,
  -- The longer form for lists and disambiguation: "Ohio State Buckeyes".
  name text not null,
  espn_location text not null,
  mascot text,
  home_city text,
  state text,
  -- ESPN's school id: football and basketball number a school the same (verification.md).
  espn_school_id text not null unique,
  color_hex text check (color_hex is null or color_hex ~* '^#[0-9a-f]{6}$'),
  alternate_color_hex text check (alternate_color_hex is null or alternate_color_hex ~* '^#[0-9a-f]{6}$'),
  search_name text not null default '',
  created_at timestamptz not null default now()
);
create or replace function public.schools_search_sync()
returns trigger language plpgsql set search_path = public as $$
begin
  new.search_name := public.search_normalize_v2(new.short_name);
  return new;
end $$;
create trigger schools_search_sync before insert or update of short_name on public.schools
  for each row execute function public.schools_search_sync();
create index schools_search_trgm on public.schools using gin (search_name extensions.gin_trgm_ops);
create index schools_search_prefix on public.schools (search_name text_pattern_ops);
alter table public.schools enable row level security;
create policy schools_read_authenticated on public.schools for select to authenticated using (true);

create table public.school_aliases (
  school_id uuid not null references public.schools(id) on delete cascade,
  alias text not null,
  search_name text not null default '',
  primary key (school_id, alias)
);
create trigger school_alias_search_sync before insert or update on public.school_aliases
  for each row execute function public.search_alias_sync_v2();
create index school_alias_search_trgm on public.school_aliases using gin (search_name extensions.gin_trgm_ops);
create index school_alias_search_prefix on public.school_aliases (search_name text_pattern_ops);
alter table public.school_aliases enable row level security;
create policy school_aliases_read_authenticated on public.school_aliases for select to authenticated using (true);

-- 4. Teams point at their school. Pros keep school_id null. Division stays on teams for the pros
-- only; a college team's division is per season, in team_seasons.
alter table public.teams add column school_id uuid references public.schools(id) on delete set null;
create index teams_school_idx on public.teams (school_id) where school_id is not null;
alter table public.teams add constraint teams_school_sport_check
  check (school_id is null or sport_id in ('ncaaf','ncaamb','ncaawb','ncaams','ncaaws'));
create unique index teams_one_per_school_sport on public.teams (school_id, sport_id) where school_id is not null;

-- 5. Conference membership per season. season is the start year, as games.season is.
create table public.team_seasons (
  team_id uuid not null references public.teams(id) on delete cascade,
  season integer not null check (season between 1990 and 2100),
  conference_id uuid references public.conferences(id) on delete set null,
  division_level text not null check (division_level in ('fbs','fcs','d1')),
  -- A football conference's division that season ("SEC East"), when ESPN names one.
  conference_division text,
  primary key (team_id, season)
);
create index team_seasons_conference_idx on public.team_seasons (conference_id, season);
create index team_seasons_season_idx on public.team_seasons (season, division_level);
alter table public.team_seasons enable row level security;
create policy team_seasons_read_authenticated on public.team_seasons for select to authenticated using (true);

-- 6. Communities (D7): one per school, one per conference; venue communities stay kind 'venue'.
alter table public.communities drop constraint communities_kind_check;
alter table public.communities add constraint communities_kind_check
  check (kind in ('team','venue','school','conference','custom'));
alter table public.communities
  add column school_id uuid references public.schools(id) on delete cascade,
  add column conference_id uuid references public.conferences(id) on delete cascade;
alter table public.communities add constraint communities_conference_check
  check (kind <> 'conference' or conference_id is not null);
create unique index communities_one_per_school on public.communities (school_id)
  where kind = 'school' and is_official and school_id is not null;
create unique index communities_one_per_conference on public.communities (conference_id)
  where kind = 'conference' and is_official;

-- 7. Palettes generated from ESPN and tuned by script to the contrast rule.
alter table public.team_colors drop constraint team_colors_source_check;
alter table public.team_colors add constraint team_colors_source_check
  check (source in ('reference','hand_tuned','espn_tuned'));

-- 8. Venue nouns: basketball plays in arenas, football and soccer in stadiums.
create or replace function public.venue_noun(p_sport text, p_plural boolean default false)
returns text language sql immutable as $$
  select case
    when p_sport = 'mlb' then case when p_plural then 'ballparks' else 'ballpark' end
    when p_sport in ('nba','ncaamb','ncaawb') then case when p_plural then 'arenas' else 'arena' end
    else case when p_plural then 'stadiums' else 'stadium' end
  end;
$$;

-- 9. The school picker's search (step 8). Matches the short name, the aliases ("bama", "the u"),
-- the ESPN location and the home city, by prefix and by trigram. An ambiguous query ("miami")
-- returns every school it matches, tied on tier, so the screen asks which.
create or replace function public.search_schools(p_query text, p_limit integer default 20)
returns table (
  school_id uuid, key text, short_name text, name text, home_city text, state text,
  conference_key text, conference_name text, sports text[], match_alias text, tier integer, quality integer
)
language plpgsql stable set search_path = public, extensions as $$
declare q text := public.search_normalize_v2(coalesce(p_query, ''));
begin
  if auth.uid() is null then raise exception 'Sign in to search' using errcode = '42501'; end if;
  if length(q) > 80 then raise exception 'Search is too long' using errcode = '22023'; end if;
  if length(q) < 1 then return; end if;
  return query
  with names as (
    select s.id, s.search_name as n, s.short_name as a from public.schools s
    union all select a.school_id, a.search_name, a.alias from public.school_aliases a
    union all select s.id, public.search_normalize_v2(s.espn_location), s.espn_location from public.schools s
    union all select s.id, public.search_normalize_v2(s.home_city), s.home_city from public.schools s where s.home_city is not null
  ), hits as (
    select distinct on (n.id) n.id, n.a,
      case when n.n = q then 0 when n.n like q || '%' then 1 when n.n like '% ' || q || '%' then 2 else 3 end as t,
      round(extensions.similarity(n.n, q) * 1000)::int as qual
    from names n
    where n.n = q or n.n like q || '%' or n.n like '% ' || q || '%'
       or (length(q) >= 4 and n.n operator(extensions.%) q and extensions.similarity(n.n, q) >= 0.4)
    order by n.id, 3, 4 desc
  ), latest as (
    select distinct on (t.school_id) t.school_id, ts.conference_id
    from public.teams t join public.team_seasons ts on ts.team_id = t.id
    where t.school_id is not null
    order by t.school_id, ts.season desc, (t.sport_id = 'ncaaf') desc
  )
  select s.id, s.key, s.short_name, s.name, s.home_city, s.state, c.key, c.short_name,
    array(select t.sport_id from public.teams t where t.school_id = s.id order by t.sport_id),
    h.a, h.t, h.qual
  from hits h join public.schools s on s.id = h.id
  left join latest l on l.school_id = s.id left join public.conferences c on c.id = l.conference_id
  order by h.t, h.qual desc, s.short_name
  limit greatest(1, least(coalesce(p_limit, 20), 50));
end $$;
revoke all on function public.search_schools(text, integer) from public, anon;
grant execute on function public.search_schools(text, integer) to authenticated;

-- 10. Picking a school picks its teams in the sports the fan chose, and returns the school's
-- teams in those sports. No RETURNING on the insert (STATE.md trap: RLS re-checks returned rows).
create or replace function public.follow_school(p_school uuid, p_sports text[])
returns setof uuid language plpgsql security invoker set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in to pick a school' using errcode = '42501'; end if;
  insert into public.user_teams (user_id, team_id)
  select auth.uid(), t.id from public.teams t
  where t.school_id = p_school and t.sport_id = any (coalesce(p_sports, '{}'))
  on conflict do nothing;
  return query select t.id from public.teams t
  where t.school_id = p_school and t.sport_id = any (coalesce(p_sports, '{}'));
end $$;
revoke all on function public.follow_school(uuid, text[]) from public, anon;
grant execute on function public.follow_school(uuid, text[]) to authenticated;

-- 11. Search v2 validated the league against a hardcoded list of four. Any sport row is a league.

create or replace function public.search_entities_v2(p_phrases text[], p_sport text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'extensions'
AS $function$
declare result jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in to search' using errcode='42501'; end if;
  if cardinality(p_phrases) > 60 or exists(select 1 from unnest(p_phrases) p where length(p)>160)
    then raise exception 'Search is too long' using errcode='22023'; end if;
  if p_sport is not null and p_sport not in (select id from public.sports)
    then raise exception 'Invalid league' using errcode='22023'; end if;
  with phrases as materialized (
    select distinct public.search_normalize_v2(p) as phrase from unnest(p_phrases) p where length(trim(p))>=2
  ), hits as (
    select p.phrase, c.* from phrases p cross join lateral (
      select distinct on (kind,id) * from (
        select t.id, 'team'::text kind,t.name,t.name || ' · ' || upper(t.sport_id) as label, a.alias,
          case when a.search_name=p.phrase then 0 when a.search_name like p.phrase || '%' then 1 else 2 end tier,
          round(extensions.similarity(a.search_name,p.phrase)*1000)::int quality
        from public.team_aliases a join public.teams t on t.id=a.team_id
        where (p_sport is null or t.sport_id=p_sport) and (
          a.search_name=p.phrase or a.search_name like p.phrase || '%' or
          (length(p.phrase)>=4 and p.phrase !~ '^\d+$' and a.search_name operator(extensions.%) p.phrase
           and extensions.similarity(a.search_name,p.phrase)>=0.42))
        union all
        select v.id,'venue',v.name,v.name || coalesce(' · ' || v.city,''),a.alias,
          case when a.search_name=p.phrase then 0 when a.search_name like p.phrase || '%' then 1 else 2 end,
          round(extensions.similarity(a.search_name,p.phrase)*1000)::int
        from public.venue_aliases a join public.venues v on v.id=a.venue_id
        where (p_sport is null or exists(select 1 from public.games vg where vg.venue_id=v.id and vg.sport_id=p_sport) or exists(select 1 from public.teams vt where vt.home_venue_id=v.id and vt.sport_id=p_sport)) and (
          a.search_name=p.phrase or a.search_name like p.phrase || '%' or
          (length(p.phrase)>=4 and p.phrase !~ '^\d+$' and a.search_name operator(extensions.%) p.phrase
           and extensions.similarity(a.search_name,p.phrase)>=0.42))
      ) aliases order by kind,id,tier,quality desc,length(alias),alias
    ) c
  ), ranked as (
    select *,row_number() over(partition by phrase order by tier,quality desc,kind,name,id) as rn from hits
  ) select coalesce(jsonb_agg(to_jsonb(r)-'rn' order by phrase,tier,quality desc,name,id),'[]'::jsonb)
    into result from ranked r where rn<=8;
  return result;
end;
$function$
;

create or replace function public.search_games_v2(p_filters jsonb DEFAULT '{}'::jsonb, p_selection jsonb DEFAULT '{}'::jsonb, p_query text DEFAULT ''::text, p_scope text DEFAULT 'all'::text, p_sort text DEFAULT 'best'::text, p_cursor jsonb DEFAULT NULL::jsonb, p_limit integer DEFAULT 25, p_personal_text boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare
  owner_id uuid := auth.uid();
  sport text := nullif(p_filters->>'sport','');
  season_no integer := (p_filters->>'season')::integer;
  from_date date := (nullif(p_filters->>'from',''))::date;
  to_date date := (nullif(p_filters->>'to',''))::date;
  filter_team uuid := (p_filters->>'teamId')::uuid;
  filter_venue uuid := (p_filters->>'venueId')::uuid;
  venue uuid := (p_selection->>'venueId')::uuid;
  home_id uuid := (p_selection->>'homeId')::uuid;
  away_id uuid := (p_selection->>'awayId')::uuid;
  team_ids uuid[];
  query_text text := public.search_normalize_v2(p_query);
  fingerprint text;
  anchor timestamptz := coalesce((p_cursor->>'anchor')::timestamptz,now());
  cursor_time timestamptz := (p_cursor->>'time')::timestamptz;
  cursor_id uuid := (p_cursor->>'id')::uuid;
  ascending_sort boolean := p_sort='oldest' or (p_sort='best' and coalesce(p_filters->>'time'='upcoming',false));
  page_size integer := coalesce(p_limit,25);
  rows_json jsonb;
  last_row jsonb;
  next_cursor jsonb;
begin
  if owner_id is null then raise exception 'Sign in to search' using errcode='42501'; end if;
  if p_scope not in ('all','mine') or p_sort not in ('best','newest','oldest')
    or page_size not between 1 and 50 or length(p_query)>160
    or (p_personal_text and p_scope<>'mine') or jsonb_typeof(p_filters)<>'object'
    or jsonb_typeof(p_selection)<>'object'
    or (sport is not null and sport not in (select id from public.sports))
    or (p_filters ? 'time' and p_filters->>'time' not in ('past','upcoming'))
    or from_date>to_date then raise exception 'Invalid search filters' using errcode='22023'; end if;
  select coalesce(array_agg(value::uuid),'{}') into team_ids
    from jsonb_array_elements_text(coalesce(p_selection->'teamIds','[]'));
  if cardinality(team_ids)>2 or cardinality(team_ids)<>(select count(distinct x) from unnest(team_ids) x)
    or (home_id is not null and (away_id is null or home_id=away_id))
    or (away_id is not null and home_id is null)
    then raise exception 'Choose two distinct teams for a matchup' using errcode='22023'; end if;
  fingerprint := md5(jsonb_build_array(2,owner_id,p_filters,p_selection,p_query,p_scope,p_sort,p_personal_text)::text);
  if p_cursor is not null and (p_cursor->>'key' is distinct from fingerprint or cursor_time is null or cursor_id is null
      or not(p_cursor ? 'anchor')) then raise exception 'Search changed; restart pagination' using errcode='22023'; end if;

  with own_games as materialized (
    select a.game_id, a.id as attendance_id from public.attendances a
    where a.user_id=owner_id and a.status='attended'
  ), found as (
    select g.id,g.sport_id,g.season,g.season_label,g.game_type,g.scheduled_start,g.status,
      g.home_team_id,ht.name as home_team_name,ht.abbreviation as home_abbr,
      g.away_team_id,at.name as away_team_name,at.abbreviation as away_abbr,
      g.home_score,g.away_score,g.is_tie,g.doubleheader_number,g.winner_team_id,
      g.decision_method,g.home_shootout_score,g.away_shootout_score,
      g.venue_id,v.name as venue_name,v.city as venue_city,
      public.game_local_date(g.scheduled_start,v.tz) as local_date,
      exists(select 1 from own_games o where o.game_id=g.id) as logged
    from public.games g
    join public.teams ht on ht.id=g.home_team_id
    join public.teams at on at.id=g.away_team_id
    left join public.venues v on v.id=g.venue_id
    where (p_scope='all' or exists(select 1 from own_games o where o.game_id=g.id))
      and (sport is null or g.sport_id=sport) and (season_no is null or g.season=season_no)
      and (from_date is null or (g.scheduled_start>=(from_date-1)::timestamptz
        and public.game_local_date(g.scheduled_start,v.tz)>=from_date))
      and (to_date is null or (g.scheduled_start<(to_date+2)::timestamptz
        and public.game_local_date(g.scheduled_start,v.tz)<=to_date))
      and (p_filters->>'time' is null or (p_filters->>'time'='past' and g.scheduled_start<=anchor)
        or (p_filters->>'time'='upcoming' and g.scheduled_start>anchor))
      and (filter_team is null or filter_team in (g.home_team_id,g.away_team_id))
      and (filter_venue is null or g.venue_id=filter_venue)
      and (venue is null or g.venue_id=venue)
      and (home_id is null or g.home_team_id=home_id)
      and (away_id is null or g.away_team_id=away_id)
      and (cardinality(team_ids)=0 or (
        (g.home_team_id=any(team_ids) or g.away_team_id=any(team_ids))
        and (cardinality(team_ids)=1 or (g.home_team_id=any(team_ids) and g.away_team_id=any(team_ids)))))
      and (not p_personal_text or position(query_text in public.search_normalize_v2(
        ht.name || ' ' || ht.abbreviation || ' ' || at.name || ' ' || at.abbreviation || ' ' ||
        coalesce(v.name,'') || ' ' || coalesce(g.home_score::text,'') || ' ' || coalesce(g.away_score::text,'') || ' ' ||
        coalesce(g.away_score::text,'') || ' ' || coalesce(g.home_score::text,'') || ' ' ||
        to_char(public.game_local_date(g.scheduled_start,v.tz),'Mon DD YYYY') || ' ' ||
        coalesce((select string_agg(p.display_name,' ') from own_games o
          join public.attendance_companions ac on ac.attendance_id=o.attendance_id
          join public.people p on p.id=ac.person_id and p.owner_user_id=owner_id where o.game_id=g.id),'')
      ))>0)
      and (p_cursor is null or (ascending_sort and (g.scheduled_start,g.id)>(cursor_time,cursor_id))
        or (not ascending_sort and (g.scheduled_start,g.id)<(cursor_time,cursor_id)))
    order by case when ascending_sort then g.scheduled_start end asc,
      case when not ascending_sort then g.scheduled_start end desc,
      case when ascending_sort then g.id end asc, case when not ascending_sort then g.id end desc
    limit page_size+1
  ) select coalesce(jsonb_agg(to_jsonb(f)),'[]') into rows_json from found f;
  if jsonb_array_length(rows_json)>page_size then
    rows_json := rows_json - page_size;
    last_row := rows_json->(page_size-1);
    next_cursor := jsonb_build_object('key',fingerprint,'anchor',anchor,'time',last_row->>'scheduled_start','id',last_row->>'id');
  end if;
  return jsonb_build_object('rows',rows_json,'nextCursor',next_cursor);
end;
$function$
;
