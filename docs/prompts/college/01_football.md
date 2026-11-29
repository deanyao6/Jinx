# Session A: college football, FBS and FCS, end to end

Read `README.md` in this folder first (decisions, model, ranges, rules), then
`00_foundation.md` to see what session F already built. You run on branch `college-football`,
cut from `college` **after F has merged**, in `~/Desktop/Jinx-cfb`, migrations from
`20261201010000`, pgTAP from `110`, Metro on 8091, simulator "Jinx cfb". Session B builds
basketball at the same time; the ownership rules in README section 5 keep you apart. Session I
watches you both: answer it, and tell it before you change anything F owns.

The bar is the NBA's: every row of the "Definition of done" table in `docs/prompts/nba.md`
section 7b, read for college football, evidenced in `docs/progress.md` (the command and what it
printed, or a screenshot under `docs/evidence/college/football/`). "The code exists" is not
evidence.

---

## 1. Done when (football-specific rows on top of the NBA table)

- **Every FBS and FCS game from 2002 on local and from 2016 on hosted**, with venue, neutral
  flag, status, scores, overtime periods and `season_label`; per-season counts match
  sportsdataverse's `cfb_schedules` filtered to games with a Division I team on either side.
  Games against Division II and lower opponents are kept (the fan was there), and the
  opponent exists as a `teams` row with `school_id` null and no favorite or community.
- **Postseason is named**: bowls, conference championships, the College Football Playoff by
  round, the FCS playoff. `game_type = 'postseason'` and a `postseason_note` (or the existing
  notes path) carrying "Rose Bowl", "CFP Quarterfinal", "SEC Championship". VERIFY how ESPN and
  sportsdataverse name each and how a bowl's naming sponsor changes year to year: store the
  plain bowl name as the canonical and the sponsored name as an alias.
- **Detail on demand** from ESPN's summary for logged games only (SPEC 4.7), through
  `detail_queue`: appearances, scoring plays with kind and scorer, drives, attendance, win
  probability where present (about 2016 on), moments.
- **Relive** for 5 real games checked by `npx tsx ingest/src/verify/relive.ts` against an
  independent source (sportsdataverse `espn_cfb_pbp` or the ESPN play list): an overtime game,
  a last-second field goal, a 21-point comeback, a bowl, an FCS game.
- **Elo** backtested with log loss over 2016 to 2025 and recorded in `docs/elo-backtest.md`.
- **Two big-crowd games walked on the simulator**: a Big Ten rivalry game at a 100,000-seat
  stadium, and an HBCU classic at a neutral site.

---

## 2. Rules (each a row in its sport-keyed table, with tests)

- **Pledge lock:** the NFL rule fits. First score or end of the first quarter, whichever comes
  first (`firstScoreLocks: true`), estimate 12 minutes after kickoff without live data. True
  lock from play wall clocks; keep the 60 s grace and "missing timestamps stay valid". Add the
  six cases to `pledge.test.ts`.
- **No ties since 1996.** Overtime is untimed possessions from the 25, and from 2021 two-point
  attempts from the third overtime on. `innings_or_periods` counts quarters plus overtimes. The
  parser must never emit a tie for a game from 2002 on (assert it on every season).
- **Scoring kinds:** touchdown (rush, pass, return, defensive), field goal, safety, two-point
  conversion, PAT, and the **defensive two-point return** (college has it, worth 2). Fold the
  PAT and two-point try into the touchdown row for display, as the NFL does.
- **Moments** (`packages/core/src/providers/ncaaf/moments.ts`, pure, fixture-tested): overtime
  game; multi-overtime (3 or more); game-winning score in the last 0:10 or on an untimed down;
  a 21-point comeback win; a kick-six or other return touchdown on the final play; an upset
  (an unranked team beating a top-10 team, which needs the AP rank on the game: VERIFY that
  the scoreboard or sportsdataverse carries it per game); a 300-yard rusher, a 500-yard passer.
  Rare (gold stamp): multi-overtime, a final-play return touchdown, a top-5 upset.
- **Reactions** (`packages/core/src/reactions/window.ts` and the SQL whitelist): the scheduled
  window is the fourth quarter before the last two minutes; the significance gate and the
  whitelist mirror the NFL's. The phone reports, like the NFL (D6).
