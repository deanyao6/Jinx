# Session C: men's and women's college soccer (later: before August 2027)

Not to be started until football and basketball are merged to `main`. The season runs late
August to the College Cup in mid-December, so the first real test is August 2027; build in the
summer, against the 2026 season's finals. Branch `college-soccer`, `~/Desktop/Jinx-csoc`,
migrations from `20270601000100`, pgTAP from `130`, Metro on 8093.

Read `README.md` in this folder, `00_foundation.md`, then **`docs/MLS_ROLLOUT.md`**: MLS is the
model, with its draws, its draw-aware Elo (`runEloThreeWay`) and its "a draw voids the pledge"
rule, all of which apply here unchanged. Every rule is a `ncaams` / `ncaaws` row; nothing
branches on the sport.

---

## 1. What the data allows, and so what "done" means

Verified 2026-11-29 (re-verify, the feed may have grown):

- ESPN `soccer/usa.ncaa.m.1` and `soccer/usa.ncaa.w.1` exist, keyless. The men's team list
  carries **placeholder colours** (`000000`); the women's has real ones. Both include non-D-I.
- **Coverage is thin before about 2023** (a 2016 Sunday: 4 men's and 7 women's games; a 2025
  Sunday: 13 and 121; a 2026 Saturday: 68 men's). Many older games have no venue.
- **Date ranges answer 400**: one request per day.
- **The summary has no goal events, no commentary and no box score**: only format, gameInfo,
  rosters and recent form.
- **The College Cup has `neutralSite: null` and empty notes**, so the postseason needs our own
  flags, from the bracket.
- **No sportsdataverse tag** carries college soccer.

So soccer is **scores-first**, as MLS was in its first wave:

| Area | Done when |
|---|---|
| Schedules and finals | Every D-I game ESPN has, men's and women's, from the first season with real coverage (VERIFY per season; record the first season where at least 80% of D-I games appear) to now, local and hosted |
| Logging, stamps, Passport, records | A fan logs a game by search, gets a stamp at the field, the record counts W, D and L |
| Draws | A draw is a draw; a draw voids a pledge (`void`, reason `draw`), as MLS does |
| Elo | `runEloThreeWay` per sport, backtested on the seasons that exist, in `docs/elo-backtest.md` |
| Postseason | The College Cup by round from a hand-kept `seed/college_cup_{year}.json`, because ESPN does not mark it |
| Venues | Every soccer venue with coordinates and a zone, through F's geocoding pipeline; a venue shared with football (many schools play on the football field) is the same row |
| Palettes | Men's teams take their school's palette from F; no men's soccer team gets ESPN's placeholder black |
| Not available, said plainly | Relive, moments, players seen and live state: the game page says "Play-by-play isn't available for college soccer" in the existing not-available pattern |

## 2. Rules

- **Pledge lock:** the MLS rule (first goal or halftime), estimated without live data as kickoff
  plus 45 minutes, since nothing reports the first goal.
- **Overtime:** VERIFY the current rules per gender and season (the regular season stopped
  playing overtime for men in 2022 and women followed; postseason ties go to extra time and
  penalties). Store a shootout as MLS does (`decision_method`, shootout scores, `winner_team_id`).
- **Venue noun:** stadium, or "field" if Dean prefers (ask in the report; do not guess).
- **No reactions, no live eggs** until there is a live feed; the registry allowlists them with
  the reason.

## 3. Order of work

1. Probe each season from 2016 for coverage; decide the start season by the 80% rule; record.
2. The rows, the parser, the backfill locally, the College Cup seed, Elo.
3. Simulator walk: a women's College Cup game logged, a stamp at the field, the record with a
   draw in it. Full gate, CI green, report to I.
