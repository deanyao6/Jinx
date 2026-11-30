/** App-wide constants. */
export const APP_NAME = 'Jinx';

/**
 * Where fans write to (About > Contact support). The domain is Jinx's own (`jinxsports.fans`,
 * STATE.md section 5); receiving mail at it needs Cloudflare Email Routing set up once.
 */
export const SUPPORT_EMAIL = 'support@jinxsports.fans';

/**
 * Where a friend gets the app: the App Store page once there is one, or a public TestFlight link
 * before that. Set per build in the EAS environment (`EXPO_PUBLIC_APP_DOWNLOAD_URL`), so the link
 * changes without a code change. Unset, an invite says what Jinx is and carries no link, rather
 * than a placeholder.
 */
export const APP_DOWNLOAD_URL = (process.env.EXPO_PUBLIC_APP_DOWNLOAD_URL ?? '').trim();
