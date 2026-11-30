-- Conference communities are for conferences that exist (D7; pgTAP 103). The seeder asked only
-- that a conference had members in some season, so the Great West, the 2021 ASUN-WAC Challenge
-- and football's WAC (2002 to 2022) got communities. An official conference community nobody has
-- joined, for a conference with no member this season, is removed.

create or replace function public.seed_official_communities()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- A nickname shared across sports (Cardinals, Giants) gets the sport folded into its slug so
  -- both keep separate communities; every other team's slug is just its nickname.
  insert into public.communities (slug, name, kind, team_id, is_official)
  select
    public.slugify(t.nickname) || case when dupe.nickname is null then '' else '-' || t.sport_id end || '-fans',
    t.nickname || ' Fans', 'team', t.id, true
  from public.teams t
  left join (
    select t2.nickname from public.teams t2 join public.sports sp on sp.id = t2.sport_id and sp.team_communities
    where t2.active group by t2.nickname having count(*) > 1
  ) dupe on dupe.nickname = t.nickname
  where t.active and exists (select 1 from public.sports sp where sp.id = t.sport_id and sp.team_communities)
  on conflict (slug) do update set name = excluded.name, team_id = excluded.team_id;

  insert into public.communities (slug, name, kind, venue_id, is_official)
  select public.slugify(v.name), v.name, 'venue', v.id, true
  from public.venues v
  where exists (select 1 from public.teams t join public.sports sp on sp.id = t.sport_id and sp.team_communities
                where t.home_venue_id = v.id and t.active)
  on conflict (slug) do update set name = excluded.name, venue_id = excluded.venue_id;

  insert into public.communities (slug, name, kind, is_official)
  values ('caltech', 'Caltech', 'school', true)
  on conflict (slug) do update set name = excluded.name;

  -- One per school. The slug is the school's key ("ohio-state", "miami-oh").
  insert into public.communities (slug, name, kind, school_id, is_official)
  select s.key, left(s.short_name, 80), 'school', s.id, true
  from public.schools s
  where not exists (select 1 from public.communities c where c.kind = 'school' and c.school_id = s.id)
  on conflict (slug) do nothing;

  -- One per conference with a member in the current season (the latest in team_seasons): a
  -- defunct one (the Great West, the 2021 ASUN-WAC Challenge) is history, not a community.
  insert into public.communities (slug, name, kind, conference_id, is_official)
  select 'conf-' || c.key, left(c.name, 80), 'conference', c.id, true
  from public.conferences c
  where exists (select 1 from public.team_seasons ts where ts.conference_id = c.id
                  and ts.season = (select max(season) from public.team_seasons))
    and not exists (select 1 from public.communities x where x.kind = 'conference' and x.conference_id = c.id)
  on conflict (slug) do nothing;

  -- FBS stadiums: the home venue of every team that is FBS in its latest season.
  insert into public.communities (slug, name, kind, venue_id, is_official)
  select rtrim(left(case when taken.slug is null and base.same = 1 then base.slug
                         else base.slug || '-' || public.slugify(coalesce(base.state, base.key)) end, 60), '-'),
    left(base.name, 80), 'venue', base.id, true
  from (
    select d.*, count(*) over (partition by d.slug) as same from (
    select distinct v.id, v.name, v.state, v.key, public.slugify(v.name) as slug
    from public.teams t
    join lateral (
      select ts.division_level from public.team_seasons ts where ts.team_id = t.id order by ts.season desc limit 1
    ) latest on latest.division_level = 'fbs'
    join public.venues v on v.id = t.home_venue_id
    where t.sport_id = 'ncaaf' and t.active
    ) d
  ) base
  left join public.communities taken on taken.slug = base.slug and taken.venue_id is distinct from base.id
  where not exists (select 1 from public.communities c where c.kind = 'venue' and c.venue_id = base.id and c.is_official)
  on conflict (slug) do nothing;
end;
$function$;

delete from public.communities c
where c.kind = 'conference' and c.is_official and c.member_count = 0
  and not exists (select 1 from public.team_seasons ts where ts.conference_id = c.conference_id
                    and ts.season = (select max(season) from public.team_seasons));

revoke all on function public.seed_official_communities() from public, anon, authenticated;
