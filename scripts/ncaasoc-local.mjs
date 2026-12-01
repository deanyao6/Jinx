/** Run college soccer ingestion (ingest/src/ncaasoc/backfill.ts, or the script named by --script, e.g. ingest/src/elo/run.ts) against this project's LOCAL database, without printing its keys. */
import { execFileSync, spawnSync } from 'node:child_process';
const status = JSON.parse(
  execFileSync('node_modules/.bin/supabase', ['status', '-o', 'json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }),
);
const url = new URL(status.API_URL);
if (!['127.0.0.1', 'localhost'].includes(url.hostname))
  throw new Error('Refusing non-local Supabase');
const argv = process.argv.slice(2);
const at = argv.indexOf('--script');
const script = at >= 0 ? argv[at + 1] : 'ingest/src/ncaasoc/backfill.ts';
const args = at >= 0 ? [...argv.slice(0, at), ...argv.slice(at + 2)] : argv;
const result = spawnSync(process.execPath, ['--import', 'tsx', script, ...args], {
  stdio: 'inherit',
  env: {
    ...process.env,
    SUPABASE_URL: status.API_URL,
    SUPABASE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY,
    SUPABASE_DB_URL: status.DB_URL,
  },
});
process.exitCode = result.status ?? 1;
