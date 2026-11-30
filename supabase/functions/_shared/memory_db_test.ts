import { assertEquals } from 'jsr:@std/assert@1';

import { memoryDb } from './memory_db.ts';

Deno.test(
  'memoryDb like() matches as SQL LIKE does: % any run, _ one character, the rest literal',
  async () => {
    const db = memoryDb({
      venues: [
        { id: 1, key: 'college-ohio-stadium' },
        { id: 2, key: 'college-a.b' },
        { id: 3, key: 'mlb-wrigley-field' },
        { id: 4, key: 'collegeXa' },
      ],
    });
    const keys = async (pattern: string) =>
      ((await db.from('venues').select('id, key').like('key', pattern)).data ?? []).map(
        (r) => (r as { key: string }).key,
      );
    assertEquals(await keys('college-%'), ['college-ohio-stadium', 'college-a.b']);
    assertEquals(await keys('college-a_b'), ['college-a.b']);
    assertEquals(await keys('college-a.%'), ['college-a.b']);
    assertEquals(await keys('%field'), ['mlb-wrigley-field']);
  },
);
