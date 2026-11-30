import { appDownloadText, inviteUrl } from '../invite';

describe('invite text', () => {
  it('carries the download link when the build has one', () => {
    expect(appDownloadText('https://testflight.apple.com/join/abc')).toBe(
      'Join me on Jinx, a passport for the games we go to. https://testflight.apple.com/join/abc',
    );
  });

  it('has no link and no placeholder when the build has none', () => {
    const text = appDownloadText('');
    expect(text).toBe('Join me on Jinx, a passport for the games we go to.');
    expect(text).not.toMatch(/coming soon|example\.com|http/i);
  });

  it('builds the link-up link from the token', () => {
    expect(inviteUrl('a b')).toBe('jinx://invite/a%20b');
  });
});
