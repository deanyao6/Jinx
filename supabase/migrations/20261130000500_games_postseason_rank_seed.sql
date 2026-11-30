-- Shared game columns for the college sports (session I's design for A and B, landed by F;
-- pgTAP 104). All nullable, and the row writer emits each only when a provider sets it, so the
-- pros' ingest never touches them.
--
--   postseason_note   the plain display name, sponsor stripped: "Rose Bowl", "CFP Semifinal",
--                     "SEC Championship", "NCAA Tournament, Final Four". Sponsored names are aliases.
--   postseason_round  a stable key for goals and bucket lists, which must never parse display
--                     text: 'bowl', 'cfp_semifinal', 'first_round', 'final_four', ...
--   home_rank, away_rank  the AP rank at kickoff (D8's ranked-versus-ranked, the upset moment)
--   home_seed, away_seed  the tournament or CFP seed. Separate from rank on purpose: ESPN's
--                     curatedRank is the seed in tournament games, and an 11 seed is not ranked 11th.
alter table public.games
  add column postseason_note text check (postseason_note is null or char_length(postseason_note) between 1 and 120),
  add column postseason_round text check (postseason_round is null or postseason_round ~ '^[a-z0-9_]+$'),
  add column home_rank smallint check (home_rank is null or home_rank between 1 and 25),
  add column away_rank smallint check (away_rank is null or away_rank between 1 and 25),
  add column home_seed smallint check (home_seed is null or home_seed between 1 and 16),
  add column away_seed smallint check (away_seed is null or away_seed between 1 and 16);

comment on column public.games.postseason_round is 'Stable key (snake_case) for a postseason round or bowl; never parse postseason_note.';
comment on column public.games.home_rank is 'AP rank at kickoff, 1 to 25; null when unranked or unknown. Not the tournament seed.';
comment on column public.games.home_seed is 'Tournament or playoff seed, 1 to 16; null outside a seeded event.';
