/**
 * Naming a college basketball game's event and round, from ESPN's `tournamentId` and
 * `notes[0].headline` (verified 2026-11-29 against the 2016, 2025 and 2025-26 scoreboards):
 *
 *   22  the national tournament, both genders ("Men's Basketball Championship - West Region -
 *       Elite 8", "NCAA Women's Championship - Regional 4 in Spokane - 1st Round",
 *       "... - Final Four", "... - National Championship"; UPPERCASE in 2016)
 *   21  NIT ("NIT - 1st Round"), 37 Women's NIT, 62 WBIT ("WBIT Championship Game"),
 *   161 College Basketball Crown
 *   each conference tournament has its own id ("SEC Tournament - Quarterfinal"), and many
 *   November events have none ("Players Era Festival", "Baha Mar Championship - Championship").
 *
 * `postseasonRound` is a stable slug that goals read ("a Final Four game"); `postseasonNote`
 * is what a person reads. Neither is ever parsed back out of the other.
 */

export const NCAAB_ROUNDS = [
  'first_four',
  'first_round',
  'second_round',
  'sweet_16',
  'elite_8',
  'final_four',
  'national_championship',
  'nit',
  'womens_nit',
  'wbit',
  'crown',
  'conference_tournament',
  'conference_championship',
  'early_season_event',
] as const;
export type NcaabRound = (typeof NCAAB_ROUNDS)[number];

/** The national tournament's rounds, in order; a game here is "the tournament". */
export const NATIONAL_TOURNAMENT_ROUNDS: readonly NcaabRound[] = [
  'first_four',
  'first_round',
  'second_round',
  'sweet_16',
  'elite_8',
  'final_four',
  'national_championship',
];

const TOURNAMENT_ID = {
  national: '22',
  nit: '21',
  womensNit: '37',
  wbit: '62',
  crown: '161',
} as const;

const NATIONAL_ROUND: ReadonlyArray<[RegExp, NcaabRound, string]> = [
  [/first four/i, 'first_four', 'First Four'],
  [/\b(1st|first) round\b/i, 'first_round', 'First round'],
  [/\b(2nd|second) round\b/i, 'second_round', 'Second round'],
  [/sweet (16|sixteen)/i, 'sweet_16', 'Sweet 16'],
  [/elite (8|eight)/i, 'elite_8', 'Elite 8'],
  [/final four/i, 'final_four', 'Final Four'],
  [/national championship/i, 'national_championship', 'National championship'],
];

export interface NcaabPostseason {
  postseasonRound: NcaabRound | null;
  postseasonNote: string | null;
}

/** Initialisms a shouted headline keeps in capitals. */
const INITIALISMS = new Set([
  'NCAA',
  'NIT',
  'WBIT',
  'ACC',
  'SEC',
  'WCC',
  'CAA',
  'SWAC',
  'MEAC',
  'MAAC',
  'WAC',
  'OVC',
  'ASUN',
  'CUSA',
  'MAC',
  'AAC',
  'NEC',
  'UMBC',
  'UCLA',
  'USC',
  'TCU',
  'SMU',
  'BYU',
  'UCF',
  'VCU',
]);

/**
 * "MEN'S BASKETBALL CHAMPIONSHIP - EAST REGION - 1st ROUND" (2016 and 2018 headlines) to
 * "Men's Basketball Championship - East Region - 1st Round". A headline is shouted when two
 * or more of its words of four letters or more are in capitals; a normal one is left alone,
 * so "SEC Tournament" keeps its initialism.
 */