- **Live:** `features/live/feeds.ts` gains `ncaafLiveFeed` on ESPN's college scoreboard, matched
  by ESPN event id, which every college game stores as its `provider_game_id` (so there is no
  club-code matching as there is for the NFL). Only if Dean says yes to D6.
- **Elo** (`packages/core/src/elo.ts`): college spreads are huge and FCS opponents are weak.
  Start from K = 25, home advantage 55, a margin multiplier, and regression one third toward the
  conference mean (not 1500) between seasons. Seed FCS teams below FBS from their first game.
  Backtest; pick by log loss, as `docs/elo-backtest.md` did for the NBA. Neutral-site games get
  no home advantage.
- **Venue noun:** stadium. Bucket lists from F's conferences: "Every Big Ten stadium", "Every
  SEC stadium" (by the conference **in the season the fan visited**, so a 2019 visit to Texas
  counts toward the Big 12 list, not the SEC's), "The Playoff sites", "Ten bowls".
- **Easter eggs:** late game from the fourth quarter, the signature break is halftime (the
  band), confetti pieces a football, a pennant and a megaphone, drawn in the reference stroke
  style with no marks.
- **Copy:** "Field goal, Graham Gano", "Touchdown pass, Jalen Milroe to ...", `scoringWhen` gives
  "Q4 0:03" and "2OT". Titles use the school's short name: "Ohio State 42, Michigan 27".

---

## 3. Data

- **Schedules and finals:** sportsdataverse `cfb_schedules_{season}.parquet` (or `.csv.gz`) for
  2002 to last season: ESPN ids, per-season conference and division, neutral flag, notes,
  bowl name, attendance. **The current season from ESPN's scoreboard by date** (`groups=80`
  and `groups=81`, `limit=500`, one request per game day, about 20 a season), because
  sportsdataverse updates once a day and the app needs today's finals within the hour. Write
  through `upsertGames`; never overwrite a detailed `final_at` (trigger `games_keep_final_at`).
- **Detail:** ESPN `summary?event=` for the queued game: boxscore, scoringPlays, drives,
  winprobability, gameInfo. Parser in `packages/core/src/providers/ncaaf/`, so Edge Functions
  can share it (`npm run functions:sync`).
- **Rosters:** ESPN `teams/{id}/roster` per Division I team for the players prompt (about 260
  teams at one request a second, daily in the workflow).
- **Honors (superstars):** hand-kept `seed/ncaaf_awards.json` like `seed/nfl_awards.json`:
  Heisman winners and finalists, consensus All-Americans, 2016 on, every row with a source.
  Plus college rows in `seed/franchise_players.json` (only the transcendent: Tebow, Reggie Bush,
  Caleb Williams, and so on), **each with its ESPN athlete id pinned** (the lesson of
  2026-11-29: a name-only row that needs a lookup on an unreachable host stops the daily job).
- **Famous games:** college rows in `seed/famous_games.json` (the Kick Six 2013, Boise State in
  the 2007 Fiesta Bowl, Appalachian State at Michigan 2007, the 2006 Rose Bowl, the 2018 title
  game's second-and-26), resolved by local date as `ingest/src/famous/curated.ts` does.

---

## 4. Order of work (commit and push to `college-football` at each)

1. VERIFY items above against live responses, fixtures saved, `docs/verification.md` updated.
2. Parsers and moments with fixture tests (`npm test` in `packages/core`).
3. `ingest/src/ncaaf/backfill.ts --from 2002 --to 2026 [--force]` locally, resumable through
   `ingest_progress`. Report per-season counts against sportsdataverse and the database size.
4. Queue and detail for a game logged by the local `deanyao6` user (insert an attendance; the
   trigger queues it). Read every number on the game page against ESPN's box score.
5. Relive, Elo with the backtest, the pledge lock, storylines for an upcoming game through the
   local function ("accepted is not correct": read each sentence against the database).
6. The rows: reactions, eggs, scoring copy, goals, bucket lists. The registry test from F is
   green for `ncaaf`.
7. Simulator pass with screenshots; the full gate; `npx supabase db diff --schema public`
   empty; CI green on the branch. Tell I it is ready, with the report (section 5).

## 5. Report back

Short. Each source, whether it worked from this laptop **and from a GitHub runner**, and the
limits seen. Row counts and database size after the backfill. The Elo numbers. The choices you
took where this brief said "start from". What is unverified on a device. What needs Dean: the
awards file, the famous games, palettes the tuner moved far. Every VERIFY, with what was found.
