/**
 * Read-only reachability probe for the college data sources. No database, no secrets.
 * Run from a GitHub runner (college-probe.yml) and from a laptop: every later college job
 * depends on these hosts, and the franchise step died for seven weeks on one a runner could
 * not reach (STATE.md section 3).
 */
const SITE = 'https://site.api.espn.com/apis/site/v2/sports';
const CORE = 'https://sports.core.api.espn.com/v2/sports';
const SDV = 'https://github.com/sportsdataverse/sportsdataverse-data/releases/download';

const checks: Array<{ name: string; url: string; count: (body: unknown) => number }> = [
  {
    name: 'site football FBS scoreboard',
    url: `${SITE}/football/college-football/scoreboard?dates=20261128&groups=80&limit=500`,
    count: (b) => ((b as { events?: unknown[] }).events ?? []).length,
  },
  {
    name: 'site men basketball D-I scoreboard',
    url: `${SITE}/basketball/mens-college-basketball/scoreboard?dates=20261121&groups=50&limit=500`,
    count: (b) => ((b as { events?: unknown[] }).events ?? []).length,
  },
  {
    name: 'site men soccer scoreboard',
    url: `${SITE}/soccer/usa.ncaa.m.1/scoreboard?dates=20261129&limit=500`,
    count: (b) => ((b as { events?: unknown[] }).events ?? []).length,
  },
  {
    name: 'core football FBS conferences 2024',
    url: `${CORE}/football/leagues/college-football/seasons/2024/types/2/groups/80/children?limit=100`,
    count: (b) => (b as { count?: number }).count ?? 0,
  },
];

const binaries: Array<{ name: string; url: string }> = [
  { name: 'sdv cfb_schedules 2024', url: `${SDV}/cfb_schedules/cfb_schedules_2024.csv.gz` },
  { name: 'sdv mbb_groups seasons', url: `${SDV}/mbb_groups/mbb_group_seasons.csv` },
];

let failed = 0;
async function timed(url: string): Promise<{ ms: number; res: Response | null; err?: string }> {
  const t0 = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000), redirect: 'follow' });
    return { ms: Date.now() - t0, res };
  } catch (e) {
    return { ms: Date.now() - t0, res: null, err: (e as Error).message };
  }
}
for (const c of checks) {
  const { ms, res, err } = await timed(c.url);
  if (!res || !res.ok) {
    failed++;
    console.log(JSON.stringify({ name: c.name, ok: false, status: res?.status ?? null, err, ms }));
    continue;
  }
  const n = c.count(await res.json());
  if (n === 0) failed++;
  console.log(JSON.stringify({ name: c.name, ok: n > 0, status: res.status, count: n, ms }));
}
for (const b of binaries) {
  const { ms, res, err } = await timed(b.url);
  const bytes = res?.ok ? (await res.arrayBuffer()).byteLength : 0;
  if (!res?.ok || bytes === 0) failed++;
  console.log(
    JSON.stringify({
      name: b.name,
      ok: !!res?.ok && bytes > 0,
      status: res?.status ?? null,
      bytes,
      err,
      ms,
    }),
  );
}
if (failed) {
  console.error(`${failed} college source(s) unreachable or empty`);
  process.exit(1);
}
