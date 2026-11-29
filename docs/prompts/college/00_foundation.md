# Session F: the college foundation

Read `README.md` in this folder first; its decisions (section 3), model (section 4), ranges and
rules (sections 5 and 6) all apply. You run **alone**, on branch `college` in
`~/Desktop/Jinx-college`, migrations from `20261130000100`, pgTAP from `100`. Sessions A and B
start from what you merge, so everything here must be finished and green, not stubbed.

Your job is everything the college sports share, so that A and B each only add their sport.
You do **not** load any college games, write any sport's parser, or touch Relive, Elo or
pledges beyond adding the registry slots.

---

## 1. Done when

| Area | Done when |
|---|---|
| Sport rows | `sports` accepts `ncaaf`, `ncaamb`, `ncaawb` and `ncaams`, `ncaaws` (soccer is built now, D10). `Sport` in `packages/core/src/types.ts` has all five. `npm run typecheck` is clean, with every `Record<Sport, ...>` forced to grow |
| Sport registry | One test fails when any sport-keyed table in the code lacks a row for a sport in `Sport`, with an explicit allowlist ("`ncaams`: filled by session C"). It replaces grepping for `'mlb' \| 'nfl'` |
| Schools | `schools` table, RLS read-for-all, pgTAP; every Division I school (FBS, FCS, and D-I basketball, about 365) seeded from ESPN with name, short name, ESPN `location`, state, colours |
| Teams | One `teams` row per school per sport, `school_id` set, `provider = 'espn'`, `provider_team_id` = ESPN's id, `nickname` = the school's short name ("Ohio State", never "Buckeyes") |
| Conferences | `conferences` and `team_seasons(team_id, season, conference_id, division_level)` filled for 2002 on (football) and 2005 on (basketball) from sportsdataverse, cross-checked against ESPN's core API for 2016, 2021, 2024 and 2026 |
| Venues | Every venue a college game since 2016 used: name, city, state, coordinates, `tz`, elevation, `geofence_m`, `sports`. Geocoded with the MLS pipeline, and the misses listed |
| Palettes | A `team_colors` row per school (all its teams share it), generated from ESPN's `color` and `alternateColor` and tuned by script to the contrast rule; `npm run seed:colors:check` passes; the ones the tuner moved far from ESPN listed for Dean |
| Client | `packages/core/src/ingest/espnCollegeClient.ts`: scoreboard by date with `groups` and `limit` always set, summary, teams, core API; throttle, backoff, disk cache under `ingest/.cache/espn-college/`; fixture tests |
| Bulk reader | `ingest/src/college/sdv.ts` reads a sportsdataverse release asset by tag and season into typed rows, cached on disk, with a fixture test per tag used |
| Picker | Onboarding and Settings > Favorites can find any of about 365 schools by typing ("osu", "ole miss", "uconn", "miami" asks which), grouped by conference, picking a school picks its teams in the sports the fan follows |
| Copy | `VENUE_NOUN` rows: football "stadium", basketball "arena", soccer "stadium"; college labels in one table (`SPORT_LABEL`), no association marks |
| Gate | `npm test`, `typecheck`, `lint`, `format:check`, `db:test` (empty and loaded), `functions:check`, `npx supabase db diff --schema public` empty; CI green on `college` |

---

## 2. Order of work (commit and push to `college` at each)

1. **Probe and pin the sources.** Repeat the README's section 2 probes from Node (not curl:
   ESPN gzips, and our clients are `fetch`), snapshot one response per endpoint into
   `ingest/fixtures/college/`, and write a "College data sources" section in
   `docs/verification.md`: every URL, its parameters, the fields used, the history seen, the
   date. Resolve: the exact `groups` values per sport and season (did they change since
   2002?), how ESPN marks a team's division in a given season, how a bowl and a tournament
   round are named, the soccer slugs. Find out whether GitHub's runners reach
   `site.api.espn.com`, `sports.core.api.espn.com` and `github.com/.../releases/download` with
   a one-off `workflow_dispatch` probe like `ingest/src/mls/probe.ts`. **The franchise step
   died for seven weeks on a host the runners could not reach; know before building on one.**
   **Do this first: the College Cup quarterfinals on 2026-11-29.** Snapshot ESPN's men's and
   women's soccer scoreboards, and each match's `summary`, before, during and after those
   games, every 15 minutes while any is in progress, into
   `ingest/fixtures/college/soccer/2026-11-29/`. Nobody has seen an in-progress college
   response yet, session C builds its live parser on these, and they cannot be fetched after
   tonight.
2. **Schema.** The sport rows; `schools`; `teams.school_id`; `conferences`; `team_seasons`; any
   index the picker needs (`pg_trgm` already exists for search v2). Read
   `20260918100000_nba.sql` and `20260919000100_mls.sql` for how a sport was added, including
   the check constraint and the seed rows inside the migration (local and hosted are already
   seeded, so `seed.sql` alone reaches neither). pgTAP for each table and policy.
