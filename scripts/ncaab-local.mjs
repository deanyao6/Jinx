/**
 * College basketball history into this project's LOCAL database, one season at a time, stopping
 * before a season that would start past the size cap (README section 6: the whole college load
 * stays under 400 MB). Keys are read from `supabase status` and never printed.
 *
 *   node scripts/ncaab-local.mjs --from 2005 --to 2026 --max-mb 400 [--sport ncaamb] [--force]
 */
import { execFileSync, spawnSync } from 'node:child_process';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const status = JSON.parse(
  execFileSync('node_modules/.bin/supabase', ['status', '-o', 'json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }),
);
const url = new URL(status.API_URL);
if (!['127.0.0.1', 'localhost'].includes(url.hostname))
  throw new Error('Refusing non-local Supabase');
const dbUrl = new URL(status.DB_URL);
if (!['127.0.0.1', 'localhost'].includes(dbUrl.hostname)) throw new Error('Refusing non-local DB');

const sizeMb = () =>
  Number(
    execFileSync(
      'docker',
      [
        'exec',
        'supabase_db_name_tbd' /* config.toml's project_id, kept on purpose (CLAUDE.md) */,
        'psql',
        '-U',
        'postgres',
        '-tAc',
        "select pg_database_size('postgres') / 1048576",
      ],
      { encoding: 'utf8' },
    ).trim(),
  );

const from = Number(arg('from', '2005'));
const to = Number(
  arg('to', String(new Date().getUTCFullYear() - (new Date().getUTCMonth() < 6 ? 1 : 0))),
);
const max = Number(arg('max-mb', '400'));
const sports = arg('sport', null) ? [arg('sport', null)] : ['ncaamb', 'ncaawb'];
const passthrough = process.argv.includes('--force') ? ['--force'] : [];

console.log(`database: ${sizeMb()} MB before`);
// Newest first: when the cap stops the load, what is missing is the oldest history.
for (let year = to; year >= from; year--) {
  for (const sport of sports) {
    const before = sizeMb();
    if (before >= max) {
      console.log(`stopping before ${sport} ${year}: ${before} MB is at the ${max} MB cap`);
      process.exit(2);
    }
    const r = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'ingest/src/ncaab/backfill.ts',
        '--sport',
        sport,
        '--from',
        String(year),
        '--to',
        String(year),
        ...passthrough,
      ],
      {
        stdio: 'inherit',
        env: {
          ...process.env,
          SUPABASE_URL: status.API_URL,
          SUPABASE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY,
        },
      },
    );
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
}
console.log(`database: ${sizeMb()} MB after`);
