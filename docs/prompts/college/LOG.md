# College build log (session I)

Kept by session I, the integrator. Each finding: what, evidence, who owns it, who fixed it, commit.

## Baseline, 2026-11-29 (before A and B load anything)

Local database, read by I:

- Latest applied migration: `20261130000100` (F's schema), then `20260924030300`.
- Games: mlb 65,188; mls 4,962; nba 34,651; nfl 7,289 (112,090 total). No college games.
- `sports`: mlb mls nba ncaaf ncaamb ncaams ncaawb ncaaws nfl.
- Database size: 208 MB.

## How I checks, under Dean's Docker rule (CLAUDE.md on main, f697f4a)

The integrator brief says to run `db:test` often. Dean's later rule overrides that: Docker is
not started for a check. While it is up for A's or B's own work, I uses it for read-only claim
queries (counts, `pg_policies`, `pg_proc`) and never restarts it. The full `db:test` and the
shadow-database diff run once, on the merged tree, in the final gate. Anything not checked
because Docker was down is listed here as unverified.

## Findings

| # | Finding | Evidence | Owner | Fixed in |
|---|---|---|---|---|
| 1 | College teams must not share a `franchise_id` across sports: rooting, favorites, pledges and per-franchise records join on it | `stats.sql:44-45`, `checkin_pledge_imports.sql:46-47,147-148`, `superlatives_v2.sql:269-271`, `famous_games.sql:564-566`; read on origin/college 4a3ffff before reference.ts exists | F | not a bug: 3e9f5fc `reference.ts:216,243` writes `${sport}-${espnId}`, one per team. Asked F for a pgTAP assert to hold it once rows load |
| 2 | Search chip label `t.name · upper(sport_id)` shows "NCAAMB" / "NCAAWB": an association abbreviation (D3), and the only way men's and women's are told apart | `20261130000100` `search_entities_v2`; `SearchScreen.tsx:257` renders `c.label` | F | F, da4e6c1: `sports.short_label` (CFB, MBB, WBB, MSOC, WSOC; pros unchanged; check refuses 'ncaa' and 'naia'), migration `20261130000300`, pgTAP 102. Read by I in the commit; DB run pending the batched check |
| 3 | `useTeams()` and the `team_colors` read were single PostgREST reads, so about 1,700 college teams would cut them at 1,000 rows, ordered so the NFL fell off | F's report | F (found and fixed by F) | da4e6c1: both page; pickers ask for pros only |
| 4 | `sportLabel()` upper-cased the sport id and would print "NCAAF" | F's report | F (found and fixed by F) | da4e6c1: reads core's short labels |
| 5 | `rebuild_curated_bucket_lists()` titled any unnamed sport "Every NFL stadium" | F's report | F (found and fixed by F) | `20261130000200`, pgTAP 101 |
| 6 | `schools.home_city` and `state` come from the football venue first, so off-campus stadiums give the wrong city, copied to every team's `teams.city`: UCLA Pasadena, UConn East Hartford, Villanova Philadelphia, Saint Mary's (Moraga) Leavenworth KS; Morris Brown has neither | `seed/college_schools.json` at a0e2bce; `reference.ts:150-172,266,293` | F | F, 2cf4e91: basketball first, a stopped sport last. I re-read the seed: all four right; Morris Brown (defunct 2009) stays null |
| 7 | ESPN's own football venue addresses are wrong for some schools (Illinois in Lexington VA, Cal Poly in Owings Mills MD), so the venue geocode's 30 km check against ESPN's city would accept a stadium in the wrong state and the geofence would never match | F's 2cf4e91 message | F (venues) | F accepted: a home venue more than 50 km from the school's city is refused and listed for Dean, in the venues commit (pending) |
| 8 | pgTAP 050 test 22 (welcome wall team_key) failed once on CI, run 46328830346 attempt 1 at 00:27Z Monday, then passed on the rerun at 00:31Z, same commit 3ba4ff6, both Sunday evening ET. Pre-existing on main's code, not college. Not the game-1 date pin: it starts at i = 1, so it's always in the past | `gh run view 46328830346`; `050_welcome_wall.test.sql:37-45,102` | jinx-71 (the test is on main) | jinx-71, 4dd4691 on main (read by I). Cause: the filler ordered NBA teams by (abbreviation, id); the inactive Bobcats row `1610612766-CHA-bobcats` shares CHA with the Hornets, the uuid order changes on every reset, and its hyphenated id fails the team_key pattern. Also red on college-football ad0ad7f. Fix: active teams with a provider id only. F merged main into college as 232e3aa (I confirmed 4dd4691 is an ancestor); A told to rebase |
| 9 | A's `20261201010100` fails to apply on a fresh database: "unexpected end of function definition", statement 7, `publish_wrapped_if_season_over`. The S5 closing marker sat on the same line as `, 'See your season in numbers.', jsonb_build_object(...));`, commenting out the end of the insert. My marker convention invited it; rule now: a marker is always alone on its line | CI on college-football 08f2778, failed job log | A | A, 8c577a0. CI green on 7a1cf66 (read by I: Files=61, Tests=925, PASS; 101 and 110 ok) |
| 10 | B's `outsideTeamRow` sets `city` null; `teams.city` is `text not null`, so the first lower-division opponent would fail its batch in the backfill. Invisible in B's database-free scratch tests | `20260915000100_reference_data.sql` (create table public.teams); A uses `city: ''` (`ingest/src/ncaaf/backfill.ts:92`) | B | B, in scratch: `venue.address.city` or '', test asserts a string; lands with B's branch |
| 11 | **Pre-existing, on main and very likely hosted: `goal_games(p_user)` leaks any user's games to anon.** SECURITY DEFINER, never granted or revoked (PUBLIC can execute), guard `auth.uid() is null or can_view_user(p_user)`; anon's uid is null. Payload has companions, pledges, `distanceFromHomeMiles`. Same pattern in `community_leaderboard` (social v2, not on hosted) | Local, read-only, as anon: 1 row returned for a user with attendances, `auth.uid()` null; `proacl` has `=X/postgres`; guard since `20260915000900`; hosted holds through `20260923110000` (STATE.md section 3). Hosted not checked | main (jinx-71) / Dean | **Fixed on main, 409b62a** (`20261129230000`: revoke execute from public and anon, grant to authenticated and service_role; pgTAP 091 includes a catalog check). It sorts before college's migrations, and replacing the body keeps the ACL. F asked to merge main. **Hosted still open: Dean's call.** Caveat sent: pushed alone to hosted, the file fails on `community_leaderboard`, which only exists with social v2 |
| 12 | Pre-existing flake on main: pgTAP 090:13 "profane_name: handle". `handle_new_user` makes 'fan_' + 8 hex of the id plus random hex on a clash; 090's users all start b9000000, and `contains_profanity` reads digits as letters, so a random suffix sometimes spells a listed word. In the product it's a rare sign-up failure on a handle the user never chose | A, CI on college-football 0d52191; I read `20260915000200_user_data.sql` and the test's ids | main (jinx-71) | **Fixed on main, 756253b** (`20261129230100`; pgTAP 090 and 092): distinct leading hex in 090; handle_new_user redraws while a handle is taken or flagged, and blanks a flagged Apple name instead of failing. F asked to merge main |
| 13 | `seed_official_communities()` makes an official team community for every `active and school_id is null` team, using "no school" to mean "pro". A's and B's lower-division opponents are school_id null and active by default, so the next run (load.ts, a reload, the hosted rollout) makes hundreds of official "<Name> Fans" communities, against D7 | `20261130000400` lines ~20-28 (team branch) and 26 (nickname dedupe); found by B reading the discovered functions | F (source) + A and B (data) | **F, 54812ad**: `sports.team_communities` (pros true; `20261130000600`), joined in the team, nickname and pro venue branches; pgTAP 103 case failed before and passes after. I read it on local: ncaaf false, the live body uses the column. 0600 was applied locally after 0700 with `--include-all`; they're independent (0600 doesn't touch goal_games), and the shadow diff proves the order. A and B write outside teams `active: false` (B done in scratch; A done in 44e4776, `ncaaf/plan.ts outsideTeamRow`, nickname the team's own name). A grepped every reader of `teams.active`: community seeding, pro league/division lists, team pickers, passport seals; none selects games, and search_entities_v2 doesn't filter on active (I read it), so opponents' games still show and log |
| 14 | `rebuild_schedule_famous_games()` takes a season's last postseason game as its title game; college basketball's NIT, WNIT, WBIT, Crown and CBI end days before the title (2025: Crown final Apr 6, title Apr 7), so it's right only by the calendar. And `{season}` is the start year ("2024 national championship" for 2024-25). No sport literal, so the registry misses it, and no session owns it | `20260918000100`; found by B | F (shared) | **F, 5728003** (`20261130000900`, pgTAP 105, which failed 4 of 5 before and passes after): the final prefers the national_championship round (coalesced, since desc sorts nulls first); `{season}` = coalesce(season_label, season). MLB and NFL rows on local unchanged |
| 15 | The school picker and search pick one conference per school, preferring football: `school_directory()` and `search_schools()` order by `(sport_id = 'ncaaf') desc`. 46 schools' 2026 football conference differs from their basketball one (Butler, Dayton, Davidson, Drake under the Pioneer Football League; Fordham, Duquesne under the Patriot and the NEC), and UConn, Notre Dame, Chicago State and Merrimack have a null football conference, so they're unlisted | Found by B; **reproduced by I** from `seed/college_team_seasons.json` (latest season per sport, joined by ESPN id): 46 | F | **F, 1ee0610** (`20261130000800`, cases in 102): `school_conferences()` takes each team's conference in its own latest season; the directory has one row per school per conference with `conference_sports`; `search_schools` returns `conferences` jsonb, basketball first. I: pending a read of search for butler and uconn once the reference data is loaded locally |
| 16 | Pre-existing, main and hosted: NBA famous titles read the start year ("win the 2024 NBA Finals" for the Thunder's June 2025 title); NBA games carry no season_label. Local had also never built the NBA's schedule famous games (F's rerun added 78) | Found by F | main (jinx-71) | **Fixed on main** (`20261129230200`, pgTAP 093, CI pending): `sports.season_spans_years` (nba true) and a games trigger filling a null `season_label` for spanning sports, plus a one-off label for loaded NBA games. I read it: only spanning sports are touched. B sets ncaamb and ncaawb true in its own migration (with `add column if not exists`, so order doesn't matter). F to merge main again before ready |

F's pgTAP 100, 101 and 102 have each run alone or not at all (Docker off). The whole suite and
the shadow diff are F's batched end-of-build check, and I's again on the merged tree.

I's assert from finding 1: pgTAP 100 now checks that no `franchise_id` spans two sports (da4e6c1).

## Seed audit of a0e2bce (I, from the JSON, no DB)

374 schools; 1,586 teams (ncaaf 282, ncaamb 372, ncaawb 372, ncaams 213, ncaaws 347); 38 conferences. No franchise_id spans two sports, no duplicate (sport, provider_team_id), no duplicate (school, sport), no mascot in `nickname`, no duplicate short name. Miami / Miami (OH) and Penn / Penn State are separate rows. Providers are `espn_<sport>`, not `espn` (A and B told).

## Shape decisions (I, 2026-11-29)

**S1. Postseason, rank and seed on `games`, one change on `college` landed by F.** A and B asked
for overlapping columns independently. Decided: `postseason_note` (display, sponsor stripped),
`postseason_round` (a stable slug each sport defines, read by goals and bucket lists),
`home_rank`/`away_rank` (AP, 1-25), `home_seed`/`away_seed` (tournament or CFP seed, 1-16),
matching optional `CanonicalGame` fields, and `MomentType` `'upset'` (shared by A and B). Rank and
seed are separate because B found ESPN's `curatedRank` is the seed in tournament games and the
AP rank elsewhere. An 11 seed must not count as "ranked" for the D8 wall rule. Plays variants
and sport-only moments stay in each session's branch. Status: landed by F as 3ba4ff6 (migration `20261130000500`, pgTAP 104). I read `rows.ts`: the new fields
are written only when set, and no pro adapter sets `seasonKey` or `seasonLabel`, so pro rows are unchanged.
Rule given to A and B: a batch upsert writes the union of its rows' keys, so a pass that knows
rank or seed sets it on every row (null when absent), a pass that doesn't leaves all six undefined,
and sdv and scoreboard rows never share a batch.

**S2. Start point.** A cut from a0e2bce on Dean's "go ahead" and holds its backfill and simulator
walk until venues land. B and C wait for F's ready (Dean, relayed by jinx-71); B works in scratch
meanwhile. I briefly told B to cut early and then withdrew it. B had already cut; it removed the worktree
and deleted `college-basketball` locally and on origin (no commits past a0e2bce; I confirmed
origin holds only `college`).

## Facts from A and B worth keeping (to verification.md through them)

- A: no FCS-versus-FCS rows in sdv `cfb_schedules` 2001-2002, so 2002 FCS comes from ESPN `groups=81`. FCS playoff rounds and conference championships are season_type regular; the round is only in notes. Six "completed" 0-0 games (401421096, 401539982, 401637161, 401638341, 401638672, 401655664) still to check. AP ranks from 2004. ESPN summaries before about 2014 have no wallclock and no win probability.
- B: periods per game from `format.regulation.periods` (women's halves through 2014-15). ESPN win probability from 2017-18. No plays in 2005, plays from 2010. `curatedRank` is the seed in tournament games. Tournament ids 22 NCAA, 21 NIT, 37 WNIT, 62 WBIT, 161 Crown. Wallclock +5 h on 401263397 (2021).

**S3. `postseason_round` slugs, across sports.** Basketball (B, `NCAAB_ROUNDS`): first_four,
first_round, second_round, sweet_16, elite_8, final_four, national_championship, nit, womens_nit,
wbit, crown, conference_tournament, conference_championship, early_season_event. Football (A):
'national_championship' and 'conference_championship' with the same meaning, 'bowl', 'cfp_*',
FCS playoff rounds prefixed 'fcs_'. Event-level slugs for NIT/WBIT/Crown; the round is in the note.

**S5. The six shared SQL functions (found by A).** pgTAP 101 needs `reaction_margin_bucket`,
`reaction_period_phrase`, `estimated_pledge_lock`, `rebuild_curated_bucket_lists`,
`welcome_wall_score_games` and `generate_wrapped` to name every sport. A, B and C each
`create or replace` them, so the last migration erases the others' arms, with every branch green
on its own. Decided: each session keeps its function changes in one file (A `20261201010100`, B
`20261201020100`, C `20261201030100`), written against college's bodies, with each sport's arm
self-contained between marker comments. At merge I compose: B's file gains A's arms, C's gains
both. Versions are unchanged, so local `schema_migrations` agrees with the tree; 101 and the
shadow diff on the merged tree prove it. Follow-up for Dean: make these six read sport-keyed rows.
**Correction (jinx-71, read by I on college-football 08f2778):** A's file replaces eight, adding
`goal_games` and `publish_wrapped_if_season_over`, which pgTAP 101 doesn't check. F is asked to add
them (and any other function that branches on sport literals); B is told. Merge proof adds a read
of each composed body in `pg_proc` after the shadow apply: every sport's marker present.

**S6. League chips.** The log sheet, search and goal builder chips are one layout for nine sports:
F is asked to make all three read `SPORTS` and `SPORT_SHORT_LABEL` (suggested: one scrolling row,
pros first) and drop them from `LITERAL_LISTS`; I'll do it at merge if F doesn't. Wall (D8) and
Wrapped stay literal (eligibility); A and B add their rows. **Landed: F, 221ea6b** (`features/sports/SportChips`,
one scrolling row in `SPORTS` order with short labels; search no longer upper-cases). Read by I.
F's 101 will find sport-branching functions from the catalog (lands with F's batched run); I asked
that it also catch single-literal comparisons.

**S7. Highlights for college.** No league site, and the fallback was MLB.com. ESPN's public game
page, "Opens on ESPN.com", from one `ESPN_GAME_PATH` table (B writes it); A's `ncaaf` branch is
folded in as a row at merge; C adds soccer.

**S8. Goal filters by conference-in-season, round and neutral site.** A built them generically in
08f2778 (`goals.ts` `home_conference`, `postseason_rounds`, `neutral_site`; `goal_games` payload
gains `homeConference` from `team_seasons`, `postseasonRound`, `isNeutralSite`) without routing it
through I. Right shape, wrong place: B needed it too. Asked A to split it into one commit for F to
land on college; A's and B's function files then leave `goal_games` alone. **A split it as aad7da4** (branch
`college-goal-filters`, from 221ea6b; migration `20261130000700`). I diffed `goal_games` against
college's current body (`20260924030000`): six added lines, nothing else. **Landed: F fast-forwarded
college to aad7da4**, name unchanged. I deleted `college-goal-filters` after confirming it's an
ancestor of college. F's 101 will register any function comparing against a quoted sport id.
A's finding 9 is fixed in 8c577a0 (markers on their own lines). Rule restated: a
session's *_functions.sql replaces only the functions it adds an arm to.

- B's rehearsal for S5: `20261201020100` arms in six functions (reaction margin and period,
  pledge estimate, wall with D8, Wrapped title, bucket lists); no arm in `generate_wrapped` or
  `goal_games`. Eight lines of single-line case expressions are split differently from college's,
  so they're the hand-merge spots. Compiled by B on a throwaway Homebrew Postgres 15 (not Docker).

- B confirmed `20261201020100` replaces exactly six functions. Bucket lists on A's filter names: per
  conference "Every Big East arena" (women's: "..., women's"), target = conference size in the
  latest season, at least 4; "See a Final Four" one list per sport (`national_championship` is
  shared with football and `GoalFilter.sport` is single); "See a March upset"; "See a 40-point game".
- **S9. The Wrapped title's season.** A's generic arm says "2025" for basketball's 2025-26.
  Decided: read the year from `games.season_label` for the sport and season, falling back to
  `p_season`, not a branch on the sport. B sets `seasonLabel` '2025-26'. I compose it at merge. B writes the coalesce form in its own file;
  `seasonLabel` '2025-26' and `seasonKey` 'ncaamb:2025' (MLS's convention) in `ncaabEventToGame`.

**S10. One Docker window, in order.** F (migrations, reference load, its gate), then A (backfill,
detail, Relive, db:test, walk), then B (branch, backfill, the 400 MB stop), then I's claim checks.
F starts and announces it. Expected: after B applies `20261201020100`, A's arms in the shared
functions are gone locally (S5), so A's 110 goes red on local until the composed merge. A runs its
db:test before B starts.
- A, on 0d52191 (rebased on aad7da4): goal_games is out of its function file. Also added:
  franchise players accept ncaaf rows only with a pinned ESPN id (`famous/franchise.ts`, shared,
  additive), and an in-memory test that the detail upsert never names postseason, rank or seed.

## For Dean

- **Q1, the seed upset (02_basketball.md section 2).** The brief says "seed upset = a 12 over a 5 or worse", and
  the rare (gold) one is "a tournament upset of 4 seed-lines or more". Every 12-over-5 is a 7-line
  gap, so as written every seed upset is gold. B keeps both literal behind one constant. What did
  you mean for gold? (I'd suggest a gap of 11 or more: 14 over 3, 15 over 2, 16 over 1.)

**S4. `scoringWhen` and the period format.** B needs the game's regulation periods (women's
halves through 2014-15). `scoringWhen` takes only (sport, period, half, clock) and its one caller,
`ScoringSection.tsx:64,75`, has only sport and rows. Decided: an optional `regulationPeriods`
5th parameter with a per-sport default, and a pure `regulationPeriods(sport, season)` table
(ncaawb 2 before 2015, otherwise 4; ncaamb 2), passed by ScoringSection from the game's season.
No games column: the change was one season for every team, and live features only see the
current format. B's parser asserts that the per-game `format.regulation.periods` agrees with the
table for every backfilled season. B writes it; A adds an ncaaf row; I resolve the conflict.

- B, more facts: the ESPN box can be short of the final (401025813: UMBC lines sum to 72 of 74),
  so the score always comes from the game; 2018 headlines also shout; wallclocks are trusted or
  dropped per game (more than 90 min from tip drops them all), then per play outside tip -30 min
  to +4 h; free-throw trips are counted ("1 of 2"). Conference tournament from the conference name
  first, then the month; no late-February conference games found in 2024 or 2025.

## Session A, college-football at 27f92d8 (rebased on 232e3aa)

- Football rounds (`NCAAF_ROUNDS`): bowl, conference_championship, cfp_first_round, cfp_quarterfinal,
  cfp_semifinal, national_championship (CFP/BCS and FCS, the note tells them apart), fcs_*.
  A playoff game at a bowl is its CFP round, noted "CFP Quarterfinal, Rose Bowl". Agrees with S3.
- elo.ts: `ELO_PARAMS.ncaaf` and two optional `RunEloOptions` (`groupOf`, `startRating`). I read
  the diff: without them the season boundary and starting ratings are unchanged for the pros.
  B told to reuse the hooks.
- A's Elo claim, **reproduced by I** at 27f92d8 (`npx tsx ingest/src/ncaaf/elo_sweep.ts --top 3`, 74 s, no DB): 0.5197 best (K 35,
  home 55, regress 1/3, MOV, FCS -400, conference mean) over 14,555 games from 2016; 0.5321 for
  the brief's start; 0.6730 for the constant. Same numbers to the fourth
  place. Most of the gain is the FCS offset (FBS-only 0.5511 to 0.5482). Tuned and scored on the
  same seasons over 1,152 combinations, but the top three are within 0.0005, so the pick isn't fragile.
- A: the score comes from the summary header or the game row, never from the box. A scoring list
  becomes a timeline only if it reaches the final and the regulation linescore. The 2024
  eight-overtime Georgia Tech at Georgia list fails (a touchdown that never happened), so that
  game has no timeline.

**S4, amended.** B found ESPN's `format.regulation.periods` wrong for some games, copied by
sportsdataverse: 401025813 (UMBC at Virginia, 2018) says 4 quarters, while its plays say halves
and its line score has 2; mbb 2018 has 31 of 6,003 games at 4. So only game facts stop the
backfill: plays' period names or the line score's period count contradicting
`REGULATION_PERIODS` stops it, a format-only disagreement is counted per season and reported,
and a game with neither uses the table. B: `core/src/periods.ts` (`REGULATION_PERIODS`,
`regulationPeriods`, `clockedWhen`); `scoringWhen` is a table now, and nfl/nba/mls outputs are
unchanged under test (B's scratch, 40/40).
- CI on college-football 27f92d8: green, all three jobs (typecheck/lint/unit, Deno, migrations
  and pgTAP), read by I with `gh run list --branch college-football`. A's registry fix (0929511)
  and main's pgTAP 050 fix are both in.
- S4 evidence (B, 42/42): verdicts agree / format_disagrees / played_contradicts. A line score
  can only prove a game was not in quarters (2 or 3 periods against 4); 4 against 2 is a legal
  double overtime in halves. sdv history files have no line scores before the 2025 files (empty
  in mbb 2006, 2010 and wbb 2010, 2015), so 2005-2009 backfill goes to the table, with no scoreboard
  pass (I agreed). Every logged game is checked at detail time with the same verdicts;
  played_contradicts fails that game's detail in detail_queue. Format-only so far: mbb 2018 31 of
  6,003; 0 in the other seasons sampled.
- **Q2, the league chips.** With nine sports, the log sheet, search and goal-builder chips
  become one scrolling row: MLB, NFL, NBA, MLS, then CFB, MBB, WBB, MSOC, WSOC. Fine, or would you
  rather have a single "College" chip that opens the five?
- **Q4, two titles.** "Every Big East arena, women's" and "See a March upset". Fine?
- **Follow-up.** Per-sport college leaderboard stats (touchdowns, overtimes, 30-point games) in `recompute_user_leaderboard_stats` and the shared stat catalog, after the merge.
- **Follow-up.** The Wrapped title names the four pros to keep their initials (a branch on the sport); a `sports` column for the title form would remove it.
- **Follow-up.** Six SQL functions branch on the sport (S5); a later change should make them read rows.
- **Q3, "good game" thresholds.** Basketball (B): 25+ points, a triple-double, 15+ rebounds or 10+
  assists (the NBA's is 30, 20, 15). Football's values from A to follow. Eyeball before merge.

## Merge checklist (I)

- [ ] pgTAP 101's `registry_complete` holds ncaaf (A: done), ncaamb, ncaawb (and C's soccer when C merges); resolve the one-line insert conflict keeping all.
- [ ] Every composed function body holds every sport's marker (`pg_proc.prosrc`), after a fresh shadow apply.
- [ ] Markers are alone on their lines in every *_functions.sql (finding 9).
- [ ] Highlights: A's `ncaaf` branch folded into B's `ESPN_GAME_PATH` table (S7).
- [ ] scoringWhen: A's ncaaf row in B's period table (S4).
- [ ] Elo: both sessions' `ELO_PARAMS` rows; B reuses `groupOf` and `startRating`.
- [ ] B's file replaces only the functions it has arms in; `goal_games` comes from college (S8).
- [ ] Wrapped title arm reads `season_label` (S9): take B's arm whole, drop A's (same label expression as 08f2778:574). Expected: "2025-26 men's college basketball", "2025 college football", "2025 NBA", "2026 MLS".
- [ ] B's outside teams have a non-null city (finding 10).
- [x] college contains main's 409b62a and 756253b (F, 1ee0610; I: both ancestors; `has_function_privilege('anon', goal_games)` false on local); pgTAP 091 passes on the merged tree (goal_games not executable by anon after college's body replace).
- [x] college contains main's 20261129230200 (F, c42d498, merging main's 10c4a47); ncaamb and ncaawb have `season_spans_years` true; basketball games are labelled '2025-26'.
- [ ] Full gate on the merged tree, CI green on `college`, one simulator action per sport.
- B's scratch core on aad7da4: **reproduced by I**, `npx vitest run` in B's scratch `ws/packages/core`:
  34 files, 617 tests passed. Bucket-list tests read the definitions from B's migration file
  itself, so they test what SQL stores (one Final Four list per sport; a neutral-site conference
  tournament doesn't count toward a conference's arenas; conference by the season of the game).

## Local checks while Docker was up (I, read-only, F's step 1)

- `schema_migrations`: 20261130000100, 0200, 0300, 0400, 0500, 0700 applied.
- RLS on for `schools`, `school_aliases`, `conferences`, `team_seasons`; one SELECT policy each, for authenticated.
- `search_schools(text,int)`, `follow_school(uuid,text[])`, `school_directory()`: not executable by anon; executable by authenticated; invoker.
- The six games columns exist with the right types; `sports.short_label` MLB, NFL, NBA, MLS, CFB, MBB, WBB, MSOC, WSOC.
- F's 101 by discovery finds 15 functions: estimated_pledge_lock, games_needing_live_poll, generate_wrapped, make_pledge, reaction_margin_bucket, reaction_period_phrase, rebuild_curated_bucket_lists, recompute_user_leaderboard_stats, report_live_moment, school_directory, seed_official_communities, user_game_results, validate_pledges_for_game, venue_noun, welcome_wall_score_games; 32 pro gaps allowlisted. A and B told to account for each.
- B's SdvCbbGame fields: landed by F in 54812ad (optional; linescoreCount takes either list shape).

## The seven other discovered functions, football (A, read on college's bodies)

| Function | Football | Why |
|---|---|---|
| games_needing_live_poll | no arm | a server poll list; college live state is the phone's, and server egress can't reach ESPN |
| make_pledge | no arm | two outcomes, so the 0.5 default; the lock time comes from estimated_pledge_lock's ncaaf arm |
| validate_pledges_for_game | no arm | only voids drawn MLS picks; football has no ties (constraint, pgTAP 110) |
| report_live_moment | no arm | refuses only MLB (server-reported); football is phone-reported |
| user_game_results | no arm | shootouts only |
| seed_official_communities | F's | already names ncaaf (D7) |
| recompute_user_leaderboard_stats | follow-up | per-sport stats need the shared stat catalog; generic stats are correct for now (I decided; for Dean) |

## The seven other discovered functions, basketball (B)

No arms, same reasons as A's, and more precisely for leaderboards: per-sport stats show only in a
community of that sport (`leaderboard.ts statsForCommunity`), and college has no team communities
(D7), so a basketball stat could never show. B's file stays at six functions.
- B: men's sdv files carry no rank columns before 2025 (mbb 2006, 2010, 2018), the women's do. So
  tournament seeds for men's history come from the summary header at detail time (both or neither,
  national tournament only). A second format disagreement: the sdv row for 401025813 says 2 periods,
  and ESPN's summary says 4.
