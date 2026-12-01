/** The Division I soccer teams the foundation seeded (seed/college_teams.json), by ESPN team id. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { CollegeSoccerSport } from '@jinx/core';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

interface SeedTeam {
  sport_id: string;
  provider_team_id: string;
  nickname: string;
  school_key: string;
}

let cache: SeedTeam[] | null = null;
function seedTeams(): SeedTeam[] {
  cache ??= JSON.parse(
    readFileSync(path.join(REPO, 'seed/college_teams.json'), 'utf8'),
  ) as SeedTeam[];
  return cache;
}

/** ESPN team id -> the school's short name, for one sport's Division I teams. */
export function divisionOneTeams(sport: CollegeSoccerSport): Map<string, string> {
  return new Map(
    seedTeams()
      .filter((t) => t.sport_id === sport)
      .map((t) => [t.provider_team_id, t.nickname]),
  );
}
