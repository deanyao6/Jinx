-- Seams the college registry found (session F, step 3; pgTAP 101).
-- rebuild_curated_bucket_lists() titled every sport it did not name "Every NFL stadium", so the
-- moment college teams carried home venues it would have written an "ncaaf-all-venues" list of
-- 130-odd campus stadiums under the NFL's name (and the same for basketball and soccer). A sport
-- is now titled explicitly or gets no league-wide list.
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
