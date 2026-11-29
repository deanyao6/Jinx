-- The school picker's two reads (session F, step 8; pgTAP 102), and sports.short_label.
--
-- school_directory(): every school with its latest conference and its teams, ordered for
-- conference sections, so the picker draws about 365 schools in one request with no search.
-- search_schools() gains the same team columns (it is dropped and recreated: its return type
-- changes), so a result can be themed and picked without a second request.

create or replace function public.school_directory()
returns table (
  school_id uuid, key text, short_name text, name text, home_city text, state text,
  conference_key text, conference_name text, sports text[], team_ids uuid[], theme_team_id uuid
)
language sql stable security invoker set search_path = public as $$
  with latest as (
    select distinct on (t.school_id) t.school_id, ts.conference_id
    from public.teams t join public.team_seasons ts on ts.team_id = t.id
    where t.school_id is not null
    order by t.school_id, ts.season desc, (t.sport_id = 'ncaaf') desc
  ), teams as (
    select t.school_id,
      array_agg(t.sport_id order by t.sport_id) as sports,
      array_agg(t.id order by t.sport_id) as team_ids,
      -- The row wears its football team's palette, else its men's basketball one: every team of
      -- a school shares one palette anyway (seed/college_colors.json).
      (array_agg(t.id order by (t.sport_id = 'ncaaf') desc, (t.sport_id = 'ncaamb') desc, t.sport_id))[1] as theme_team_id
    from public.teams t where t.school_id is not null group by t.school_id
  )
  select s.id, s.key, s.short_name, s.name, s.home_city, s.state, c.key, c.short_name,
    coalesce(tm.sports, '{}'), coalesce(tm.team_ids, '{}'), tm.theme_team_id
  from public.schools s
  left join latest l on l.school_id = s.id
  left join public.conferences c on c.id = l.conference_id
  left join teams tm on tm.school_id = s.id
  order by c.short_name nulls last, s.short_name;
$$;
revoke all on function public.school_directory() from public, anon;
grant execute on function public.school_directory() to authenticated;

drop function public.search_schools(text, integer);
create function public.search_schools(p_query text, p_limit integer default 20)
returns table (
  school_id uuid, key text, short_name text, name text, home_city text, state text,
  conference_key text, conference_name text, sports text[], team_ids uuid[], theme_team_id uuid,
  match_alias text, tier integer, quality integer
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
  )
  select d.school_id, d.key, d.short_name, d.name, d.home_city, d.state, d.conference_key, d.conference_name,
    d.sports, d.team_ids, d.theme_team_id, h.a, h.t, h.qual
  from hits h join public.school_directory() d on d.school_id = h.id
  order by h.t, h.qual desc, d.short_name
  limit greatest(1, least(coalesce(p_limit, 20), 50));
end $$;
revoke all on function public.search_schools(text, integer) from public, anon;
grant execute on function public.search_schools(text, integer) to authenticated;

-- A sport's short label (session I's finding, 2026-11-29): search labels a team "Duke Blue Devils
-- · NCAAMB" from upper(sport_id), which is an association's abbreviation (README D3) and the only
-- thing telling the men's team from the women's. The pros read exactly as before.
alter table public.sports add column short_label text;
update public.sports set short_label = v.l from (values
  ('mlb','MLB'),('nfl','NFL'),('nba','NBA'),('mls','MLS'),
  ('ncaaf','CFB'),('ncaamb','MBB'),('ncaawb','WBB'),('ncaams','MSOC'),('ncaaws','WSOC')) v(id, l)
where sports.id = v.id;
-- Nullable on purpose: an insert that predates the column (pgTAP 040) stays valid, and search
-- falls back to upper(sport_id). Every real sport has one (pgTAP 102).
alter table public.sports add constraint sports_short_label_check check (short_label is null or (short_label !~* 'ncaa|naia' and char_length(short_label) <= 5));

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
        select t.id, 'team'::text kind,t.name,t.name || ' · ' || coalesce((select sp.short_label from public.sports sp where sp.id = t.sport_id), upper(t.sport_id)) as label, a.alias,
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