export function unshout(text: string): string {
  const words = text.split(/(\s+|-)/);
  const loud = words.filter((w) => /^[A-Z'’]{4,}$/.test(w) && !INITIALISMS.has(w)).length;
  if (loud < 2) return text;
  return words
    .map((w) => {
      if (!/^[A-Z'’.]+$/.test(w) || INITIALISMS.has(w)) return w;
      return w.charAt(0) + w.slice(1).toLowerCase();
    })
    .join('');
}

function lastSegment(headline: string): string {
  const parts = headline.split(' - ');
  return parts[parts.length - 1]!.trim();
}

/**
 * The round and the note. The national tournament is the tournament id, not the words, so
 * a conference "Championship" never reads as the national one.
 */
export function ncaabPostseason(input: {
  tournamentId?: string | number | null;
  headline?: string | null;
  /** ESPN's competition type: "TRNMNT" for any bracketed event, "STD" otherwise. */
  typeAbbreviation?: string | null;
  /** ESPN's season type: 3 is the postseason (NCAA, NIT, WBIT, Crown). */
  seasonType?: number | null;
  /** Month of the game in Eastern time, 1-12. */
  month: number;
  /**
   * Conference names, short names and abbreviations (seed/college_conferences.json). A
   * headline that names one and says "Tournament" or "Championship" is that conference's
   * tournament in any month; otherwise the month decides.
   */
  conferenceNames?: readonly string[];
}): NcaabPostseason {
  const tid = input.tournamentId == null ? null : String(input.tournamentId);
  const headline = input.headline ? unshout(input.headline.trim()) : null;
  if (!headline && tid == null) return { postseasonRound: null, postseasonNote: null };
  const round = headline ? lastSegment(headline) : null;

  if (tid === TOURNAMENT_ID.national) {
    const hit = NATIONAL_ROUND.find(([re]) => headline != null && re.test(headline));
    if (hit) {
      const region = headline?.split(' - ').find((s) => /region|regional/i.test(s)) ?? null;
      const where = region && hit[1] !== 'final_four' && hit[1] !== 'national_championship';
      return {
        postseasonRound: hit[1],
        postseasonNote: `NCAA Tournament, ${hit[2]}${where ? `, ${region}` : ''}`,
      };
    }
    return { postseasonRound: null, postseasonNote: headline ?? 'NCAA Tournament' };
  }
  const named: Partial<Record<string, [NcaabRound, string]>> = {
    [TOURNAMENT_ID.nit]: ['nit', 'NIT'],
    [TOURNAMENT_ID.womensNit]: ['womens_nit', "Women's NIT"],
    [TOURNAMENT_ID.wbit]: ['wbit', 'WBIT'],
    [TOURNAMENT_ID.crown]: ['crown', 'College Basketball Crown'],
  };
  const event = tid != null ? named[tid] : undefined;
  if (event) {
    const r = headline && headline.includes(' - ') ? round : null;
    const label = headline && !headline.includes(' - ') ? headline : event[1];
    return { postseasonRound: event[0], postseasonNote: r ? `${event[1]}, ${r}` : label };
  }
  // Regular-season bracketed events, which ESPN does not tell apart by type (both are
  // TRNMNT). A named conference wins; otherwise the month: conference tournaments run from
  // March (earliest seen: the men's ASUN first round on 2025-03-02), the multi-team events
  // in November and December ("Don Haskins Basketball Invitational - Championship",
  // 2024-12-21). "WAC/CUSA Challenge" names two conferences but is neither.
  if (headline == null || input.seasonType === 3) {
    return { postseasonRound: null, postseasonNote: headline };
  }
  const note = headline.replace(' - ', ', ');
  const bracketed = /\b(tournament|championship)\b/i.test(headline.split(' - ')[0]!);
  const conference = (input.conferenceNames ?? []).some((name) =>
    new RegExp(`(^|[\\s(])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[\\s)])`).test(headline),
  );
  if (bracketed && (conference || (input.month >= 2 && input.month <= 4))) {
    // The final is `conference_championship`, the same slug football uses for its title game.
    const final =
      /\b(final|championship)$/i.test(lastSegment(headline)) && headline.includes(' - ');
    return {
      postseasonRound: final ? 'conference_championship' : 'conference_tournament',
      postseasonNote: note,
    };
  }
  if ((input.month >= 11 || input.month <= 1) && input.typeAbbreviation === 'TRNMNT') {
    return { postseasonRound: 'early_season_event', postseasonNote: note };
  }
  return { postseasonRound: null, postseasonNote: note };
}
