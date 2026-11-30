-- The picker's badge reads ESPN's abbreviation ("FIU", "OSU"), not the first three letters of the
-- school's name ("FLO" for Florida International), seen on the simulator walk (session F step 8).
-- school_directory() and search_schools() gain `abbreviation`; nothing else changes.

drop function public.school_directory();
create function public.school_directory()
returns table (
  school_id uuid, key text, short_name text, name text, home_city text, state text,
  conference_key text, conference_name text, conference_sports text[],
  sports text[], team_ids uuid[], theme_team_id uuid, abbreviation text
)
language sql stable security invoker set search_path = public as $$
  with teams as (
    select t.school_id,
      array_agg(t.sport_id order by t.sport_id) as sports,
      array_agg(t.id order by t.sport_id) as team_ids,
      -- The row wears its football team's palette, else its men's basketball one: every team of
      -- a school shares one palette anyway (seed/college_colors.json).
      (array_agg(t.id order by (t.sport_id = 'ncaaf') desc, (t.sport_id = 'ncaamb') desc, t.sport_id))[1] as theme_team_id,
      -- ESPN's abbreviation for the badge ("FIU", not the first letters of the name).
      (array_agg(t.abbreviation order by (t.sport_id = 'ncaamb') desc, (t.sport_id = 'ncaaf') desc, t.sport_id))[1] as abbreviation
    from public.teams t where t.school_id is not null group by t.school_id
  )
  -- One row per school per conference; a school with none at all is listed once, unaffiliated.
  select s.id, s.key, s.short_name, s.name, s.home_city, s.state, c.key, c.short_name, sc.sports,
    coalesce(tm.sports, '{}'), coalesce(tm.team_ids, '{}'), tm.theme_team_id, tm.abbreviation
  from public.schools s
  left join public.school_conferences() sc on sc.school_id = s.id
  left join public.conferences c on c.id = sc.conference_id
  left join teams tm on tm.school_id = s.id
  order by c.short_name nulls last, s.short_name;
$$;
revoke all on function public.school_directory() from public, anon;
grant execute on function public.school_directory() to authenticated;

drop function public.search_schools(text, integer);
create function public.search_schools(p_query text, p_limit integer default 20)
returns table (
  school_id uuid, key text, short_name text, name text, home_city text, state text,
  conference_key text, conference_name text, conferences jsonb,
  sports text[], team_ids uuid[], theme_team_id uuid, abbreviation text,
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
  ), confs as (
    -- Basketball's conference first (it is the one most schools are known by), then football's.
    select sc.school_id,
      jsonb_agg(jsonb_build_object('key', c.key, 'name', c.short_name, 'sports', sc.sports)
        order by ('ncaamb' = any (sc.sports)) desc, c.short_name) as list
    from public.school_conferences() sc join public.conferences c on c.id = sc.conference_id
    group by sc.school_id
  ), d as (
    select distinct on (x.school_id) x.* from public.school_directory() x order by x.school_id
  )
  select d.school_id, d.key, d.short_name, d.name, d.home_city, d.state,
    cf.list -> 0 ->> 'key', cf.list -> 0 ->> 'name', coalesce(cf.list, '[]'::jsonb),
    d.sports, d.team_ids, d.theme_team_id, d.abbreviation, h.a, h.t, h.qual
  from hits h join d on d.school_id = h.id
  left join confs cf on cf.school_id = h.id
  order by h.t, h.qual desc, d.short_name
  limit greatest(1, least(coalesce(p_limit, 20), 50));
end $$;
revoke all on function public.search_schools(text, integer) from public, anon;
grant execute on function public.search_schools(text, integer) to authenticated;