3. **Registry and types.** Extend `Sport`. Let `tsc` list every `Record<Sport, ...>` that now
   fails, and write the registry test from that list plus the SQL tables keyed by `sport_id`
   (`reaction_copy_templates`, the curated bucket lists, honor kinds, and the rest: query
   `information_schema.columns where column_name = 'sport_id'`). For each table, add a
   placeholder row only where the code needs one to compile, and allowlist it under A or B in
   the registry with "filled by session A" (or B, or C). **A, B and C then turn each allowlist
   entry into a real row**, and the registry test fails until they do.
4. **Schools, teams and conferences.** `ingest/src/college/reference.ts --check|--write`:
   ESPN teams per sport filtered to Division I by group, joined into schools by ESPN's
   school-level identity (the same `location` and colours across sports; VERIFY that ESPN
   numbers a school the same in football and basketball. If not, join by name and state and
   refuse ambiguous ones, the way `famous/curated.ts` refuses). Write
   `seed/college_schools.json` and `seed/college_teams.json` (generated, then hand-editable
   like `seed/mlb_teams.generated.json`), and `seed/college_aliases.json` for search and
   tickets ("Bama", "the U", "Cuse", "Zags", "Nova", "UNC", "Pitt", "Penn State" versus "Penn").
   Then `team_seasons` from sportsdataverse's per-season conference columns.
5. **Venues.** Collect every venue id seen in 2016-on schedules (football, basketball and
   soccer). Geocode with OpenStreetMap Nominatim at one request a second, cross-checked
   against the city and state ESPN gives (reject a hit more than 30 km away). Zones with
   `seed/scripts/fill_timezones.py`, elevations with `fill_elevations.py`. Shared arenas and
   NFL stadiums used by colleges (Lincoln Financial for Temple, Ford Field for bowls) are
   **the same venue row**, matched by coordinates within 300 m and name, never duplicated.
   Write `seed/college_venues.json`; list the misses in `docs/verification.md`. Geofence:
   football 500 m, arenas 250 m.
6. **Palettes.** `scripts/design/college-palettes.mjs` (or extend
   `seed/scripts/check_team_colors.py`): ESPN primary as the fill, a dark accent and a light
   accent tuned until both pass 4.5:1, white (`ffffff`) or black (`000000`) primaries handled
   by the alternate, near-duplicates within a conference left alone (the wall and the game
   page show two teams, and two maroons is the truth). Write rows to `team_colors` keyed by
   school. Then regenerate the welcome wall fill map (`scripts/design/build-team-fills.mjs`).
7. **The client and the bulk reader** with fixture tests (section 1).
8. **The picker.** It is the one screen every college fan sees first. 365 schools do not fit a
   grid of tiles: a search field on top, conference sections below, and the pros' layout left
   exactly as it is. Typing searches name, short name, aliases and city through one SQL
   function (pgTAP). Picking a school writes the fan's favorites for that school's teams in
   the sports they chose. Walk it on your simulator signed in as a real local user, and save
   screenshots under `docs/evidence/college/picker/`. Follow `docs/subpage-style.md`.
9. **Docs and gate.** STATE.md (a "College" paragraph in section 5: what exists, what A and B
   fill), CLAUDE.md commands, `docs/verification.md`. Full gate, CI green, then tell I it is
   ready to merge.

---

## 3. Traps already known

- **ESPN `nickname` is not our `nickname`.** Map ESPN `location` or `shortDisplayName` to our
  `nickname`, ESPN `displayName` to our `name`. A test asserts "Ohio State", "Ole Miss",
  "UConn", "Miami" and "Miami (OH)" come out right.
- **Two Miamis, two USCs in spirit, two Penns.** Miami (FL) and Miami (OH); USC and South
  Carolina; Penn and Penn State; Saint Mary's and Mount St. Mary's. Aliases must never resolve
  one of them silently; the search returns a choice, as search v2 does for "Giants".
- **A school changes division.** FCS to FBS moves since 2016 (Sam Houston, Jacksonville State,
  James Madison, Kennesaw State and others; VERIFY each year). Division lives in
  `team_seasons`, never on `teams`.
- **The ESPN team lists include Division II and III.** Filter by group per season.
- **Seasons:** `games.season` is the start year for all three (a January bowl and a March
  tournament game belong to the season that started the previous autumn). `season_label` is
  "2025" for football and "2025-26" for basketball.
- **Communities (D7)** are F's to seed: one per school (kind `school`, which exists), one per
  conference, venue communities for FBS stadiums only. Read `docs/COMMUNITIES.md` first, and
  check that `venues.state` is set for every new venue: the `new_state` badge reads it.
