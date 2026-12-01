/**
 * ESPN's college APIs, keyless (docs/verification.md, "College data sources", 2026-11-29).
 *
 *   site  https://site.api.espn.com/apis/site/v2/sports/{site}/   scoreboard, summary, teams
 *   core  https://sports.core.api.espn.com/v2/sports/{core}/      conferences and members per season
 *
 * Rules the API taught us, each enforced here so no caller can forget them:
 *   - `groups` is not optional for basketball (without it the board is a featured subset) and
 *     selects FBS (80) or FCS (81) for football; a game between the two is under both, so the
 *     board is deduped by event id. Soccer takes no `groups` (50 answers nothing).
 *   - `limit=500` always.
 *   - soccer refuses date ranges (400): one day per request, for every sport, to keep one shape.
 *   - ESPN's basketball `season.year` is the end year; ours is the start year for every sport.
 *
 * Server-only: throttled, bounded retries with backoff, and an optional cache (the ingest side
 * passes a disk cache under ingest/.cache/espn-college/). No I/O beyond `fetch`.
 */
import type { CollegeSport } from '../types.js';
import type { ResponseCache } from './nbaClient.js';

export const ESPN_SITE = 'https://site.api.espn.com/apis/site/v2/sports/';
export const ESPN_CORE = 'https://sports.core.api.espn.com/v2/sports/';

export type DivisionLevel = 'fbs' | 'fcs' | 'd1';

export interface CollegeLeague {
  /** Path under the site API. */
  site: string;
  /** Path under the core API (`{sport}/leagues/{league}`). */
  core: string;
  /** Scoreboard groups and the division each means. Empty: the board takes no groups. */
  groups: ReadonlyArray<{ id: string; level: DivisionLevel }>;
  /** Whether ESPN's `season.year` is the start or the end year of our season. */
  espnSeasonYear: 'start' | 'end';
}

export const COLLEGE_LEAGUES: Readonly<Record<CollegeSport, CollegeLeague>> = {
  ncaaf: {
    site: 'football/college-football',
    core: 'football/leagues/college-football',
    groups: [
      { id: '80', level: 'fbs' },
      { id: '81', level: 'fcs' },
    ],
    espnSeasonYear: 'start',
  },
  ncaamb: {
    site: 'basketball/mens-college-basketball',
    core: 'basketball/leagues/mens-college-basketball',
    groups: [{ id: '50', level: 'd1' }],
    espnSeasonYear: 'end',
  },
  ncaawb: {
    site: 'basketball/womens-college-basketball',
    core: 'basketball/leagues/womens-college-basketball',
    groups: [{ id: '50', level: 'd1' }],
    espnSeasonYear: 'end',
  },
  ncaams: {
    site: 'soccer/usa.ncaa.m.1',
    core: 'soccer/leagues/usa.ncaa.m.1',
    groups: [],
    espnSeasonYear: 'start',
  },
  ncaaws: {
    site: 'soccer/usa.ncaa.w.1',
    core: 'soccer/leagues/usa.ncaa.w.1',
    groups: [],
    espnSeasonYear: 'start',
  },
};

/** Our season (the start year) from ESPN's `season.year`. */
export function seasonFromEspn(sport: CollegeSport, espnYear: number): number {
  return COLLEGE_LEAGUES[sport].espnSeasonYear === 'end' ? espnYear - 1 : espnYear;
}

/** ESPN's `season.year` for our season. */
export function espnSeasonYear(sport: CollegeSport, season: number): number {
  return COLLEGE_LEAGUES[sport].espnSeasonYear === 'end' ? season + 1 : season;
}

/** The last path number of a core `$ref` URL (`.../teams/194?lang=en` -> "194"). */
export function refId(ref: string | undefined | null): string | null {
  const m = /\/(\d+)(?:\?|$)/.exec(ref ?? '');
  return m ? m[1]! : null;
}

/**
 * The school a soccer team belongs to. ESPN numbers soccer teams apart from football and
 * basketball, but a team's default logo URL carries the school's id
 * (`.../teamlogos/ncaa/500/194.png`), sometimes with a women's-mark suffix (Tennessee women's
 * soccer is `2633_ncw.png`, the Lady Vols mark). We read the number and never keep the URL.
 */
export function schoolIdFromLogo(
  logos: ReadonlyArray<{ href?: string }> | undefined,
): string | null {
  for (const l of logos ?? []) {
    const m = /\/teamlogos\/ncaa\/500\/(\d+)(?:_[a-z]+)?\.png/.exec(l.href ?? '');
    if (m) return m[1]!;
  }
  return null;
}

