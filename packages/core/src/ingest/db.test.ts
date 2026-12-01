import { describe, expect, it } from 'vitest';
import { selectAll, type DbBuilder, type MinimalDb } from './db.js';

type Row = Record<string, string | number>;

/**
 * A table that answers each page from a fresh arbitrary order unless the query orders it, which
 * is what Postgres may do for offset pages with no ORDER BY (session I, finding 20).
 */
function fakeDb(rows: Row[], calls: string[][] = [], table = 'games'): MinimalDb {
  let seed = 7;
  const shuffled = () => {
    const out = [...rows];
    for (let i = out.length - 1; i > 0; i--) {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      const j = seed % (i + 1);
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };
  const builder = (filters: ((r: Row) => boolean)[], order: string[]): DbBuilder => {
    const self = {
      select: () => self,
      eq: (c: string, v: unknown) => builder([...filters, (r) => r[c] === v], order),
      order: (c: string) => builder(filters, [...order, c]),
      range: (from: number, to: number) => {
        calls.push(order);
        const absent = order.find((c) => rows.length && !(c in rows[0]!));
        if (absent)
          return Promise.resolve({
            data: null,
            error: { message: `column ${table}.${absent} does not exist` },
          });
        let out = order.length ? [...rows] : shuffled();
        if (order.length)
          out.sort((a, b) => {
            for (const c of order) if (a[c] !== b[c]) return a[c]! < b[c]! ? -1 : 1;
            return 0;
          });
        out = out.filter((r) => filters.every((f) => f(r)));
        return Promise.resolve({ data: out.slice(from, to + 1), error: null });
      },
    };
    return self as unknown as DbBuilder;
  };
  return {
    from: () => ({ select: () => builder([], []) }) as never,
    rpc: () => Promise.resolve({ data: null, error: null }),
  };
}

describe('selectAll', () => {
  const games = Array.from({ length: 2500 }, (_, i) => ({
    id: `g${String(i).padStart(5, '0')}`,
    sport_id: i % 2 ? 'ncaamb' : 'ncaawb',
  }));

  it('returns every row exactly once when the table answers pages in any order', async () => {
    const got = await selectAll<Row>(fakeDb(games), 'games', 'id');
    expect(got).toHaveLength(2500);
    expect(new Set(got.map((r) => r.id)).size).toBe(2500);
  });

  it('orders by id after the filter, so a filtered read is complete too', async () => {
    const calls: string[][] = [];
    const got = await selectAll<Row>(fakeDb(games, calls), 'games', 'id', (q) =>
      q.eq('sport_id', 'ncaamb'),
    );
    expect(new Set(got.map((r) => r.id)).size).toBe(1250);
    expect(calls.every((c) => c.join() === 'id')).toBe(true);
  });

  it('takes a composite key for a table without an id', async () => {
    const pairs = Array.from({ length: 1500 }, (_, i) => ({
      team_id: `t${i % 300}`,
      season: 2000 + Math.floor(i / 300),
    }));
    const calls: string[][] = [];
    const got = await selectAll<Row>(fakeDb(pairs, calls), 'team_seasons', 'team_id, season', {
      order: ['team_id', 'season'],
      pageSize: 400,
    });
    expect(new Set(got.map((r) => `${r.team_id}:${r.season}`)).size).toBe(1500);
    expect(calls).toHaveLength(4);
    expect(calls[0]).toEqual(['team_id', 'season']);
  });

  it('the fake really does lose rows without an order (the bug this guards)', async () => {
    const db = fakeDb(games);
    const seen = new Set<string | number>();
    for (let from = 0; from < 2500; from += 1000) {
      const { data } = await db
        .from('games')
        .select('id')
        .range(from, from + 999);
      for (const r of (data ?? []) as Row[]) seen.add(r.id!);
    }
    expect(seen.size).toBeLessThan(2500);
  });

  it('names the table and the missing key when a table has no id', async () => {
    const pairs = [{ team_id: 't1', season: 2024 }];
    await expect(
      selectAll<Row>(fakeDb(pairs, [], 'team_seasons'), 'team_seasons', 'team_id, season'),
    ).rejects.toThrow(/select team_seasons: no column "id" to page by/);
  });
});
