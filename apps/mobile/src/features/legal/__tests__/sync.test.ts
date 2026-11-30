import { ATTRIBUTION_MD, PRIVACY_MD, TERMS_MD } from '../text';

// The mobile tsconfig carries no node types (see features/games/__tests__/copy.test.ts).
declare const __dirname: string;
declare function require(id: string): unknown;
const { readFileSync } = require('node:fs') as { readFileSync: (p: string, enc: string) => string };
const { join } = require('node:path') as { join: (...parts: string[]) => string };

const docs = join(__dirname, '../../../../../../docs');
const read = (name: string) => readFileSync(join(docs, name), 'utf8');

describe('legal copy', () => {
  it('the in-app terms and privacy policy are the docs, word for word', () => {
    expect(TERMS_MD).toBe(read('terms.md'));
    expect(PRIVACY_MD).toBe(read('privacy.md'));
  });

  it('the in-app attribution is the shown part of docs/attribution.md', () => {
    const shown = ATTRIBUTION_MD.split('\n').slice(1).join('\n');
    expect(read('attribution.md')).toContain(shown.trim());
  });

  it.each([
    ['terms', TERMS_MD],
    ['privacy', PRIVACY_MD],
    ['attribution', ATTRIBUTION_MD],
  ])('%s carries no draft marker or placeholder', (_name, text) => {
    expect(text).not.toMatch(/\(draft\)|replace jinx|placeholder|example\.com|lorem/i);
  });

  it('credits every league the app shows', () => {
    for (const source of ['MLB', 'nflverse', 'NBA', 'ESPN', 'MLS'])
      expect(ATTRIBUTION_MD).toContain(source);
  });
});