// ---- response shapes (only the fields we read) ------------------------------------------------

export interface CollegeEspnTeam {
  id: string;
  location?: string;
  name?: string;
  nickname?: string;
  abbreviation?: string;
  displayName?: string;
  shortDisplayName?: string;
  color?: string;
  alternateColor?: string;
  isActive?: boolean;
  logos?: Array<{ href?: string }>;
}

export interface CollegeEspnCompetitor {
  id: string;
  homeAway: 'home' | 'away';
  score?: string;
  winner?: boolean;
  team: CollegeEspnTeam & { conferenceId?: string };
  curatedRank?: { current?: number };
}

export interface CollegeEspnEvent {
  id: string;
  date: string;
  name?: string;
  season?: { year: number; type: number; slug?: string };
  status?: { type?: { name?: string; state?: string; completed?: boolean; detail?: string } };
  competitions: Array<{
    id?: string;
    neutralSite?: boolean | null;
    conferenceCompetition?: boolean;
    attendance?: number;
    type?: { abbreviation?: string };
    notes?: Array<{ headline?: string }>;
    venue?: {
      id?: string;
      fullName?: string;
      address?: { city?: string; state?: string; zipCode?: string; country?: string };
    };
    competitors: CollegeEspnCompetitor[];
  }>;
}

export interface CollegeEspnScoreboard {
  events: CollegeEspnEvent[];
}

export interface CoreGroup {
  id: string;
  name: string;
  shortName?: string;
  abbreviation?: string;
  isConference?: boolean;
  parent?: { $ref: string };
  children?: { $ref: string };
  teams?: { $ref: string };
}

/** One conference's membership in one season, read from the core API. */
export interface ConferenceSeason {
  groupId: string;
  name: string;
  shortName: string;
  abbreviation: string | null;
  level: DivisionLevel;
  teamIds: string[];
  /** Football conferences split into divisions some years: team id -> division name. */
  divisions: Record<string, string>;
}

interface Page<T> {
  count: number;
  pageIndex: number;
  pageCount: number;
  items: T[];
}

// ---- the client ---------------------------------------------------------------------------------

export class EspnHttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(`ESPN college HTTP ${status}: ${url}`);
  }
}

export interface EspnCollegeOptions {
  cache?: ResponseCache;
  fetchImpl?: typeof fetch;
  /** Minimum milliseconds between requests (default 250). */
  intervalMs?: number;
  /** Backoff base for 429 and 5xx (default 1000; doubled per attempt). */
  backoffMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const DAY = 86_400_000;

export class EspnCollegeClient {
  private lastRequest = 0;
  requests = 0;

  constructor(private readonly options: EspnCollegeOptions = {}) {}

  private sleep(ms: number) {
    return (this.options.sleep ?? ((t) => new Promise<void>((r) => setTimeout(r, t))))(ms);
  }

  /**
   * GET one URL as JSON. `ttlMs` 0 never caches; Infinity keeps forever (a finished season's
   * conference membership does not change). The cache key is the URL without its host.
   */
  async getJson<T>(url: string, ttlMs = 0): Promise<T> {
    const now = this.options.now ?? Date.now;
    const https = url.replace(/^http:/, 'https:');
    const key = https.replace(/^https:\/\/[^/]+\/(apis\/site\/v2\/sports\/|v2\/sports\/)?/, '');
    if (ttlMs && this.options.cache) {
      const hit = await this.options.cache.get(key);
      if (hit) {
        const entry = JSON.parse(hit) as { at: number; data: T };
        if (now() - entry.at < ttlMs) return entry.data;
      }
    }
    const backoff = this.options.backoffMs ?? 1000;
    for (let attempt = 0; ; attempt++) {
      const wait = Math.max(0, (this.options.intervalMs ?? 250) - (now() - this.lastRequest));
      if (wait) await this.sleep(wait);
      this.lastRequest = now();
      this.requests++;
      let res: Response;
      try {
        res = await (this.options.fetchImpl ?? fetch)(https, {
          signal: AbortSignal.timeout(20_000),
        });
      } catch (e) {
        if (attempt < 3) {
          await this.sleep(backoff * 2 ** attempt);
          continue;
        }
        throw e;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        await this.sleep(backoff * 2 ** attempt);
        continue;
      }
      if (!res.ok) throw new EspnHttpError(res.status, https);
      const data = (await res.json()) as T;
      if (ttlMs && this.options.cache)
        await this.options.cache.set(key, JSON.stringify({ at: now(), data }));
      return data;
    }
  }