- A: CI rerun on 0d52191 green (Files=61, Tests=925, PASS); 090's failure was finding 12.
- B on 54812ad: `ingest/src/ncaab/history.ts` maps F's real `SdvCbbGame` rows, with a compile-time
  proof that it is core's schedule row. **Reproduced by I** in B's scratch: `vitest run src/ncaab`
  1 file, 3 tests passed; ingest `tsc --noEmit` clean. Every row of F's two fixture files becomes
  a game with all six batch keys set, and none is played_contradicts.
- A rebased on 54812ad, head 85da846, CI green (read by I: Files=61, Tests=928, PASS). A took F's
  rewritten 101 whole and added ncaaf to `registry_complete`, with eight allowlist rows, each with a
  reason (the seven discovered functions plus `publish_wrapped_if_season_over`, which names only the
  pros for their initials; CI caught it in cac9c80). B told to expect the same row.
- B's registry rows drafted: 19, each with its own reason; real `honor_kinds` and `famous_rounds` rows in `20261201020000`. Rows the catalog doesn't flag get dropped in B's Docker turn.
- CI on college c42d498 (main merged a second time, F's migrations 0100 to 0900): green, all three jobs, Files=64, Tests=926, PASS (read by I). On a fresh database this covers 091 (no anon definer reads), 093 (season labels), 100 to 105.

## Finding 17: home venues with no coordinates (from jinx-71, routed to F)
- Venues landed on college in 58589e1 (seed/college_venues.json, 1,556 rows). I checked: 485 rows have no lat/lng and 139 have no tz. Both match jinx-71's counts.
- Some no-coordinate rows are D-I homes with 300+ games each (Purcell, Tucker Center, Hagan, Alumni Hall, Minges, Titan Gym, Global Credit Union Arena, Stabler). Those homes get no check-in, geofence or distance.
- Routed to F (jinx-dd) as a follow-up that doesn't block A or B: Wikipedia coordinates from the cache, then Nominatim, with the 50 km school check on both, then list what's left. F will report before and after counts.
- The claim that these homes hold 23% of games since 2016 (33,633 of 148,742) is unverified; I'll check it in the Docker turn.
- B is waiting on Dean's approval to cut college-basketball; B's backup is at ~/Desktop/Jinx-cbb-scratch-backup.

## Finding 18: college 58589e1 is red in Deno (from jinx-71, verified by I)
- Run 46345453074: typecheck/lint/unit and migrations/pgTAP pass; Edge Function tests (Deno) fail with TS2741.
- Cause: F added `DbBuilder.like()` in packages/core/src/ingest/db.ts, and supabase/functions/_shared/memory_db.ts doesn't implement it.
- Routed to F, to fix before the venues pass. A and B are told not to rebase or cut from 58589e1; the last green commit on college is 760840c.

## A: c52ca7e (seeds and docs only), verified by I
- origin/college-football is at c52ca7e, still based on 54812ad; CI run 46334910895 is green.
- seed/ncaaf_awards.json has 306 rows. 20 ncaaf rows were added to seed/franchise_players.json, and docs/verification.md gained 117 lines. Nothing is loaded into a database yet.
- For Dean to skim: four rows rest on weaker evidence (Cody O'Connell x2, Graham Nicholson, J. R. Reed), listed in verification.md.
- Waiting on A's Docker turn: migration up, db:types, db:test, backfill with per-season counts, detail, Relive verify, db diff, simulator walk.

## Finding 18 closed: college green at b1d7d9e
- Run 46348551716: all three jobs green. memoryDb.like() implements LIKE, with a Deno test. The migrations 20261129230200, 20261130001000 and 001100 are on college.
- A is told it can merge from b1d7d9e. B is told to cut from b1d7d9e once Dean approves.
- Tooling note from F: `npx tsx` can run nothing and print nothing in some shells; `node --import tsx` works. Treat any script that prints nothing as suspect.

## Finding 15 closed: picker conferences (I, live database, as authenticated)
- search_schools('butler'): Butler, Indianapolis IN, big-east, all five sports.
- search_schools('uconn'): UConn, Storrs CT, big-east.
- As anon: permission denied, which is correct.

## Finding 17, measured from the seed (origin/college)
- 485 venues have no coordinates; 416 of them are someone's home. Those homes hold 32,002 of 148,742 games (21.5%). jinx-71's 33,633 is a slightly different count; either way the gap is real.
- The local database is 234 MB with 0 ncaa games, so no backfills have run yet.

## Docker: F to A
- F's step 1 on local is done. Verified by I: migrations are applied through 20261130001100. F reports 1,437 college venues after pruning 7 stale ones, 1,282 team homes, db:test 898 passing (the later 102, 103 and 105 additions pass alone), an empty db diff, and the picker and RLS walks.
- Still open for F: retake picker screenshots 02 and 03 after the OWN_HEADER fix. Metro fails in F's shell ("startAsync is not a function"); CI covers the route.
- Finding 17 counts, F's way: before the pass, 118 home venues have no coordinates, 205 teams' homes have none, and 25,736 games are at them. F's pass is running without the database; I'll load it in the final run with `node scripts/college-local.mjs`, which is idempotent.
- A is given Docker, at 234 MB.

## B approved, C started (relayed by jinx-71)
- jinx-71 reports Dean approved B's cut. B builds college-basketball from b1d7d9e; it isn't on origin yet.
- C (soccer) runs as a background agent of jinx-71: branch college-soccer, worktree ~/Desktop/Jinx-csoc (not created yet), migrations 20261201030000+, pgTAP 130+, marker `-- ncaams/ncaaws (session C)`. Its Docker slot comes after B and before I's final run.
- Relayed from Dean: "when everything is done, merge all to main and delete every branch and worktree not on main." I hold this until Dean says it directly after my merge report. Nothing goes to main, and nothing is deleted, before that. jinx-71 is told.

## B: college-basketball pushed, 81633fb
- Verified by I: it sits on b1d7d9e, which has 20261129230200; 43 files changed. 20261201020100 has 13 arms, each between `-- ncaamb/ncaawb (session B)` lines; markers are alone on their lines, plus one header comment.
- B's local results: core 620, ingest 71, typecheck and lint clean. Mobile 1063/1066; three tests time out under load, and all pass alone.
- The SQL is first applied by CI, run 46357416829; I'm watching it.
- Merge seam to watch: B changed the `college()` helper in sportRegistry.test.ts (DONE per session, null to drop a session's rows), and pgTAP 101's registry_complete gains ncaamb and ncaawb. A also edits both files, so I resolve them at merge to keep every sport.
- CI run 46357416829 on 81633fb is green in all three jobs: pgTAP Files=64, Tests=928, PASS. B's migrations 20261201020000 and 020100 apply cleanly to a fresh database.

## B: 41d9029 (pgTAP 120, CI green on run 46357848869) and 2aa0f8c (app rows, CI running)
Seams to handle at merge (I):
- Shared lock logic: core pledge.ts trueLock/estimatedLock and app checkin/lock.ts estimateLock now lock at halftime of the lock period, for rows with lockAt only. ncaamb is {1, 480}. MLS's "period 1 halftime does not lock" test is unchanged. At merge, check that A's ncaaf lock row doesn't trip it.
- Live feed: CLIENT_LIVE_FEEDS gets ncaabLiveFeed for ncaamb and ncaawb, reading ESPN's groups=50 board. Allowed by D6, which Dean approved on 2026-11-29 (README line 89). At merge, update CLAUDE.md's "may read free public live feeds" rule to name ESPN's college scoreboards.
- Hard-coded key lists: feeds.test.ts and eggs live.test.ts. At merge, add ncaaf if A adds a live feed or eggs.
- ScoringSection takes season (regulationPeriods); the game page passes g.season.
- Eggs: ncaamb lateFrom 2; halftime [1] for men and [2] for women.

## Environment finding: iCloud has offloaded worktree files
- ~/Desktop/Jinx-college/docs/prompts/college/02_basketball.md is `compressed,dataless`. Reading it from disk timed out after 120 s; `git show` worked.
- This probably explains the minutes-long `git status` in A's worktree and the busy fileproviderd. It's a risk for the gate, because the tests read source files from disk. Raised with Dean.
- Measured with `find -flags +dataless`, skipping node_modules and .git. Offloaded files: Jinx-college 5,456 (4,832 in ingest/.cache, 244 in apps/mobile, 116 in ingest/fixtures, 40 in packages/core, 35 in supabase/migrations, 17 in supabase/functions); Jinx 1,065; Jinx-cfb 34; Jinx-cbb 0.
- The data volume is 98% full, with 21 GB free, which is what makes macOS offload files.
- Each read of an offloaded file is a download from iCloud. It can time out, so the gate can fail or hang in ways that have nothing to do with the code. Only Dean can fix it: turn off "Optimize Mac Storage", keep Desktop files on this Mac, or free disk space.
- Correction to F's alarm: "SYNC DISABLED (app not installed)" is other apps' containers, uninstalled 2026-11-05. iCloud Drive itself (`brctl status com.apple.CloudDocs`) is foreground, has-synced-down and caught up as of 2026-11-30 00:23. Evicted files can be fetched: slow, possibly stalling, not lost. ~/Desktop/Jinx/.git has 5,096 dataless files. The advice stands: push early, no gc, prune or deletes.

## F: venue second pass (local, NOT pushed yet)
- F reports: no coordinates 485 to 315; home venues with none 118 to 44; teams whose home has none 205 to 77; games at those homes 25,736 to 9,035; team homes 1,282 to 1,397; 79 of 239 Wikipedia hits refused as not the building. I'll check this in the final run after the load.

## Finding 19: missing women's soccer rows (from C, routed to F)
- Tennessee ncaaws (ESPN 20492, SEC): the school exists, but there is no ncaaws team row. 18 D-I matches in 2026, and it is in the College Cup.
- Colorado College ncaaws (ESPN 20507, Mountain West, D-I in soccer only): no school row and no team row. 20 D-I matches in 2026.
- C keeps these on inactive outside-team rows until F adds them. Saint Francis (PA) and MVSU women correctly stay out.
- C's shared seams: rows.ts writes decision_method and the shootout scores for isThreeWaySport sports, not only 'mls'. Separately, MLS halftime arrives as period 1 'halftime', which isn't pastFirst, so a scoreless MLS match locks only through the fallback timer. That's existing behavior. At merge, review it together with B's lockAt halftime change.

## F: venue pass 2 on college, 9deab2f (verified by I from the seed)
- 315 venues have no coordinates, with 13,714 of 148,742 games (9.2%). 244 of them are home venues, with 12,071 games.
- The top misses are famous buildings with renamed or sponsored names: Purcell 363, LJVM 357, Tower Hill 331, Stabler 328, Bryce Jordan 322, b1Bank Fant 319, M.A.C. Center 315, Belk 313.
- Follow-up routed to F (from jinx-71): seed/college_venue_overrides.json, shaped like mlb_venue_overrides.json. About the top 60 by games, checked by hand, each with a source. Target is under about 2% of games. Not a blocker.

## Eviction workaround (from A)
- git's "mmap failed: Operation timed out" goes away after a plain `cat` of the file. A restored its 21 tracked files; Jinx-cfb has 0 dataless source files.
- I'm reading back the 5,079 evicted loose objects in ~/Desktop/Jinx/.git (4.9 MB, no pack files). The read is non-destructive.

## college at 97242bf: green, verified by I, base for A, B and C
- Run 46359476422: green in all three jobs.
- F made these commits with git plumbing on a temporary index, so I checked the tree. Since b1d7d9e there are no deletions or renames, the file count is 1,640 both before and after, and only 5 files changed: college_venues.json, college_venues.py, STATE.md, CLAUDE.md and verification.md.
- Two definitions of the venue counts, both true. F counts the venue chosen as a team's home: 44 venues, 9,035 games. I count any venue in any team's home_of: 244 venues, 12,071 games.
- Queued for F, none blocking: (1) college_venue_overrides.json; (2) TN 20492 and Colorado College 20507; (3) a STATE.md fix for the "SYNC DISABLED" mistake.
- A, B and C are told to use 97242bf. A runs college-local.mjs first in its Docker turn.

## B: merged college 97242bf as 7de72da
- Verified by I: 7de72da contains 97242bf, with no deletions compared with college. CI on 7de72da is running.
- B reports app 1069, core 623 and ingest 71 tests passing, typecheck clean.
- Still open for B: ncaamb and ncaawb in sportRegistry COMPLETE, which waits on ELO_PARAMS from the backtest. The backfill resolves arenas through espn_venue_ids, with venueLookup set to the sport. The title game is tagged national_championship.

## C: college-soccer on 97242bf (ee54993, CI running); Docker slot after B
- Plan approved: migration up (`--include-all` if needed, no hand inserts into schema_migrations, never reset), college-local.mjs (idempotent), ncaasoc-local.mjs 2016 to 2026 (about 21k matches, at most 2.5k outside teams, about 8 MB), Elo for ncaams and ncaaws, db:test, db:types, db diff.
- C reports per-season counts with the SQL, the outside-team count, and the size before and after. 400 MB is the ceiling for the whole college load.
- No native build for C, because of memory pressure. C reuses an installed dev client on Metro 8093 if the fingerprint matches; otherwise the soccer action goes into my merged-tree simulator walk (a 2025 College Cup match and a record with a draw).

## A: rebased onto 97242bf locally (not pushed yet)
- 24 commits, the same 95 files, +9942/-71. Two docs-only conflicts in verification.md and CLAUDE.md, resolved by keeping both sides. 'ncaaf' is added to sportRegistry COMPLETE.
- Eviction side effects: phantom "local changes would be overwritten" errors, cleared by `cat` plus `git update-index --refresh`. Jinx-cfb/node_modules had 28,251 dataless files (tslib __importDefault error), and A is reading them back.
- A pushes with --force-with-lease against c52ca7e; I check `git range-diff`. Disk watch: stop below about 10 GB free.

## Merge rule M1: take function bases from the live database, not from migration text (from jinx-71)
- Social v2 patched 7 functions in place (pg_get_functiondef plus replace()): make_pledge, game_context, games_needing_live_poll, handshake_candidates, feed, export_my_data and rivalries. For each, the newest create-or-replace in the migration files is stale. C copied make_pledge from 20260923000800 and so undid "Pick a side needs an open session". pgTAP 061 caught it on ee54993, and C fixed it in af8fc76.
- Rule: when composing S5, the base for each function is pg_get_functiondef from a database with every migration applied. Never the migration text.
- I checked A (c52ca7e) and B (7de72da) against the live database at 20261130001100: each function they redefine, with their own arm lines removed, compared token by token against pg_proc.prosrc.
  - estimated_pledge_lock, reaction_margin_bucket, reaction_period_phrase, rebuild_curated_bucket_lists and generate_wrapped (A only) are the same as live outside the arms.
  - welcome_wall_score_games: the only edits are the arm hooks (`= 'comeback_14'` becomes `in ('comeback_14', <arm>)`, and a trailing comma for B's list items).
  - publish_wrapped_if_season_over: both replace the title expression with an arm (S9, B's arm kept). Nothing else changed.
  - None of the 7 functions patched in place appears in A's or B's files. A and B have not reverted any live fix.
- For Dean: with B's Wrapped title, the NBA reads "Your 2024-25 NBA Wrapped is ready" (the season_label from 20261129230200), where it read "2024". That's a pro-sport copy change, consistent with 10c4a47, and it goes in the report.

## C: college-soccer 17422ff, CI green (run 46362236634)
- M1 check by I: C's file 20261201030000 redefines estimated_pledge_lock and welcome_wall_score_games, which are the same as live outside the arms, and validate_pledges_for_game and user_game_results, whose only edits are arm hooks (`= 'mls'` becomes `in ('mls', <arm>)`). make_pledge is edited in place through pg_get_functiondef plus replace(), with a guard that raises if the anchor text is missing. The 15 marker lines are alone on their lines.
- Composing at merge: welcome_wall_score_games and estimated_pledge_lock are armed by A, B and C, so all three go into one body.
- Merge seams:
  - sportRegistry.test.ts college(): `a` is nullable (from A) and `c` is nullable (from C), a two-line conflict, and B changed the same helper.
  - matcher.ts and _shared/ticket.ts TICKET_SPORTS keep A's shape with C's rows between markers; the prompt line needs both texts.
- Famous final: the picker names the winner by score (20261130000900, lines 72 to 73), so a final decided on penalties would read backwards. Not live today: famous_rounds holds only mlb, nba and nfl, and no tied final is in the database. C allowlisted famous_rounds for soccer instead of adding rows. If soccer or MLS is ever added, read decision_method first.
- Simulator walk: use a 2026 women's College Cup match, because ESPN names no venue for about 99% of 2025 matches. One candidate is 401932645, Tennessee v Liberty, 2026-11-20; it needs F's Tennessee ncaaws row, or else it uses the outside team.
- Done: ~/Desktop/Jinx/.git has 0 dataless files after the read-back. Free disk rose to 40 GB (96%), so something else freed space in the meantime.

## Docker order changed: B, then A, then C, then I
- A's cat restore of node_modules stalled at 15.4k of 28k files after 85 minutes. A is running `npm ci` in Jinx-cfb. Typecheck passes on the rebased tree; test and lint died on broken module loads and will be rerun. Nothing of A's is in the database.
- B is green on 7de72da, so B takes Docker now.
- On local, the functions file applied last wins for shared functions. After A applies 20261201010100 (with --include-all, because it sorts before B's), B's pgTAP 120 fails on shared functions until the merge composes them, and C's later apply does the same to A's. Each session takes its db:test before the next one applies.

## B's Docker turn, steps 1 to 4
- college-local.mjs: 38 conferences, 374 schools, 1,437 new venues, 1,586 teams, 21,812 team seasons.
- migration up applied 20261201020000 and 020100. db:types shows no diff. The database is 234 MB.
- db:test: Files=65, Tests=946, 1 failure; B's own 120 passes. The failure is 046 test 5, "no venue without coordinates is left without a game": 315 found, 0 wanted.
  - These are F's 315 unplaced venues, which have no games until the backfills run. CI doesn't see them, because they're loaded by a script, not the seed.
  - I recount after B, A and C have all backfilled. Whatever is left goes to F. Nobody edits 046.
- B keeps Docker while it writes and runs its backfill script, since A isn't ready.

## 2026-12-01: Dean's instructions, as relayed by jinx-71
- jinx-71 says Dean told it directly to "finish all worktrees, then commit and merge all to main", and that jinx-71 will merge to main after my report. I still report to Dean before anything goes to main, as he told me to. Hosted is not included.
- Dean pinned the folders with "Keep Downloaded". Dataless files are now 0 in .git, Jinx-cfb, Jinx-cbb and Jinx-csoc, and 26,898 in Jinx-college/node_modules. I run npm ci there before my turn. Moving worktrees to ~/ is allowed only between turns.
- Correction sent: B holds Docker, not A. A is told to run nothing against the local database until "go, A".

## A: college-football force-pushed with lease to 97d2042, on 97242bf
- I checked with `git range-diff 54812ad..c52ca7e 97242bf..97d2042`: 21 commits identical, 3 changed (04ea72e, 2ee103d and c9cfaa8, all docs conflict resolutions), 1 new (97d2042: 'ncaaf' in COMPLETE and the attribution paragraph in legal/text.ts). 96 files, no deletions.
- A's local gate after npm ci: mobile 1067, core 608, ingest 86 pass; typecheck and lint clean.
- Merge seam: legal/sync.test.ts (from main's f4c1fed) requires the in-app legal text to be one contiguous part of docs/attribution.md. A, B and C each add an attribution paragraph, so at merge the three paragraphs have to sit together in the same order in both files. B and C are warned.

## The local size budget (400 MB ceiling)
- B's 2025-26 trial: 6,318 men's and 6,054 women's games, every venue resolved, 0 format contradictions, 0 ties. The database is 236 MB.
- About 563 B per game row, so 2005-2026 for both basketball sports (about 250k games) would be about 140 MB, which doesn't fit with football and soccer.
- Decision (I): B loads newest first with --max-mb 355. That leaves about 45 MB for A (about 34k games, about 19 MB plus indexes) and C (about 21k, about 8 MB).
- If basketball can't reach 2005, D5's local depth is cut short for budget. That goes in Dean's report. Hosted is 2016 onward either way.
- CI run 46589472683 on 97d2042 is green in all three jobs, pgTAP Files=65, Tests=956, PASS.

## B: basketball backfill done (70c4cf4, 167e1c0); recounted by I
- B reports: 2005 to 2026 for both sports, newest first, under the 355 MB cap. D5's depth is met, with no trade for budget.
- My recount, read-only on local:
  - ncaamb has 124,699 games (120,178 final), ncaawb has 118,251 (113,954 final), seasons 2005 to 2026.
  - The sampled seasons 2005, 2015, 2019, 2020, 2025 and 2026 match B's games, finals, no-venue and title counts exactly.
  - 0 duplicate provider ids, 0 final ties, 0 finals with a null score, 0 games with the same team on both sides, and no season with more than one title game.
  - Outside teams: ncaamb 1,017 and ncaawb 798. All are inactive, and none has a null city (finding 10 closed).
  - season_label for ncaamb 2025 is "2025-26".
  - Title games: men's 2024-25 Florida 65 to 63 over Houston; women's 2024-25 UConn 82 to 59 over South Carolina; men's 2025-26 Michigan 69 to 63 over UConn; women's 2025-26 UCLA 79 to 51 over South Carolina.
  - The database is 340 MB and the games table is 165 MB, leaving about 60 MB under the 400 ceiling for A and C.
- Gaps for Dean's report, none blocking:
  1. Seeds and AP ranks only from 2022-23 for men and 2023-24 for women, because older sdv files lack the columns. "See a March upset" therefore counts only from 2022. ESPN day boards could backfill this later at about 150 requests a season.
  2. Venues: women's are mostly missing before 2013, and men's miss 500 to 750 games a season before 2013. ESPN venue ids missing from F's seed are logged by name (Peter Aquilone Court, Bob Devaney, Robins Stadium, Bison Sports Arena and others) and routed to F.
  3. Neutral site is empty for women's 2005-07 and men's 2005-06.
  4. Refusals: 401700685, suspended in the 2nd quarter, is exempt from the format check. 14 women's 0-0 "finals" on 2017-01-07 are not stored, because ESPN also shows 0-0. format_disagrees is 31 (men's 2017-18).

## B: steps 6 to 8, Docker handed back
- Elo (775f3b9), 480-point grid. ncaamb: K 20, home 80, regression 1/3, 0.5383 against the brief's 0.5577. ncaawb: K 30, home 60, regression 1/3, 0.4829 against 0.5086. Both regress to the conference mean, with outside teams starting 400 below. The CI red on 167e1c0 (a stale ELO_PARAMS allowlist row) is fixed in 775f3b9.
- I verified: game_win_prob has 124,699 ncaamb and 118,251 ncaawb rows, exactly one per game, 0 duplicates. The database is 366 MB.
- B reports db diff shows "No schema changes found", and 046's unplaced venues fell from 315 to 165.
- Not done: basketball detail and the Relive verifier. No ingest script exists yet; B is writing them and needs a 10-minute slot after A.
- 87 ESPN basketball venue ids aren't in the seed (2,879 rows). The list is in B's scratch, unseeded_venues.json, routed to F. Many are former homes (Towson Center, Roberts Stadium, McArthur Court).

## Finding 20 (on main already, high): selectAll pages without an order
- packages/core/src/ingest/db.ts selectAll uses .range() with no .order(), so offset paging repeats or skips rows.
- B's evidence: one game read twice, and an unordered team_seasons join found 33,696 of 55,661 pairs.
- On main it's used by elo/run.ts and elo/sweep.ts (the MLB, NFL, NBA and MLS Elo on hosted), famous/curated.ts, mlb/debuts.ts, mlb/moves.ts and others.
- Routed to F: one fix in core (a unique order column before .range()) with a test, landing on college. A, B and C merge it before rerunning Elo. A's sweep (0.5197) may have run on partial team_seasons, and A reruns it.
- For Dean: whether to rerun the pro sports' Elo and famous rows on hosted after the merge.

## Budget after B: 366 MB
- B's win probabilities added about 26 MB, so about 34 MB is left for A (about 23 MB with win probabilities) and C (about 10 MB). A is capped at --max-mb 385.
- Fallback if C doesn't fit: B's offer to drop pre-2016 win probabilities, which are local only and save about 15 MB.

## B: detail (b7949b9) and Relive (65f4849) pushed, CI running
- detail.ts rebuilds from the day board, which also backfills ranks and seeds for the games it touches, and refuses contradicting formats. Relive uses ESPN's per-play line, or else the NBA state model with the clock rescaled. The NBA builder gains an optional StoryShape, and B says NBA output is unchanged; I check NBA Relive at the merge.
- Gap I raised: the brief asks for verification through verify/relive.ts, so B adds ncaamb and ncaawb arms. A hand check doesn't count.
- B's slot after A: detail and Relive on 5 men's and 5 women's events. B doesn't stop Docker; I stop it at the very end.
- Still open for B, offline: awards and honors, franchise players, reaction copy, Cathedrals, wall and Wrapped lists, the daily --recent wiring, progress.md.

## A's Docker turn, steps 1 to 4, backfill under way
- Verified by I: local schema_migrations now runs through 20261201010000, 010100, 020000 and 020100. The database is 372 MB.
- Migration history: the CLI refused with "Remote migration versions not found", because B's two versions are in local history but not in A's tree. A did NOT repair history. It copied B's two files from origin/college-basketball into its migrations directory untracked, applied, then removed them. C will need A's and B's four files the same way.
- db:types shows no diff. db:test: Files=65, Tests=956, with only 046 test 5 failing (165 venues). A's 110 and 101 pass. B's 120 isn't in A's tree.
- The backfill runs newest first with a 385 MB stop, about 0.6 MB a season. 2026 down to 2019 are loaded, and all of 2002 to 2026 should fit at about 381 MB.
- Elo: A's 0.5197 sweep (ingest/src/ncaaf/elo_sweep.ts) reads the bulk files with no selectAll, so it isn't affected by finding 20. The write path is: A ordered loadTeamSeasons (team_id, season) and the games read (id), not committed yet. No Elo write until the backfill is done.

## college moved to 17a0aff (421f4ca, then 17a0aff), checked by I
- Since 97242bf: 345 files added, 71 modified, 4 deleted, all under ingest/fixtures/college/soccer except STATE.md. The 210k deleted lines are F slimming the Nov 29 snapshots (logos, links, media and odds stripped) plus 4 duplicate pre-game summaries. Nothing outside fixtures was lost. The 8.1 MB of fixtures is public-safe ESPN JSON.
- F's selectAll fix (finding 20) is not on college yet.
- The Relive verification gap is closed in code: verify/relive.ts has an ncaab arm (8fb0bca, 7f4fc9e, `--only ncaab`). It checks each story built from the summary against ESPN's scoreboard event, a different endpoint, which is the MLB arm's bar: final, period ends, period count, format labels, every late score shown, every step on a real point, overtime labelled. 5 men's games (400873651, 401025813, 401708437, 401745972, 401263397) and 5 women's (400873690, 401746004, 401757006, 400511380, 401528027). It runs in B's slot after A. CI: 65f4849 green; 7f4fc9e queued (8fb0bca was cancelled when the next push superseded it).

## The local ceiling is raised to 430 MB (decided by I)
- jinx-71 reports local at 390 MB, with ncaaf 37,136, ncaamb 124,699 and ncaawb 118,251 games. A's writes added about 9 MB for about 1,500 games. C needs about 10 MB (8,197 men's plus 12,866 women's matches).
- The 400 MB figure comes from 02_basketball.md line 117: "If local passes 400 MB, stop and tell I." It's a checkpoint, not a limit from Dean. The local disk has 40 GB free.
- Decision: the local ceiling is 430 MB, and C loads its full range with --max-mb 425.
- Hosted is what matters (the free tier is 500 MB, hosted is about 115 MB today, and the README estimates about 80 MB for college from 2016 on). I measure the real footprint per sport from local in my final run, and it goes in the report before any hosted push.

## A: steps 5 to 8 done, recounted by I
- Size: 366 MB at the start, 381 after the backfill (2002 to 2026), 392 after rosters (26,773 rows), 394 after Elo. 395 MB now, by my measure. Under the raised 430 MB ceiling, nothing gets deleted.
- My recount: 37,136 ncaaf games (37,103 final). The sampled seasons 2002, 2014, 2020, 2024 and 2026 are exact. 0 duplicates, 0 final ties, 0 null-score finals. game_win_prob has 37,136 rows, one per game. Outside teams: 276 of 558, all inactive, none with a null city. Venues are missing for 2,125 games before 2016 and 4 from 2016 on.
- FBS title games: 2022 Georgia 65 to 7 over TCU; 2023 Michigan 34 to 13 over Washington; 2024 Ohio State 34 to 23 over Notre Dame; 2025 Indiana 27 to 21 over Miami. All correct.
- Pre-2016 venues missing from the seed (Floyd Casey, Robertson, Coughlin-Alumni, Blackshear, University Field and others) are logged per season. The same follow-up goes to F as B's former homes.
- 046 test 5 now finds 138 venues without coordinates and without games, down from 165.
- Detail on 6 games, each with appearances, scores, moments and an ESPN win-probability line. verify/relive.ts: "all 20 games check out", with the 5 ncaaf games ok.
- Rosters: 269 of 282 teams. Honors: 306. Franchise: 370. Famous: curated wrote 26, the five football games matched. I count 52 famous rows on ncaaf games and have asked whether the rest are championship rows.
- Elo: the sweep, rerun without the database, is unchanged at 0.5197 (K 35, home 55, regression 0.33, MOV, FCS -400, conference mean). The write with .order() logged "37136 games, 32596 scored; log loss 0.5146" (2002 to 2026, a different window from the sweep). Ohio State was 0.824 at home to Michigan in 2024.
- db diff is empty (B's files present untracked for the shadow, then removed).
- Still to do: the simulator walk, then commit the .order() lines and push. B's slot runs alongside, writing basketball rows only.
- A's simulator walk: skipped, because no A dev client exists. The only one is F's 'Jinx college'. The football action moves to I's merged-tree walk on 'Jinx college', with A supplying the game and the expected stamp, venue and record line.
- A pushed f94c662 on 97d2042: the .order() lines, progress.md and STATE.md. CI is running.
- Famous rows, verified: 5 curated (2 championship, 3 record) plus 47 schedule rows (24 championship, 23 playoff), for 52. "26 written" was curated.ts's total across all sports.
- Football games for I's walk, verified on local:
  - 401628566, Michigan 13 at Ohio State 10, Ohio Stadium, 106,005. Expect the stamp, a 1-0 record for a Michigan fan, the upset and top5_upset moments, Relive with 154 points and 7 steps, and 0.824 pre-game.
  - 401677076, the Celebration Bowl, Jackson State 28 over South Carolina State 7, Mercedes-Benz Stadium, neutral site.
  - Plus one undetailed 2024 Ohio State home game, to exercise detail_queue for espn_ncaaf, then ncaaf/detail.ts --queue.
- A's docs say "not walked by session A; session I walks football on the merged tree". That's correct, and it becomes "verified" only with my screenshots.
- Not run by anyone yet: storylines for a college game, and the live feed against a game in progress. Both go in the report.
- A: CI green on f94c662 (run 46595140774, verified by I). A says college-football is ready to merge.

## B's slot: detail and Relive verified
- detail.ts: 10 of 10 written, 0 refused. 401025813 counts a format_disagrees row, one of the known 31.
- relive.ts: 10 written, 7 on ESPN's win-probability line and 3 on the model (400873651, 400873690, 400511380, which have no winprobability in the summary).
- verify/relive.ts --only ncaab: "all 10 games check out". Every period end matched and every late score was shown. Finals I know independently are right: Villanova 77-74 (2016), UMBC 74-54 (2018), Iowa 77-73 South Carolina (2023 semifinal), UConn 82-51 Syracuse (2016 women's final).
- The verifier's log says "halfs" (log text, not UI copy); B is changing it to "halves". The database is 395 MB. B is finished with Docker.

## Docker to C

## C's Docker turn done, recounted by I (college-soccer 0dd38c6)
- Migration: only 20261201030000 applied (the --include-all workaround; history not repaired). db:types shows no change.
- Recount: ncaams 8,198 (8,064 final, 1,341 draws, 136 shootouts); ncaaws 12,870 (12,656 final, 2,006 draws, 167 shootouts). 0 duplicates. game_win_prob has 21,068 rows, one per match. Outside teams: 115 and 119, all inactive. The database is 407 MB.
- Coverage gap for Dean: before 2025, a season holds about a quarter of D-I matches (men's 447 to 553, women's 608 to 848) against 1,950 and 3,392 from 2025. Every match before 2025 has no venue, because ESPN names none. History is thin until 2025.
- Elo log loss (three outcomes): men 0.9710, women 0.9034.
- db:test: 945 tests, 2 failures outside C's files.
  - 046 test 5: 17 venues left, all football-only (espn_football_venue_ids, for example burke-tarr and younts). It was 138 before soccer. Routed to F and A.
  - 101 test 3: publish_wrapped_if_season_over is missing ncaams and ncaaws. A merge item: add the allowlist row with A's reason.
- db diff: the four functions armed by both A and B (publish_wrapped, reaction_margin_bucket, reaction_period_phrase, rebuild_curated) differ from local. That's an artifact of out-of-order application: local applied A's file after B's, but the shadow applies in version order, so B's wins. The S5 composition at merge removes it.
- Soccer walk games, verified on local:
  - 401932652, Clemson 0-0 Brown with a shootout, "College Cup, first round", Historic Riggs Field (has coordinates). Expect a W for a Clemson fan, the penalties 7-6, and a pledge void as "draw".
  - 401886267, Yale 2-2 Penn at Reese Stadium (has coordinates). Expect a D for a Yale fan.

## The merge, by I, on branch college-integration (worktree ~/Jinx-merge, outside iCloud)
- Base: college 17a0aff. Merged: college-football f94c662 (clean), college-basketball 2eb97ac (19 conflicts), college-soccer 0dd38c6 (18 conflicts). Every resolution rule is in the merge commits b594c80 and 411a8df.
- Shared core and app rows: every sport's real row kept, and each session's placeholder for another session's sport dropped. scoringWhen uses B's REGULATION_PERIODS table, with ncaaf as a row (4) and A's QUARTERS removed. ELO_OPTIONS is one map. verify/relive.ts has both college arms, `--only ncaaf|ncaab`, and a total of the games actually run. sportRegistry: A, B and C are all DONE and COMPLETE has all nine sports. pgTAP 101: registry_complete has all nine, plus soccer's publish_wrapped rows.
- S5, composition:
  - 20261201020100 carries A's 13 arms verbatim. With every arm removed, each body equals A's base token for token.
  - 20261201030000 applies last, so its two shared functions are B's composed bodies plus C's arm.
  - pg_proc on local carries the markers as expected: estimated_pledge_lock and welcome_wall_score_games have A, B and C.
- New finding 21, fixed by I at merge: 20261201010100 calls rebuild_curated_bucket_lists() with football's body only, and B's file redefined it without calling it. A database taking these migrations (hosted) would get no basketball lists until a seed ran. B's composed file now calls it once.
- Local gate on the merged tree:
  - typecheck, lint and format clean.
  - mobile 1071, core 708, ingest 112.
  - functions:check clean, functions:test 27 passed.
  - db:test: Files=67, Tests=991, 1 failure (046 test 5, 17 football-only venues; F's --prune-unused commit is pending).
  - db diff --schema public: "No schema changes found", with the merged files built fresh against local after the composed functions were applied through psql (no reset).
- Still to merge: F's selectAll fix (finding 20), --prune-unused, and the TN and Colorado College rows. Then the gate runs again, college is fast-forwarded, CI is checked, and the simulator walk is done.
- CI on college-integration 5136ecc (run 46598273336): green in all three jobs. pgTAP Files=67, Tests=991, PASS on a fresh database from every migration. (046 test 5 passes there because CI has no script-loaded college venues.)

## Finding 20, the merge seam: selectAll callers on tables without an id column
- F's fix appends selectAll's key order (default 'id') after the filter's own order, so any caller on a table without `id` breaks at runtime, and no typecheck catches it.
- I scanned the merged tree (scratchpad selectall_check.py, checked against information_schema):
  - F covers these on college: game_story_steps (mlb, nba and nfl relive.ts) and venue_aliases (core db.ts).
  - I fix these at merge, on the integration branch only: team_seasons in elo/run.ts:47 (A) and ncaab/elo.ts:31 (B), key (team_id, season); game_scoring_timeline in ncaab/relive.ts:49 (B), key (game_id, seq). Each passes `{ filter, order: [pk] }` and drops its own .order().
- F has moved to ~/Jinx-F, outside iCloud, because Desktop fetches stalled (a cat hung for 10+ minutes and npm ci was stuck).

## B: 9335fb0, the wall and Wrapped lists
- Basketball joins the welcome wall and Wrapped; Wrapped uses the NBA's start-year rule. At merge: SPORTS and WRAPPED_SPORTS = ['mlb','nfl','nba','mls','ncaaf','ncaamb','ncaawb']. Also the verifier's "halves" wording. The local database after B's slot is 396 MB.
- Coming in about 45 minutes: reaction copy, Cathedrals, progress.md and verification.md.
- Follow-up after the merge, agreed by I: seed/ncaab_awards.json and the franchise players, which need about 160 sourced ESPN athlete ids from a research agent and may take 2+ hours. The honors loader (with --check) is already merged and only waits for the seed. This goes in the report as not loaded.

## Merging F's 2fc2db7, 831d662 and 3eff373, and B's 9335fb0 and 7303dd5, into college-integration
- selectAll: the three callers on tables without id are changed at merge (team_seasons x2, game_scoring_timeline).
- B: SPORTS and WRAPPED_SPORTS list all seven sports. No SQL changed after 2eb97ac (jinx-71's worry checked against the diff). Cathedrals is an ingest script plus a seed.
- CLAUDE.md: both command lists kept.
- Static checks, mobile 1071 and core 713, and Deno are green. Ingest has 1 failure: C's ncaasoc test used Tennessee 20492 as "the team the seed lacks", and F's 831d662 added it. Routed to C.
- Local reload (college-local.mjs): 375 schools, 1,588 teams, 1,405 with a home venue. The Tennessee and Colorado College ncaaws outside rows were upgraded in place (221 and 43 matches), with no duplicate team rows.

## Finding 22 (F's loader): seed provider ids aren't authoritative on reload
- The seed has 0 duplicate ESPN venue ids in 1,561 rows. After a reload on top of older data, local has 10 ids on two rows each.
- Rows keep ids the seed has moved (for example Welsh-Ryan Arena keeps Ryan Field's football ids). Rows that left the seed (merge_into a pro venue) keep their ids and games: levi-s 15, guaranteed-rate 1, children's mercy 2, kessler-field 73. Welsh-Ryan Arena holds 708 games, and ford-center-at-the-star 125.
- Hosted is clean on its first load, but the first seed change after that hits it the same way. Routed to F: strip ids the seed doesn't give a row, repoint games, prune, and add a test. My db:test waits for it.
- C rebased college-soccer onto 3eff373 as 49a4b97 (CI run 46608378506 green). range-diff: 10 commits identical to the already-merged 0dd38c6, plus 1 new (the ncaasoc test now uses St. Francis Brooklyn men, 5738, and the docs). Cherry-picked as 22efe00, and the ancestry recorded with -s ours as ac0d4ab (no file change), so "fully merged" checks hold. Ingest passes 112 of 112. C is asked to merge rather than rebase from now on.
- Tennessee and Colorado College on local were already upgraded in place by the reload (ncaaws 20492: school, active, 221 matches; 20507: 43). No soccer rerun needed.

## B final: f1ae730, merged into college-integration (3144f31)
- B merged college-integration 5136ecc into its own branch, so only one comment conflicted.
- New migration 20261201020200 (the women's AP All-American label) is only an `update public.honor_kinds` with no function, so its place between 0201 and 0300 is safe. Applied on local with --include-all.
- Also merged: honors seed (159 sourced rows, `--check` clean), tickets for ncaamb and ncaawb, franchise players (8), the gated workflow COLLEGE_BASKETBALL_INGEST_ENABLED (off), Cathedrals, progress.md and verification.md. Reaction copy needs no rows (templates are sport_id null).
- Fixed at merge: matcher.ts lost B's closing marker line; restored.
- Gate on 3144f31: typecheck, lint and format clean; mobile 1071, core 717, ingest 116; Deno check clean and 27 tests pass.
- Loaded on local by I: ncaab honors 159; franchise 378 (8 basketball); curated 30, including the Suggs bank shot and Clark over South Carolina; Cathedrals 5.
- Not built (B, listed in progress.md): a basketball roster loader, so the favorite-player picker has no college basketball players.
- B final head 091edd2 (CI green): a basketball roster loader (parseNcaabRoster tested on Duke's men's and women's rosters, ncaab/rosters.ts, a nightly step). Merged into college-integration as 9f73cb1 with no conflict; ingest 116, typecheck, lint and format clean. Rosters loading on local now. B is final; all five sessions' code is merged, and only F's finding-22 loader fix is left.
- CI on college-integration 3144f31: green in all three jobs, pgTAP Files=67, Tests=992, PASS. The 9f73cb1 run (roster loader) is pending.

## Finding 22 fixed by F on college (ab96d8c), verified on local by I
- planVenueIds (ingest/src/college/venueIds.ts) is pure and has 5 tests, including the stale-id case. The seed decides which row owns each college ESPN id. College games move when all of a row's ids for a sport go to one new owner; a split is logged; the stale-row prune runs after team homes.
- Verified: 0 ESPN ids on two rows (F says 14 before). Welsh-Ryan Arena has basketball only (357 men's, 205 women's), Ryan Field has football only (146). 0 games point at a missing venue. A second run changes nothing (F).
- F found a follow-on mistake in 3eff373's merge rule: domes used for both sports (DakotaDome, Holt Arena) were split into two rows. Fix: basketball joins football or soccer only when the names match exactly. Coming in F's next commit, together with B's 87 pre-2016 basketball venues. db:test waits for it.
- Basketball rosters loaded on local by I: ncaamb 5,637 rows across 368 of 372 teams; ncaawb 5,091 across 369 of 372. The database is 412 MB, under the 430 local ceiling.

## F's 0efc8c6 merged (college-integration 3efcca7): the full local gate is GREEN
- 0efc8c6: B's 87 pre-2016 basketball venue ids (31 still without coordinates), ten more overrides, and domes stay one row (basketball joins football or soccer only under the identical name). 1,634 venue rows; 4,938 of 151,621 games (3.3%) at unplaced venues; 1,405 team homes.
- F reloaded local twice (the second run changed nothing) and ran --prune-unused (44 rows). Order note for any merge run: load, then the backfills that relink venue_id, then --prune-unused.
- Gate on 3efcca7:
  - typecheck, lint and format clean.
  - mobile 1071, core 720, ingest 121.
  - functions:check clean, functions:test 27.
  - db:test Files=67, Tests=992, PASS (046 now green).
  - db diff "No schema changes found".
- Pushed; CI is pending.

## Finding 23: college soccer venues missing for 2016 to 2025 (routed to C)
- From 2016 on: venue_id is null on 6,225 of 8,198 ncaams and 9,468 of 12,870 ncaaws matches (2025: 1,931 and 3,376; 2026: 0). Football (4) and basketball (0 and 4) are essentially complete from 2016.
- C said ESPN names no venue for about 99% of 2025 matches. F says the seed has every soccer venue id since 2016 and suspects C's lookup uses the wrong map. C is asked for evidence on 5 matches, and a fix or a documented gap.
- Pre-2016 nulls (basketball 2005-2017, football 2002-2015) are local-only history, since hosted loads 2016 on. They're reported, not fixed.
- CI on college-integration 3efcca7 (run for the final F merge): green in all three jobs, pgTAP Files=67, Tests=992, PASS.

## Finding 23 resolved: ESPN has no venue for 2025 college soccer (C, with evidence)
- The lookup is right: venueLookup ncaams/ncaaws goes to byEspnSoccerVenueId. 2026 goes the same path and is complete (0 of 1,954 men's, 2 of 3,386 women's missing).
- For 5 null-venue 2025 finals (749744, 743762, 737780, 739774, 743763), ESPN's board, summary and core API were read fresh today: none carries a venue or an id. The summary's gameInfo has only attendance. Written up in docs/verification.md. college-soccer is at 45450a6, with college merged (not rebased); CI run 46611094719 is green.
- Gap for Dean: logging a 2016-2025 college soccer match gives no stadium stamp. Filling it with the home team's field is his call.

## Walk on the merged tree, first part (I, "Jinx college" simulator borrowed from F, Metro 8097 from ~/Jinx-merge)
- No native dependency changed since F's build, so its installed dev client runs the merged JS (iOS Bundled 3,164 modules).
- A real local user, walk-i-college@example.test, signed in through a local GoTrue magic link; the app showed onboarding step 1 of 7. The simulator can't be typed into (no accessibility permission), so onboarding, favorites and logging went through the app's own calls as that user, under RLS: the profiles update, user_teams upsert, and useLogAttendance's insert field for field. All 7 inserts succeeded.
- Results (user_game_results, read with the service role, since it isn't granted to authenticated, which is correct):
  - ncaaf 401628566, Michigan 13 at Ohio State 10, Michigan fan: win.
  - ncaamb 401025813, UMBC over Virginia, UMBC fan: win.
  - ncaawb 401528027, Iowa 77-73 South Carolina, Iowa fan: win.
  - ncaaws 401932652, Clemson 0-0 Brown, won on penalties, Clemson fan: win (the shootout counts).
  - ncaaws 401886267, Yale 2-2 Penn: tie once Yale is a favorite. compute_rooting gives a side only for a favorite, a pledge, or "chosen" when both sides are favorites, so a non-favorite "chosen" rooting is dropped. That's by design, and it held for every sport.
  - ncaaf 401677076, the Celebration Bowl, neutral: counted, no result.
- The detail queue works: the undetailed Ohio State game 401628455 was queued on logging (reason 'attendance'), and so was soccer 401932652.
- An app quirk seen, not a bug: the profile query is persisted with a 5-minute staleTime, so a profile changed outside the app shows after a relaunch more than 5 minutes later.

## Walk on the merged tree, second part: what the app shows (I, screenshots in docs/evidence/college/walk/)
- Passport (02): All Teams 7, Lifetime 4-0-1, chips for Yale, Michigan and UMBC, six stadium stamps (Ohio Stadium, Spectrum Center Charlotte, American Airlines Center Dallas, Mercedes-Benz Atlanta and the two soccer grounds), famous games 2, "Won from 1%" (UMBC at UVA), largest crowd 106,005 (MICH at OSU).
- ncaaf game page (03): MICH at OSU 13-10, "CFB", Ohio Stadium, Columbus OH, duration 3:12, crowd 106,005, scoring in quarters.
- ncaamb game page (04): UMBC at UVA 74-54, "MBB · POSTSEASON", Spectrum Center Charlotte, the famous-game card "The first 16 seed to beat a 1", crowd 17,943, scoring in halves ("1ST 18:26").
- ncaaws game page (05): BRWN at CLEM 0-0, "WSOC · POSTSEASON", Historic Riggs Field, "Clemson won on penalties (6–7, away–home)", "Play-by-play isn't available for college soccer", You were there: WIN.
- ncaams: 401932617, Indiana 3-2 Washington (2026 College Cup), logged through the same insert after the simulator was shut down. It counts, with no side because Indiana isn't a favorite, and it's queued for detail. The user reads back 8 attendances across all five college sports.
- Observations, not merge findings: kickoff times show in the device's zone for every sport (formatGameTime, existing behavior, pros included). The game page shows "POSTSEASON" but not postseason_note ("College Cup, first round"); a follow-up for the game-page owner.
- Metro stopped, and F's simulator shut down.

## 2026-12-01: main is college (jinx-71, on Dean's instruction given to it directly)
- jinx-71 fast-forwarded main to 22ce819 and added f45bc1f: curated.ts and franchise.ts keep to the sports the database's sports table has (ingest/src/famous/knownSports.ts, with a test), so hosted's daily job doesn't refuse the college rows in the seeds. This was done before Dean read I's report, which I had asked for; it isn't reverted, since that would need a force push and that is Dean's call.
- Verified by I: CI on main f45bc1f is green in all three jobs (pgTAP 992). Only CI runs on a push to main; there is no automatic EAS or OTA. The scheduled jobs that run main's code on hosted are checked against a hosted database without the college migrations: the pro providers set none of the new game columns, so rows.ts writes the same keys as before; the scripts that read college tables run only from the gated college workflows; pro selectAll reads use tables with id; the famous and franchise loaders are guarded.
- Still nothing on hosted, and nothing deleted.
