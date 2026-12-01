/**
 * Legal and attribution copy shown in the About screens. Source of truth: docs/attribution.md,
 * docs/terms.md and docs/privacy.md, which hold the same text (a test keeps the in-app terms and
 * privacy identical to the docs). Markdown-lite: paragraphs, "- " bullets, "1. " numbered items,
 * **bold** lead-ins, _italic_ lines.
 */
export const ATTRIBUTION_MD = `# Data attribution

**MLB game data** is retrieved from the MLB Stats API (statsapi.mlb.com) and is the property of MLB Advanced Media, L.P. Used for personal, non-commercial purposes. Jinx is not affiliated with, endorsed by, or sponsored by Major League Baseball or any of its clubs.

**NFL game data** comes from nflverse (github.com/nflverse), licensed under Creative Commons Attribution 4.0 (CC-BY-4.0). Jinx is not affiliated with, endorsed by, or sponsored by the National Football League or any of its clubs.

**NBA game data** is retrieved from NBA.com's public data feeds and is the property of NBA Media Ventures, LLC. Used for personal, non-commercial purposes. Jinx is not affiliated with, endorsed by, or sponsored by the National Basketball Association or any of its teams.

**ESPN** supplies NBA historical schedules and venues, in-game win probability, MLS schedules, results and venues, and live NFL scores. ESPN is a trademark of ESPN, Inc. Used for personal, non-commercial purposes. Jinx is not affiliated with, endorsed by, or sponsored by ESPN.

**College football game data** comes from two sources. Schedules, results, rankings and attendance come from sportsdataverse-data (github.com/sportsdataverse/sportsdataverse-data), licensed under the MIT License. Scores for the current season, game detail, in-game win probability, rosters and live state come from ESPN's college football services. Jinx is not affiliated with, endorsed by, or sponsored by any college, university, conference, bowl game or collegiate athletic association. Schools, conferences and bowls appear by name as plain text for identification only; no logos, wordmarks or other marks are used.

**MLS game data** comes from ESPN's soccer scoreboard service. Jinx is not affiliated with, endorsed by, or sponsored by Major League Soccer or any of its clubs.

Team and league names appear as plain text for identification only. No logos, wordmarks, or other marks are used. Team colors are the clubs' published colors, adjusted for contrast.

Venue coordinates are compiled from public sources: OpenStreetMap (© OpenStreetMap contributors, Open Database License, via Nominatim) and Wikipedia. Elevations are from the USGS 3D Elevation Program, Natural Resources Canada's Canadian Digital Elevation Model and Open-Elevation. Timezones are resolved from OpenStreetMap boundaries through timezonefinder.

**Archivo** is copyright 2020 The Archivo Project Authors, licensed under the SIL Open Font License, Version 1.1.
`;

export const TERMS_MD = `# Terms of use

_Last updated 2026-11-29._

By using Jinx you agree to these terms.

1. You must be 13 or older.
2. Log games you actually attended. Records are for fun; there is no wagering, prizes, or money involved.
3. Be decent: no harassment, impersonation, or offensive names. We may remove content or accounts that break this (see the moderation policy).
4. You are responsible for the posts, photos and comments you share. Share only photos you have the right to share, and do not post people who do not want to be posted.
5. Do not upload tickets that are not yours. Ticket images are private to you and deleted after processing.
6. The service is provided as-is, without warranty. Game data may contain errors; we correct what we can.
7. We may change or discontinue features. You can delete your account at any time.
8. Team and league names are used descriptively. Jinx is not affiliated with or endorsed by any team or league.
`;

export const PRIVACY_MD = `# Privacy policy

_Last updated 2026-11-29._

Jinx is a passport for sports fans. This policy explains what we collect and why.

**What we collect**
- Account: your email address (or Apple ID relay address), handle, display name, optional home city, an optional profile photo (shown to signed-in users, and hidden from anyone you block or who blocks you), birth date (used only to confirm you are 13 or older).
- Games you log: the games, venues, seats and notes you enter, companions you tag, teams you follow, your four favorite games, goals and lists you create. A friend you tag who has an account is asked before the game is added to their passport.
- Posts: the posts about your games (a caption and any photos you add), and the kudos and comments you leave on other people's posts. With auto-post on, a post about a game you logged goes up 30 minutes after it ends, and you have 15 minutes to edit or cancel it. You can turn auto-post off.
- Reactions: when you react at a game, the photos you take with the back and front cameras. They are stored privately and shown only to the audience you pick (your followers, or only you), and you can delete them.
- Contacts, only if you allow it: your phone scrambles each contact's email addresses and phone numbers (a one-way hash, with a code we provide) and sends only the scrambled values. We compare them with the same scrambling of Jinx members' sign-in email and phone, tell your phone which ones match, and keep nothing: not the scrambled values and not the matches. Names and the rest of your address book never leave your phone. You can stop others finding you this way in Privacy.
- Check-ins: when you tap Check in, your device sends only the distance and accuracy relative to the venue. We never receive or store your coordinates. A check-in stays open until the game ends or you leave; mutual friends at the same game can see that you are there, which you can turn off in Privacy.
- Communities and leaderboards: the communities you join, and your verified game counts, which appear on the leaderboards of communities you belong to.
- Badges and streaks: computed from the games you log.
- Ticket imports: screenshots, PDFs, or forwarded emails you choose to import. Files are stored privately, sent to an AI model to read the ticket fields, and deleted 7 days after the import is resolved. Extracted fields (teams, date, seat) are kept.
- Device: a push notification token if you enable notifications, and crash reports.

**How we use it**: to compute your records, stamps, moments, badges and other passport features; to show your activity to people you allow; to send the notifications you turn on.

**Sharing**: profiles are public by default and can be made private. Seat details are hidden unless you opt in. We do not sell data. Service providers: Supabase (hosting and database), Anthropic (ticket reading and game previews), Resend (sign-in codes), Cloudflare (inbound email), Expo (push notifications), Sentry (crash reports), Apple (sign-in).

**Your controls**: export everything from Settings as JSON, delete your account from Settings (removes all data and files), block, mute and report users, choose who sees your posts and reactions, and turn auto-post, reaction prompts, check-in visibility and contact matching off.

**Data sources**: game data comes from MLB Advanced Media, nflverse (CC-BY-4.0), NBA.com's public feeds and ESPN. Jinx is not affiliated with MLB, the NFL, the NBA, MLS or ESPN.

**Contact**: support email on the About screen.
`;
