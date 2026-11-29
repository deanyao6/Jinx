# College sports: the plan and the workflow

Written 2026-11-29. This folder is the build brief for bringing college sports to Jinx: college
football and basketball first, college soccer after. It is written for Claude Code sessions on
this repo, run as a small team in parallel the way social v2 was (`docs/prompts/social/`), with
the lessons that night taught built in.

| File | Who runs it | What it builds |
|---|---|---|
| `README.md` (this file) | Dean, and every session first | The decisions, the order, the team, the reserved ranges, the gate |
| `00_foundation.md` | Session F, alone, first | Everything the sports share: schools, conferences by season, the ESPN college client, sport rows, the 700-team picker, palettes and venues at scale |
| `01_football.md` | Session A, after F merges | FBS and FCS football end to end |
| `02_basketball.md` | Session B, in parallel with A | Men's and women's Division I basketball end to end |
| `03_soccer.md` | Session C, in parallel with A and B | Men's and women's Division I soccer, scores-first |
| `04_integrator.md` | Session I, alongside A and B | Watches, verifies claims against the database, merges, runs the gate on the merged tree |

**Read first, in this order:** `STATE.md`, `CLAUDE.md`, this file, your own brief, then the
NBA brief `docs/prompts/nba.md` (the shape every sport has followed, and the "done" table each
college sport must meet), `docs/MLS_ROLLOUT.md` (the last sport added, through ESPN, with
draws), `docs/prompts/social/00_repo_reality.md` (how parallel sessions worked here) and
`docs/verification.md`. STATE.md section 7 lists the traps that cost previous sessions hours;
every one applies.

---

## 1. What "done" looks like

