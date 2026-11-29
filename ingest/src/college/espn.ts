/** The ESPN college client with its disk cache under ingest/.cache/espn-college (gitignored). */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EspnCollegeClient } from '@jinx/core';

import { diskCache } from '../nba/cache.js';

export const ESPN_COLLEGE_CACHE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../.cache/espn-college',
);

export function espnCollege(intervalMs = 250): EspnCollegeClient {
  return new EspnCollegeClient({ cache: diskCache(ESPN_COLLEGE_CACHE), intervalMs });
}
