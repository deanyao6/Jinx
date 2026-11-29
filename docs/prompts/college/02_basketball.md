# Session B: men's and women's college basketball, end to end

Read `README.md` in this folder first (decisions, model, ranges, rules), then
`00_foundation.md` to see what session F already built. You run on branch
`college-basketball`, cut from `college` **after F has merged**, in `~/Desktop/Jinx-cbb`,
migrations from `20261201020000`, pgTAP from `120`, Metro on 8092, simulator "Jinx cbb".
Session A builds football at the same time; the ownership rules in README section 5 keep you
apart. Session I watches you both: answer it, and tell it before you change anything F owns.

**Two sports, one build:** `ncaamb` and `ncaawb` share a client, a parser and a pipeline, with
every difference in a per-sport row (section 2). Never branch on the gender in code; if you
write `if (sport === 'ncaawb')`, it belongs in a table.

The bar is the NBA's: every row of the "Definition of done" table in `docs/prompts/nba.md`
section 7b, for **both** sports, evidenced in `docs/progress.md` (the command and what it
printed, or a screenshot under `docs/evidence/college/basketball/`).

---

## 1. Done when (basketball rows on top of the NBA table)

- **Every Division I game from 2005 on local and 2016 on hosted, men's and women's**, with
  venue, neutral flag, status, scores and overtimes. Per-season counts match sportsdataverse's
  schedules (about 6,300 men's and 5,500 to 6,000 women's a season). Games against non-D-I
  opponents are kept, the opponent a `teams` row with `school_id` null.
- **The tournaments are named.** The men's and women's national tournaments by round (First
  Four, first round, ..., the national championship), the NIT and the other postseason events,
  conference tournaments, and the November multi-team events. VERIFY how `notes_headline` and
  `tournament_id` name each. Store the round so goals can ask for "a Final Four game".
- **Detail on demand** from ESPN's summary for logged games only, through `detail_queue`:
  appearances with box lines, play-by-play to the scoring timeline (back to about 2010; a 2005
  game gets its box score and no timeline, and the game page says so plainly), attendance,
  win probability where present (recent seasons only), moments.
- **Relive** for 5 real games per sport checked by `npx tsx ingest/src/verify/relive.ts`
  against an independent source: a buzzer-beater, an overtime game, a 20-point comeback, a
  tournament game, and one from a season with no ESPN win probability, so the line comes from
  the state model.
- **Elo** backtested per sport with log loss over 2016 to 2025, recorded in
  `docs/elo-backtest.md`.
- **Walked on the simulator:** a men's game at Cameron Indoor or Allen Fieldhouse, a women's
  game at Carver-Hawkeye or Gampel, and a neutral-site tournament game.

---

## 2. Rules (each a per-sport row with tests)

| | `ncaamb` | `ncaawb` |
|---|---|---|
| Periods | **Two 20-minute halves** | Four 10-minute quarters (since 2015-16; VERIFY older seasons in the feed, which used halves) |
| Overtime | 5 minutes | 5 minutes |
| `scoringWhen` | "1st 12:40", "2nd 0:03", "OT 1:10" | "Q3 4:12", "OT 1:10" |
| Pledge lock (recommended) | 8:00 left in the first half, the closest thing to the NBA's end of Q1; estimate tip plus 20 minutes | End of the first quarter, as the NBA; estimate tip plus 25 minutes |
| Reaction window | From 8:00 left in the second half | From the fourth quarter |
| Late game for eggs | Last 5 minutes of the second half | Fourth quarter |

Same for both:

- **Moments** (`packages/core/src/providers/ncaab/moments.ts`, pure, fixture-tested): overtime;
  buzzer-beater (a game-winning or tying field goal with 1.0 s or less left in regulation or
  an overtime); a 20-point comeback; a 40-point scorer; a triple-double; an upset (unranked
  over a top-10 team, VERIFY that AP ranks are on the scoreboard per game); a tournament upset
  by seed (a 12 over a 5 or worse, which needs the seed: VERIFY where it lives). Rare (gold
  stamp): buzzer-beater, a tournament upset of 4 seed-lines or more, a 50-point scorer.
- **Scoring kinds:** as the NBA's (`three`, `two` with `dunk`, `layup`, `jumper`, `free_throw`,
  `and_one`), and the same folding of free throws into the basket for display.
