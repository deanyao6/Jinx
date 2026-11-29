# Session I: the integrator

You run alongside sessions A (football) and B (basketball), in `~/Desktop/Jinx-college`
(session F's worktree, which already has `college` checked out; git allows a branch in only
one worktree), on branch `college`. You write almost no feature code. Your job is the one
that saved social v2: **every serious defect that night was invisible to the session that
caused it**, and was found by someone checking from outside. Read `README.md` in this folder,
and the memory note `project-social-v2-parallel-sessions`, before anything else.

---

## 1. While A and B work

- **Check claims against the database, not the report.** When a session says "the backfill
  loaded 1,650 games for 2025", count them yourself. When it says "the policy allows a fan to
  read X", read `pg_policies`. When it says "the function exists", read `pg_proc` with its
  argument types (social v2 revoked a signature that did not exist).
- **Run the whole suite, often.** `npm run db:test` on the shared local database, every few
  commits from either side. A red file belonging to neither session is a seam: find which
  migration did it. Remember that the local database is shared and either session may have
  hand-applied SQL; `select * from supabase_migrations.schema_migrations order by version desc
  limit 10` tells you what has been applied through the proper path.
- **Watch the seams on purpose.** The places A and B both touch: the sport-keyed files listed in
  README section 5, F's registry test, `parse-ticket`, the reaction windows, `VENUE_NOUN`,
  communities, the welcome wall scorer (D8), search (does "duke" find both the men's and
  women's games and say which?). Write a short pgTAP or Jest test for any seam bug you find and
  land it on `college`.
- **Route findings.** One message per finding to the session that owns the code, with the
  evidence (the query and what it returned). Never fix another session's code in its branch.
- **Shape changes to F's tables** go through you: land them on `college`, then tell both
  sessions to rebase.
- **Keep a log** in `docs/prompts/college/LOG.md`: each finding, who fixed it, the commit.

## 2. The merge

When both A and B report ready:

1. Merge `college-football` into `college`, then `college-basketball`. Resolve the sport-keyed
   files by keeping both rows.
2. On the merged tree, the full gate: `npm test`, `npm run typecheck`, `npm run lint`,
   `npm run format:check`, `npm run db:test`, `npm run functions:test`,
   `npm run functions:check`, and **`npx supabase db diff --schema public` empty** (it applies
   every migration to a fresh shadow database in order; it catches migrations that only work
   where they were hand-applied).
3. CI green on `college`. Look at it: `gh run list --branch college`. CI was red on `main` for
   two months in 2026 because nobody did.
4. One real end-to-end action per sport on a simulator, signed in as a real local user: log a
   game, see the stamp, open the game page, Relive it.
5. Update STATE.md (section 3 for what each environment holds, section 5 for what is left),
   `docs/progress.md`, CLAUDE.md (the college paragraph and every new command),
   `docs/deploy.md` (jobs and their runtimes).
6. Tell Dean it is ready for `main`, with the report: what was verified and how, what was not,
   every seam bug found and fixed, and the hosted rollout steps from README section 7, which
   need his go-ahead.
