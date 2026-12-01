/**
 * The ESPN college client for soccer (session C), with a disk cache under
 * ingest/.cache/espn-college-soccer (gitignored) that keeps only the fields the soccer pipeline
 * reads. A full day's board is about 1 KB an event after stripping and ten times that before;
 * eleven seasons of two sports are 3,800 boards, so the stripped cache is what fits on this disk.
 * Team logos are never kept (README rule 10), not even in the cache.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EspnCollegeClient,
  isCollegeSoccer,
  type CollegeSoccerSport,
  type ResponseCache,
} from '@jinx/core';

import { diskCache } from '../nba/cache.js';

export const ESPN_SOCCER_CACHE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../.cache/espn-college-soccer',
);

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});
const arr = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const status = (s: unknown) => {
  const o = obj(s);
  return o.type ? { type: o.type, displayClock: o.displayClock, period: o.period } : undefined;
};
const venue = (v: unknown) => {
  const o = obj(v);
  return o.id || o.fullName ? { id: o.id, fullName: o.fullName, address: o.address } : undefined;
};

/** A scoreboard reduced to what parseCollegeSoccerEvent and the venue pass read. */
export function stripBoard(d: unknown): Json {
  return {
    leagues: arr(obj(d).leagues).map((l) => ({ season: l.season })),
    events: arr(obj(d).events).map((e) => ({
      id: e.id,
      date: e.date,
      name: e.name,
      season: e.season,
      status: status(e.status),
      competitions: arr(e.competitions).map((c) => ({
        id: c.id,
        date: c.date,
        neutralSite: c.neutralSite,
        attendance: c.attendance,
        notes: c.notes,
        status: status(c.status),
        venue: venue(c.venue),
        competitors: arr(c.competitors).map((t) => {
          const team = obj(t.team);
          return {
            id: t.id,
            homeAway: t.homeAway,
            score: t.score,
            shootoutScore: t.shootoutScore,
            winner: t.winner,
            curatedRank: t.curatedRank,
            team: {
              id: team.id,
              location: team.location,
              name: team.name,
              abbreviation: team.abbreviation,
              displayName: team.displayName,
              shortDisplayName: team.shortDisplayName,
            },
          };
        }),
      })),
    })),
  };
}

/** A match summary reduced to its venue and its header (status and scores). */
export function stripSummary(d: unknown): Json {
  const info = obj(obj(d).gameInfo);
  return {
    gameInfo: { venue: venue(info.venue) ?? null, attendance: info.attendance ?? null },
    header: {
      competitions: arr(obj(obj(d).header).competitions).map((c) => ({
        date: c.date,
        neutralSite: c.neutralSite,
        status: c.status,
        competitors: arr(c.competitors).map((t) => ({
          homeAway: t.homeAway,
          id: t.id,
          score: t.score,
          shootoutScore: t.shootoutScore,
          winner: t.winner,
        })),
      })),
    },
  };
}

/** Strips each response on the way into the cache; what comes out is what went in. */
export function strippingCache(inner: ResponseCache): ResponseCache {
  return {
    get: (key) => inner.get(key),
    async set(key, value) {
      const entry = JSON.parse(value) as { at: number; data: unknown };
      const data = /\/scoreboard\?/.test(key)
        ? stripBoard(entry.data)
        : /\/summary\?/.test(key)
          ? stripSummary(entry.data)
          : entry.data;
      await inner.set(key, JSON.stringify({ at: entry.at, data }));
    },
  };
}

export function espnSoccer(intervalMs = 250): EspnCollegeClient {
  return new EspnCollegeClient({
    cache: strippingCache(diskCache(ESPN_SOCCER_CACHE)),
    intervalMs,
  });
}

export function soccerSport(value: string | undefined): CollegeSoccerSport {
  if (!value || !isCollegeSoccer(value)) throw new Error('--sport must be ncaams or ncaaws');
  return value;
}
