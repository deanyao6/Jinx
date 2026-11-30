-- A game in a season that spans two calendar years carries its two-year label (pgTAP 093;
-- found 2026-11-29 by the college foundation session).
--
-- games.season is the start year for every sport, and season_label was written only for MLS. Text
-- that prints a season fell back to the start year, so the Thunder's June 2025 title read "win the
-- 2024 NBA Finals". The college branch's famous-games text (20261130000900) prints
-- coalesce(season_label, season); this fills the label so that reads "2024-25".
--
-- The rule is a sports row, not a branch: sports.season_spans_years. The NBA spans years; the
-- NFL (whose January games belong to the season that started in September) is still called by
-- its start year, so it does not. College basketball sets the flag on its own rows.
alter table public.sports add column if not exists season_spans_years boolean not null default false;
update public.sports set season_spans_years = true where id = 'nba';

create or replace function public.games_fill_season_label()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.season_label is null and new.season is not null
     and (select s.season_spans_years from public.sports s where s.id = new.sport_id) then
    new.season_label := new.season || '-' || lpad(((new.season + 1) % 100)::text, 2, '0');
  end if;
  return new;
end;
$$;

drop trigger if exists games_fill_season_label on public.games;
create trigger games_fill_season_label before insert or update of season, season_label on public.games
  for each row execute function public.games_fill_season_label();

-- The games already loaded. Only rows that need a label, and only the label column, so no other
-- trigger on games has anything to react to.
update public.games g
set season_label = g.season || '-' || lpad(((g.season + 1) % 100)::text, 2, '0')
from public.sports s
where s.id = g.sport_id and s.season_spans_years and g.season_label is null and g.season is not null;