A Jinx fan who went to Ohio State can pick **Ohio State** once, as a school, and get its
football and basketball teams as favorites; see a stadium stamp at Ohio Stadium in scarlet and
gray and an arena stamp at the Schottenstein Center; log a game by search ("ohio state michigan
2024") or ticket screenshot; check in and pick a side with a working lock; open the game page
with both schools' colours, the scoring, moments and players seen; Relive it with a win
probability line where one exists; get storylines; see college rows in records, goals, bucket
lists ("Every Big Ten stadium"), Wrapped, communities and the feed. A game between Ohio State
and a school that has never been in the seed still logs, with the right venue, because the
whole of Division I is loaded, not a curated slice.

Everything is keyed by `sport_id` as it is today: **add a row, never a branch on the sport.**

---

## 2. What was verified before this was written (2026-11-29)

A research pass probed the sources from this laptop (about 40 requests). The facts the briefs
depend on, each to be re-verified with a fixture before code depends on it:

- **ESPN's site API covers all three sports, keyless**, the same host and shape as MLS and the
  NFL live feed. `site.api.espn.com/apis/site/v2/sports/{football/college-football,
  basketball/mens-college-basketball, basketball/womens-college-basketball,
  soccer/usa.ncaa.m.1, soccer/usa.ncaa.w.1}`.
  - **The `groups` parameter is not optional.** Without it the basketball scoreboard returns a
    featured subset (4 games instead of 57 on 2026-11-21). Football FBS is `groups=80`, FCS
    `groups=81`; Division I basketball is `groups=50`. Always pass `limit=500`.
  - **History:** football from about 2002, basketball box scores from 2005 and play-by-play from
    about 2010, soccer thin before about 2023.
  - **Win probability:** football from about 2016, basketball only recent seasons (none for a
    2016 game), soccer none.
  - **Venues carry city, state and zip, but no coordinates and no capacity.** We geocode, as we
    did for 39 MLS stadiums.
  - **Teams:** ESPN's `nickname` is a short location ("Abilene Chrstn") and its `name` is the
    mascot, the opposite of what our `teams.nickname` means. Lists include Division II and III.
  - **Soccer date ranges fail** (`dates=20261001-20261031` answers 400). Query one day at a time.
  - **Soccer summaries have no goal events**, so no Relive.
  - **College Cup games have `neutralSite: null`**, so the soccer postseason needs its own flags.
- **sportsdataverse-data** (`github.com/sportsdataverse/sportsdataverse-data`, MIT, updated
  daily) is the nflverse of college: release assets per season, keyed on ESPN ids.
  - **Football:** `cfb_schedules` (CFBD-derived, 2001 on, with per-season conference,
    division, `neutral_site`, notes and bowl names), plus `espn_cfb_schedules`, `_pbp`,
    `_team_box`, `_player_box` and `_rosters`.
  - **Basketball:** `espn_mens_college_basketball_schedules` (2005 on), the women's
    equivalent, and pbp and box tags for both.
  - **No soccer.**
  - **Bulk history should come from here, not from thousands of scoreboard calls.**
- **Not usable:** CollegeFootballData needs a key (401 without one), so it would have to stay
  server-side. NCAA's own `data.ncaa.com` casablanca JSON answered 404 for every 2026 path, and
  its stale games read "pre".
- **Size, measured on local Postgres today:** a game costs about 420 bytes in `games` and about
  100 in `game_win_prob`. Every Division I football and basketball game from 2016 is about 150k
  games, **roughly 80 MB**. Hosted is about 115 MB of the free tier's 500 MB, so it fits, with
  detail still on demand only (SPEC 4.7).

---

## 3. Decisions for Dean

Each has a recommendation. A session takes the recommendation unless Dean has answered
otherwise here. Record any answer in this section before the sessions start.

**Dean answered on 2026-11-29: yes to D1 (FBS and FCS), D2 (women's basketball), D4 (schools
as rows) and D6 (the phone reads ESPN's college scoreboards).** These are decided; do not
reopen them. **D3, D5 and D7 to D9: the recommendations, accepted by Dean the same day.
D10 changed: soccer is built now, in parallel with football and basketball**, because the
College Cup is under way (the quarterfinals were on 2026-11-29) and its games are the test data.

| # | Question | Recommended |
|---|---|---|
| D1 | Divisions in football | **FBS and FCS.** FCS is the whole of the Ivy League, the HBCU classics, North Dakota State; same source, same parser, `groups=81` |
| D2 | Women's basketball | **Yes, with the men's, in the same session.** Identical source and parser; the women's game draws real crowds now; the cost is one more `sport_id` row and about 60k rows |
| D3 | Sport ids | `ncaaf`, `ncaamb`, `ncaawb`, later `ncaams` and `ncaaws`. UI labels "College football", "Men's college basketball", "Women's college basketball". No association marks anywhere |
| D4 | One school or one team per sport | **A school is a first-class row** (`schools`) that `teams` point at. Favorites, communities, the picker and colours are by school; games, records and Elo stay by team. Section 4 |
| D5 | History depth | Local: football from 2002, basketball from 2005 (as far as ESPN goes). Hosted: from 2016, like every other sport |
| D6 | Live state | **The phone reads ESPN's free college scoreboards directly**, exactly as it reads the NFL's (`features/live/feeds.ts`). This extends Dean's 2026-09-22 rule to three more ESPN paths; it needs his yes |
| D7 | Communities | One community per school (kind `school` already exists: Caltech), one per conference, and venue communities only for FBS stadiums. Not one per team per sport: that is 2,000 rows nobody browses |
| D8 | Welcome wall | College is eligible only for postseason games and ranked-versus-ranked matchups, so the wall does not fill with 90-point non-conference blowouts |
| D9 | CollegeFootballData key | **No.** sportsdataverse covers what we need keyless. Revisit only if a fact cannot be had otherwise |
| D10 | Soccer | **Decided: build now, as session C alongside A and B.** Scores-first like early MLS: schedules, results, logging, stamps, Passport, Elo with draws. No Relive (no events in the feed) |

---

## 4. The model, in one paragraph

`sports` gains a row per college sport. A new `schools` table holds the institution (name,
short name, ESPN `location`, state, colours, `home_city`); every college `teams` row gets a
`school_id`, its sport, and its ESPN team id as `provider_team_id`. **Conference membership is
per season** (`team_seasons(team_id, season, conference_id, division_level)`), because realignment
moved dozens of schools between 2016 and 2026 (Texas and Oklahoma to the SEC, USC and UCLA to the
Big Ten, the Pac-12's collapse, FCS to FBS moves). `teams.division` stays for the pros. Venues
are per game, never assumed from the home team: about 12% of basketball games and every bowl,
championship and tournament game are neutral-site (`games.is_neutral_site` already exists).
`teams.nickname` (what `shortTeamName` shows) is **the school's short name** ("Ohio State",
"Ole Miss", "UConn"), never the mascot, so a title reads "Ohio State 42, Michigan 27".

---

## 5. The team, the order, and the reserved ranges

```
            F  foundation (alone)            merge to main, gate green
                    |
        +-----------+-----------+
        A football             B basketball        I integrator watches A and B,
        |                       |                   routes findings, verifies claims
        +-----------+-----------+
                    |
            I merges A then B to college, full gate on the merged tree, then main
                    |
            hosted rollout (Dean approves), native build only if a native dep changed
                    |
            C soccer runs alongside A and B, from the same base
```

F runs alone because A and B both build on what it lays down: the sport rows, the schools, the
client, the picker. Starting A and B before F merges is how the social v2 seams happened.

| Session | Branch | Worktree | Migrations | pgTAP | Metro port | Simulator |
|---|---|---|---|---|---|---|
| F | `college` | `~/Desktop/Jinx-college` | `20261130000100`+ | `100`+ | 8090 | "Jinx college" |
| A | `college-football` (from `college`) | `~/Desktop/Jinx-cfb` | `20261201010000`+ | `110`+ | 8091 | "Jinx cfb" |
| B | `college-basketball` (from `college`) | `~/Desktop/Jinx-cbb` | `20261201020000`+ | `120`+ | 8092 | "Jinx cbb" |
| I | `college` | `~/Desktop/Jinx-college`, F's worktree after F ends (git lets a branch be checked out in only one worktree) | none of its own | none | none | none |
| C | `college-soccer` (from `college`) | `~/Desktop/Jinx-csoc` | `20261201030000`+ | `130`+ | 8093 | "Jinx csoc" |

The highest migration on `main` today is `20260924030300` and the highest test `090`. The
worktree recipe (own simulator, own Metro, the scheme pre-approval, restarting Metro after edits)
is in the memory note `project-worktree-simulator-workflow` and `docs/simulator.md`.

**Ownership, so A and B never edit the same file at once:**

- F owns every shared table and shared file: `packages/core/src/types.ts` (`Sport`),
  `packages/core/src/ingest/espnCollegeClient.ts`, the sport registry test, `schools`,
  `team_seasons`, conferences, the school picker, palettes, venue geocoding. After F merges,
  **A and B add rows to F's tables and registries but do not change their shape.** A shape
  change goes through I, who lands it on `college` and tells the other session to rebase.
- A owns `ingest/src/ncaaf/`, `packages/core/src/providers/ncaaf/`, football's rows in every
  sport-keyed table, and football's seeds.
- B owns `ingest/src/ncaab/` (both genders: one client, two sport ids),
  `packages/core/src/providers/ncaab/`, basketball's rows and seeds.
- **Shared sport-keyed files** (`elo.ts`, `pledge.ts`, `scoring.ts`, `EGG_SPORTS`, `VENUE_NOUN`,
  the reaction windows, `parse-ticket`): each session adds only its own rows, in its own
  commit, and rebases on `college` before pushing. A conflict there is two rows; resolve it by
  keeping both.

---

## 6. Rules every session inherits

All of CLAUDE.md, and these, which are what social v2 taught:

1. **Trust no "all green" from one session.** Run the whole `npm run db:test`, not your own
   files. The worst social v2 bugs were green inside each session and broken in the seams.
2. **A pgTAP file must pass on an empty, seeded database** (CI) and on the loaded local one.
   Three files did not, and CI was red for two months without anyone looking (fixed
   2026-11-29). Never assume real games exist; insert your own.
3. **Prove a migration on a fresh shadow database** before reporting it done:
   `npx supabase db diff --schema public` applies every migration from scratch and must return
   an empty diff. Never hand-apply SQL and leave the history disagreeing with the schema; if
   another session's migrations block `migration up`, use `psql -f` plus the
   `schema_migrations` insert the memory note describes.
4. **Exercise one real user action end to end** on the simulator, signed in as a real local
   user: RLS bugs of the `RETURNING` kind cannot be reached from SQL tests.
5. **Verify every number against the source.** Snapshot real responses into
   `ingest/fixtures/<sport>/` and record each fact in `docs/verification.md` with the URL and
   the date.
6. **Never `supabase db reset` locally.** Local holds about 118k games. `npx supabase migration
   up --local`, then `npm run db:types`.
7. **CI must be green on your branch** before I merges it: `gh run list --branch <branch>`.
   The format check is part of CI; run Prettier over `git ls-files`, not `.`, which crawls
   untracked folders for many minutes on this machine.
8. **Commit and push after each verified step**, to your branch, never to `main`. I merges.
9. **No hosted change from A, B or C.** The rollout is one sequence after the merge, run by I
   or Dean (section 7).
10. **$0 data, no keys in the app, no logos or marks.** ESPN team logos are CDN URLs in every
    response; never store or show them.
11. **Copy:** no em dash in UI copy (a test enforces it), sentence case, American spelling,
    venue nouns through `VENUE_NOUN`.

---

## 7. After the merge: hosted and builds

In order, each proven by reading hosted, never by a job saying it succeeded:

1. Check that Social v2's 22 migrations are on hosted first, or are going with this rollout.
   STATE.md section 3 explains why builds 4 and 5 break against them. Do not let college be
   what pushes them by accident.
2. `npx supabase db push`. Then the backfills from 2016 (`--from 2016`), rosters, Elo, venues.
3. Redeploy the functions that changed (`parse-ticket` at least, for the sport enum).
4. The GitHub workflows gain the college jobs (`daily-jobs.yml` or a new `college-ingest.yml`),
   **each step that can fail on an unreachable host isolated** so it cannot take the rest of
   the job down (the franchise step did exactly that from 2026-10-12 to 2026-11-29).
5. A native build only if a native dependency was added. If none was, an OTA update carries
   the JS (the fingerprint policy decides; trust it).

---

## 8. How to start it

1. Dean answers section 3 (or accepts the recommendations) and records it there.
2. **Session F**, one Claude Code session in the main checkout:
   `Read docs/prompts/college/README.md, then build docs/prompts/college/00_foundation.md as
   session F.` F makes its own worktree and branch, and says when `college` is ready.
3. When F's gate is green and `college` holds it, three sessions at once:
   - `Read docs/prompts/college/README.md, then build 01_football.md as session A.`
   - `Read docs/prompts/college/README.md, then build 02_basketball.md as session B.`
   - In `~/Desktop/Jinx-college`: `Read docs/prompts/college/README.md, then run 04_integrator.md as
     session I, watching sessions A and B.` Sessions on this machine can message each other,
     so A and B report to I, and I routes findings back.
4. I merges and reports. Dean approves `main` and the hosted rollout (section 7).
5. Soccer starts with A and B, in a fourth terminal: `Read docs/prompts/college/README.md, then
   build 03_soccer.md as session C.` I watches all three.

Expect F to take one long session, A and B one to two each. Each brief says to stop short of
100% rather than claim more than was seen: a report that lists what is not done is the point.

---

## 9. What is deliberately out of scope

Division II and III; club sports; baseball, hockey, volleyball and lacrosse (the design keeps
the door open: each is a sport row and an ESPN path); recruiting; NIL; betting lines (a
non-goal); linking a college player to their pro career ("you saw him at USC before the Bears":
a good future feature, but it needs a person identity across providers, which nothing here has).
