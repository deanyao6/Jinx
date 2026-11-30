import { Share } from 'react-native';

import { APP_DOWNLOAD_URL } from '@/lib/app';

/** Deep link scheme from app.json (`scheme`). */
export const APP_SCHEME = 'jinx';

export function inviteUrl(token: string): string {
  return `${APP_SCHEME}://invite/${encodeURIComponent(token)}`;
}

export function inviteMessage(personName: string, token: string): string {
  return `I tagged you as “${personName}” on my Jinx passport. Open this link in the app to link up: ${inviteUrl(token)}`;
}

/** The share sheet text for "Invite a friend": the link when the build has one (lib/app.ts). */
export function appDownloadText(url: string = APP_DOWNLOAD_URL): string {
  const pitch = 'Join me on Jinx, a passport for the games we go to.';
  return url ? `${pitch} ${url}` : pitch;
}

export async function shareInvite(personName: string, token: string): Promise<void> {
  await Share.share({ message: inviteMessage(personName, token), url: inviteUrl(token) });
}

export async function shareAppLink(): Promise<void> {
  await Share.share({ message: appDownloadText() });
}