  /**
   * One day's board (YYYYMMDD), every group the sport has, deduped by event id. A finished day
   * can be cached for long; today's must not be.
   */
  async scoreboard(sport: CollegeSport, date: string, ttlMs = 0): Promise<CollegeEspnScoreboard> {
    if (!/^\d{8}$/.test(date)) throw new Error(`One day at a time (YYYYMMDD), not "${date}"`);
    const league = COLLEGE_LEAGUES[sport];
    const groups = league.groups.length ? league.groups.map((g) => g.id) : [null];
    const seen = new Map<string, CollegeEspnEvent>();
    for (const g of groups) {
      const url = `${ESPN_SITE}${league.site}/scoreboard?dates=${date}${g ? `&groups=${g}` : ''}&limit=500`;
      const board = await this.getJson<CollegeEspnScoreboard>(url, ttlMs);
      if (!Array.isArray(board.events)) throw new Error(`Scoreboard without events: ${url}`);
      if (board.events.length >= 500) throw new Error(`Scoreboard hit the 500 limit: ${url}`);
      for (const e of board.events) if (!seen.has(e.id)) seen.set(e.id, e);
    }
    return { events: [...seen.values()] };
  }

  async summary<T = unknown>(sport: CollegeSport, eventId: string, ttlMs = 0): Promise<T> {
    if (!/^\d+$/.test(eventId)) throw new Error(`Bad ESPN event id "${eventId}"`);
    return this.getJson<T>(
      `${ESPN_SITE}${COLLEGE_LEAGUES[sport].site}/summary?event=${eventId}`,
      ttlMs,
    );
  }

  /** ESPN's whole team list for a sport. It includes Division II and III: filter by group. */
  async teams(sport: CollegeSport, ttlMs = DAY): Promise<CollegeEspnTeam[]> {
    const d = await this.getJson<{
      sports?: Array<{ leagues?: Array<{ teams?: Array<{ team: CollegeEspnTeam }> }> }>;
    }>(`${ESPN_SITE}${COLLEGE_LEAGUES[sport].site}/teams?limit=1000`, ttlMs);
    const teams = d.sports?.[0]?.leagues?.[0]?.teams?.map((t) => t.team) ?? [];
    if (!teams.length) throw new Error(`Empty team list for ${sport}`);
    return teams;
  }

  /** Every page of a core collection, as `$ref` URLs. */
  async coreRefs(url: string, ttlMs: number): Promise<string[]> {
    const out: string[] = [];
    for (let page = 1; ; page++) {
      const sep = url.includes('?') ? '&' : '?';
      const d = await this.getJson<Page<{ $ref: string }>>(
        `${url}${sep}limit=200&page=${page}`,
        ttlMs,
      );
      out.push(...(d.items ?? []).map((i) => i.$ref));
      if (!d.pageCount || page >= d.pageCount) return out;
    }
  }

  /**
   * Conference membership for one of our seasons: every conference under each division group,
   * its teams, and (football) its divisions. Past seasons are cached forever, the current one a day.
   */
  async conferences(
    sport: CollegeSport,
    season: number,
    current = false,
  ): Promise<ConferenceSeason[]> {
    const league = COLLEGE_LEAGUES[sport];
    if (!league.groups.length) return [];
    const ttl = current ? DAY : Number.POSITIVE_INFINITY;
    const year = espnSeasonYear(sport, season);
    const out: ConferenceSeason[] = [];
    for (const parent of league.groups) {
      const base = `${ESPN_CORE}${league.core}/seasons/${year}/types/2/groups/${parent.id}/children`;
      for (const ref of await this.coreRefs(base, ttl)) {
        const g = await this.getJson<CoreGroup>(ref, ttl);
        const teamIds = g.teams
          ? (await this.coreRefs(g.teams.$ref, ttl)).map(refId).filter((x): x is string => !!x)
          : [];
        const divisions: Record<string, string> = {};
        if (g.children) {
          for (const childRef of await this.coreRefs(g.children.$ref, ttl)) {
            const child = await this.getJson<CoreGroup>(childRef, ttl);
            if (!child.teams) continue;
            for (const id of (await this.coreRefs(child.teams.$ref, ttl)).map(refId))
              if (id) divisions[id] = child.shortName || child.name;
          }
        }
        out.push({
          groupId: g.id,
          name: g.name,
          shortName: g.shortName || g.name,
          abbreviation: g.abbreviation ?? null,
          level: parent.level,
          teamIds,
          divisions,
        });
      }
    }
    return out;
  }
}