- **Relive steps:** the NBA's rule (every lead change and tie, every score in the last three
  minutes and all of overtime, each period end, about 40 steps), keyed by sport, so men's halves
  produce "end of the first half" and not "end of Q2".
- **Win probability:** ESPN's `winprobability[]` where it exists. Otherwise fit the state model
  from `ingest/src/nba/fit_wp.ts` on college play-by-play, **per sport** (a 10-point lead with
  5 minutes left is worth more in a 40-minute game with a 30-second shot clock than the NBA's
  48 and 24; the men's shot clock was 35 seconds before 2015-16, VERIFY). Record the fit in
  `docs/elo-backtest.md`.
- **Elo:** 362-odd teams with few games between conferences. Start from K = 20, home advantage
  100 (college home courts are worth more than the NBA's; let the backtest say), a margin
  multiplier, and regression one third toward the conference mean. Neutral sites get none.
  Freeze `game_win_prob` before tip-off.
- **Venue noun:** arena. Bucket lists: "Every Big East arena", "Cathedrals" (a curated list in
  `seed/`: Cameron, the Palestra, Allen Fieldhouse, Hinkle, Pauley; Dean edits it), "A Final
  Four", "Every arena in the ACC" by the conference **in the season of the visit**.
- **Easter eggs:** the signature break is halftime; confetti pieces a basketball, a whistle and
  a foam finger, in the reference stroke style, no marks. The NBA's two live eggs come for free
  through the rows.
- **Live** (if Dean says yes to D6): `ncaabLiveFeed` in `features/live/feeds.ts` on ESPN's
  scoreboard with `groups=50`, matched by event id (`provider_game_id`). One poll a game every
  30 s while checked in, as the NBA does. **A Saturday has 150 games; never poll a scoreboard
  for more than the games the phone is checked in to or looking at.**

---

## 3. Data

- **Schedules and finals:** sportsdataverse `espn_mens_college_basketball_schedules` and the
  women's tag, `{prefix}_schedule_{season}.parquet`, for 2005 to last season. The current
  season from ESPN's scoreboard by date with `groups=50&limit=500`, about 150 game days a
  season, so the daily job reads **yesterday, today and tomorrow** and a weekly pass rereads the
  whole season for postponements.
- **Detail:** ESPN `summary?event=` (boxscore, plays, winprobability, gameInfo). One parser for
  both sports in `packages/core/src/providers/ncaab/`.
- **Rosters:** ESPN `teams/{id}/roster`, about 725 teams across both sports at one request a
  second, about 12 minutes. Weekly, not daily.
- **Honors:** `seed/ncaab_awards.json`, hand-kept: the Wooden and Naismith winners and
  finalists, consensus All-Americans, the tournament's most outstanding player, 2016 on, a
  source on every row. College rows in `seed/franchise_players.json` only for the transcendent
  (Caitlin Clark, Zion Williamson, Paige Bueckers), **each with its ESPN athlete id pinned.**
- **Famous games** in `seed/famous_games.json`: Villanova over North Carolina in 2016, UMBC over
  Virginia in 2018, Gonzaga over UCLA in 2021, Iowa over South Carolina in 2023 (women's).

---

## 4. Order of work (commit and push to `college-basketball` at each)

1. VERIFY the items above against live responses, both sports, fixtures saved,
   `docs/verification.md` updated.
2. Parser, moments and the per-sport rows with fixture tests.
3. Backfill both sports locally from 2005; report per-season counts and the database size after
   (**this is the big one**: about 210k games locally. If local passes 400 MB, stop and tell I).
4. Queue and detail for a logged men's and a logged women's game by the local `deanyao6` user;
   read every number on the game page against ESPN's box score.
5. Relive, the state model fit, Elo with the backtest, the pledge lock with fixtures replayed on
   a fake clock, storylines for an upcoming game.
6. The rows: reactions, eggs, scoring copy, goals, bucket lists. F's registry test is green for
   `ncaamb` and `ncaawb`.
7. Simulator pass, full gate, the shadow-database diff empty, CI green on the branch. Tell I
   it is ready, with the report.

## 5. Report back

As session A's (`01_football.md` section 5), for both sports, plus: the shot-clock and periods
facts per season, the state model's fit, and how long the daily job's basketball steps take on
a GitHub runner.
