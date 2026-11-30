/**
 * College football's postseason, named (docs/prompts/college/01_football.md section 1).
 *
 * ESPN and sportsdataverse both carry one free-text headline per game, sponsor and all:
 * "College Football Playoff Quarterfinal at the Rose Bowl Presented by Prudential",
 * "ALLSTATE SUGAR BOWL - CFP SEMIFINAL", "Dr Pepper Big 12 Championship", "FCS Championship -
 * Second Round". This turns that headline into
 *
 *   round  a stable slug goals and bucket lists read (`NCAAF_ROUNDS`), and
 *   note   the display name with the sponsor stripped ("Rose Bowl", "CFP Quarterfinal, Rose
 *          Bowl", "Big 12 Championship"), and
 *   bowl   the bowl's lineage key, so the Capital One Bowl of 2012 and the Cheez-It Citrus Bowl
 *          of 2024 are the same bowl.
 *
 * The sponsored names are the aliases: each lineage lists every name it has been played under
 * since 2001, verified against all 286 distinct postseason notes in sportsdataverse's
 * cfb_schedules 2001 to 2025 (docs/verification.md; the test walks the whole list).
 *
 * Two facts that are not guessable:
 *   - sportsdataverse files the FCS playoff's first three rounds and every conference
 *     championship as `season_type = regular`, with the round only in the note. The note
 *     decides, never the season type.
 *   - "Cheez-It Bowl" was the Phoenix bowl in 2018 and 2019 and the Orlando bowl from 2020 to
 *     2022, so a lineage can depend on the season.
 */

export const NCAAF_ROUNDS = [
  'bowl',
  'conference_championship',
  'cfp_first_round',
  'cfp_quarterfinal',
  'cfp_semifinal',
  'national_championship',
  'fcs_first_round',
  'fcs_second_round',
  'fcs_quarterfinal',
  'fcs_semifinal',
] as const;
export type NcaafRound = (typeof NCAAF_ROUNDS)[number];

/**
 * `national_championship` and `conference_championship` are shared with basketball, so a
 * cross-sport goal reads one key: the CFP (or BCS) title game and the FCS title game are both
 * `national_championship`, told apart by the note. The FCS rounds are prefixed because
 * basketball owns the bare `first_round` and `second_round`.
 */

/** The College Football Playoff's rounds, in order. */
export const CFP_ROUNDS: readonly NcaafRound[] = [
  'cfp_first_round',
  'cfp_quarterfinal',
  'cfp_semifinal',
  'national_championship',
];

export interface NcaafPostseason {
  round: NcaafRound;
  /** Display name, sponsor stripped. */
  note: string;
  /** Bowl lineage key when the game is a bowl (playoff games at a bowl included). */
  bowl: string | null;
}

interface BowlLineage {
  key: string;
  /** Names it has been played under, newest first: [pattern over the upper-cased note, display name]. */
  names: ReadonlyArray<readonly [RegExp, string]>;
  /** Seasons a name belongs to this lineage, when the same name moved between bowls. */
  only?: (season: number) => boolean;
}

const plain = (key: string, word: string, name: string): BowlLineage => ({
  key,
  names: [[new RegExp(`\\b${word}\\b`), name]],
});

/** Order matters only where one note could match two lineages; the specific ones come first. */
const BOWLS: readonly BowlLineage[] = [
  plain('rose', 'ROSE BOWL', 'Rose Bowl'),
  plain('sugar', 'SUGAR BOWL', 'Sugar Bowl'),
  plain('orange', 'ORANGE BOWL', 'Orange Bowl'),
  { key: 'fiesta', names: [[/\bFIESTA BOWL\b|^AT TEMPE AZ$/, 'Fiesta Bowl']] },
  plain('cotton', 'COTTON BOWL', 'Cotton Bowl'),
  {
    key: 'peach',
    names: [
      [/\bPEACH BOWL\b/, 'Peach Bowl'],
      [/^CHICK-FIL-A BOWL$/, 'Chick-fil-A Bowl'],
    ],
  },
  {
    key: 'citrus',
    names: [
      [/\bCITRUS BOWL\b/, 'Citrus Bowl'],
      [/^CAPITAL ONE BOWL\b/, 'Capital One Bowl'],
    ],
  },
  plain('alamo', 'ALAMO BOWL', 'Alamo Bowl'),
  plain('holiday', 'HOLIDAY BOWL', 'Holiday Bowl'),
  plain('sun', 'SUN BOWL', 'Sun Bowl'),
  plain('liberty', 'LIBERTY BOWL', 'Liberty Bowl'),
  {
    key: 'gator',
    names: [
      [/\bGATOR BOWL\b/, 'Gator Bowl'],
      [/^TAXSLAYER BOWL$/, 'TaxSlayer Bowl'],
    ],
  },
  plain('music-city', 'MUSIC CITY BOWL', 'Music City Bowl'),
  { key: 'las-vegas', names: [[/\bLAS VEGAS BOWL\b|\bBOWL LAS VEGAS\b/, 'Las Vegas Bowl']] },
  {
    key: 'independence',
    names: [
      [/\bINDEPENDENCE BOWL\b/, 'Independence Bowl'],
      [/^ADVOCARE V100 BOWL$/, 'AdvoCare V100 Bowl'],
    ],
  },
  plain('military', 'MILITARY BOWL', 'Military Bowl'),
  plain('pinstripe', 'PINSTRIPE BOWL', 'Pinstripe Bowl'),
  { key: 'texas', names: [[/\bTEXAS BOWL\b|\bBOWL OF TEXAS\b/, 'Texas Bowl']] },
  plain('armed-forces', 'ARMED FORCES BOWL', 'Armed Forces Bowl'),
  plain('new-mexico', 'NEW MEXICO BOWL', 'New Mexico Bowl'),
  plain('hawaii', 'HAWAII BOWL', 'Hawaii Bowl'),
  plain('boca-raton', 'BOCA RATON BOWL', 'Boca Raton Bowl'),
  plain('frisco', 'FRISCO BOWL', 'Frisco Bowl'),
  plain('frisco-football-classic', 'FRISCO FOOTBALL CLASSIC', 'Frisco Football Classic'),
  plain('la', 'LA BOWL', 'LA Bowl'),
  plain('new-orleans', 'NEW ORLEANS BOWL', 'New Orleans Bowl'),
  plain('cure', 'CURE BOWL', 'Cure Bowl'),
  {
    key: 'gasparilla',
    names: [
      [/\bGASPARILLA BOWL\b/, 'Gasparilla Bowl'],
      [/\bST\. PETERSBURG\b/, 'St. Petersburg Bowl'],
    ],
  },
  plain('myrtle-beach', 'MYRTLE BEACH BOWL', 'Myrtle Beach Bowl'),
  {
    key: 'famous-idaho-potato',
    names: [
      [/\bPOTATO BOWL\b/, 'Famous Idaho Potato Bowl'],
      [/\bHUMANITARIAN BOWL\b/, 'Humanitarian Bowl'],
    ],
  },
  {
    key: 'birmingham',
    names: [
      [/\bBIRMINGHAM BOWL\b/, 'Birmingham Bowl'],
      [/^BBVA COMPASS BOWL$/, 'BBVA Compass Bowl'],
      [/^PAPAJOHNS\.COM BOWL$/, 'PapaJohns.com Bowl'],
    ],
  },
  plain('fenway', 'FENWAY BOWL', 'Fenway Bowl'),
  {
    key: 'first-responder',
    names: [
      [/\bFIRST RESPONDER BOWL\b/, 'First Responder Bowl'],
      [/\bHEART OF DALLAS BOWL\b/, 'Heart of Dallas Bowl'],
      [/^TICKETCITY BOWL$/, 'TicketCity Bowl'],
    ],
  },
  {
    key: 'bahamas',
    names: [
      [/\bBAHAMAS BOWL\b/, 'Bahamas Bowl'],
      // 2023: the Bahamas Bowl moved to Charlotte for a year under this name.
      [/^FAMOUS TOASTERY BOWL$/, 'Famous Toastery Bowl'],
    ],
  },
  plain('arizona', 'ARIZONA BOWL', 'Arizona Bowl'),
  {
    key: 'camellia',
    names: [
      [/\bCAMELLIA BOWL\b/, 'Camellia Bowl'],
      [/\bSALUTE TO VETERANS BOWL\b/, 'Salute to Veterans Bowl'],
    ],
  },
  plain('celebration', 'CELEBRATION BOWL', 'Celebration Bowl'),
  {
    key: 'quick-lane',
    names: [
      [/^GAMEABOVE SPORTS BOWL$/, 'GameAbove Sports Bowl'],
      [/\bQUICK LANE BOWL\b/, 'Quick Lane Bowl'],
    ],
  },
  plain('little-caesars', 'LITTLE CAESARS BOWL', 'Little Caesars Pizza Bowl'),
  {
    // Phoenix: Insight, Buffalo Wild Wings, Cactus, Cheez-It (2018 and 2019), Guaranteed Rate, Rate.
    key: 'rate',
    names: [
      [/\bRATE BOWL\b/, 'Rate Bowl'],
      [/\bCACTUS BOWL\b/, 'Cactus Bowl'],
      [/^BUFFALO WILD WINGS BOWL$/, 'Buffalo Wild Wings Bowl'],
      [/^INSIGHT BOWL$/, 'Insight Bowl'],
    ],
  },
  {
    key: 'rate',
    names: [[/^CHEEZ-IT BOWL$/, 'Cheez-It Bowl']],
    only: (season) => season <= 2019,
  },
  {
    // Orlando: Champs Sports, Russell Athletic, Camping World, Cheez-It (2020 to 2022), Pop-Tarts.
    key: 'pop-tarts',
    names: [
      [/^POP-TARTS BOWL$/, 'Pop-Tarts Bowl'],
      [/^CHEEZ-IT BOWL$/, 'Cheez-It Bowl'],
      [/^CAMPING WORLD BOWL$/, 'Camping World Bowl'],
      [/^RUSSELL ATHLETIC BOWL$/, 'Russell Athletic Bowl'],
      [/^CHAMPS SPORTS BOWL$/, 'Champs Sports Bowl'],
    ],
  },
  {
    key: 'reliaquest',
    names: [
      [/^RELIAQUEST BOWL$/, 'ReliaQuest Bowl'],
      [/^OUTBACK BOWL\b/, 'Outback Bowl'],
    ],
  },
  {
    key: 'dukes-mayo',
    names: [
      [/^DUKE'S MAYO BOWL$/, "Duke's Mayo Bowl"],
      [/^BELK BOWL$/, 'Belk Bowl'],
      [/^MEINEKE CAR CARE BOWL$/, 'Meineke Car Care Bowl'],
    ],
  },
  {
    // Mobile: GMAC, GoDaddy, Dollar General, LendingTree, 68 Ventures.
    key: '68-ventures',
    names: [
      [/^68 VENTURES BOWL$/, '68 Ventures Bowl'],
      [/^LENDINGTREE BOWL$/, 'LendingTree Bowl'],
      [/^DOLLAR GENERAL BOWL$/, 'Dollar General Bowl'],
      [/^GODADDY(\.COM)? BOWL$/, 'GoDaddy Bowl'],
      [/^GMAC BOWL\b/, 'GMAC Bowl'],
    ],
  },
  {
    // San Francisco and Santa Clara: Fight Hunger, Foster Farms, Redbox.
    key: 'san-francisco',
    names: [
      [/^REDBOX BOWL$/, 'Redbox Bowl'],
      [/^FOSTER FARMS BOWL$/, 'Foster Farms Bowl'],
      [/\bFIGHT HUNGER BOWL$/, 'Fight Hunger Bowl'],
    ],
  },
  plain('poinsettia', 'POINSETTIA BOWL', 'Poinsettia Bowl'),
  plain('miami-beach', 'MIAMI BEACH BOWL', 'Miami Beach Bowl'),
  plain('international', 'INTERNATIONAL BOWL', 'International Bowl'),
  plain('montgomery', 'MONTGOMERY BOWL', 'Montgomery Bowl'),
  plain('xbox', 'XBOX BOWL', 'Xbox Bowl'),
];

/** Conferences that hold a football championship game, as the display name reads. */
const CONFERENCES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bAMERICAN( ATHLETIC)?\b/, 'American'],
  [/\bACC\b/, 'ACC'],
  [/\bBIG TEN\b/, 'Big Ten'],
  [/\bBIG 12\b/, 'Big 12'],
  [/\bCONFERENCE USA\b|\bC-USA\b/, 'Conference USA'],
  [/\bMAC\b|\bMID-AMERICAN\b/, 'MAC'],
  [/\bMOUNTAIN WEST\b/, 'Mountain West'],
  [/\bPAC-1[02]\b/, 'Pac-12'],
  [/\bSEC\b/, 'SEC'],
  [/\bSUN BELT\b/, 'Sun Belt'],
  [/\bSWAC\b/, 'SWAC'],
  [/\bMEAC\b/, 'MEAC'],
  [/\bBIG EAST\b/, 'Big East'],
  [/\bWAC\b/, 'WAC'],
];

const FCS_ROUNDS: ReadonlyArray<readonly [RegExp, NcaafRound, string]> = [
  [/FIRST ROUND/, 'fcs_first_round', 'FCS First Round'],
  [/SECOND ROUND/, 'fcs_second_round', 'FCS Second Round'],
  [/QUARTERFINAL/, 'fcs_quarterfinal', 'FCS Quarterfinal'],
  [/SEMIFINAL/, 'fcs_semifinal', 'FCS Semifinal'],
];

const CFP: ReadonlyArray<readonly [RegExp, NcaafRound, string]> = [
  [/FIRST ROUND/, 'cfp_first_round', 'CFP First Round'],
  [/QUARTERFINAL/, 'cfp_quarterfinal', 'CFP Quarterfinal'],
  [/SEMIFINAL/, 'cfp_semifinal', 'CFP Semifinal'],
];

/** Upper case, straight apostrophes, the okina and stray punctuation gone, single spaces. */
function normalize(note: string): string {
  return note
    .toUpperCase()
    .replace(/[‘’ʻ`]/g, "'")
    .replace(/HAWAI'I/g, 'HAWAII')
    .replace(/\s+/g, ' ')
    .trim();
}

function findBowl(n: string, season: number): { key: string; name: string } | null {
  for (const b of BOWLS) {
    if (b.only && !b.only(season)) continue;
    for (const [re, name] of b.names) if (re.test(n)) return { key: b.key, name };
  }
  return null;
}

/**
 * The postseason a headline names, or null when the headline is not a postseason game (a
 * kickoff classic, a rivalry trophy, an empty note). `season` is the start year.
 */
export function parseNcaafPostseason(
  headline: string | null | undefined,
  season: number,
): NcaafPostseason | null {
  if (!headline || !headline.trim()) return null;
  const n = normalize(headline);

  if (/\bFCS\b/.test(n) && /CHAMPIONSHIP|PLAYOFF/.test(n)) {
    for (const [re, round, note] of FCS_ROUNDS) if (re.test(n)) return { round, note, bowl: null };
    return { round: 'national_championship', note: 'FCS Championship', bowl: null };
  }

  const bowl = findBowl(n, season);
  const playoff = /\bCFP\b|COLLEGE FOOTBALL PLAYOFF/.test(n);

  if (/NATIONAL CHAMPIONSHIP/.test(n)) {
    return {
      round: 'national_championship',
      note: /\bBCS\b/.test(n) ? 'BCS National Championship' : 'CFP National Championship',
      bowl: null,
    };
  }
  // 2014: "ALLSTATE SUGAR BOWL - SEMIFINAL" without the letters CFP.
  if (playoff || (bowl && /- SEMIFINAL$/.test(n))) {
    for (const [re, round, note] of CFP)
      if (re.test(n))
        return { round, note: bowl ? `${note}, ${bowl.name}` : note, bowl: bowl?.key ?? null };
  }
  if (bowl) return { round: 'bowl', note: bowl.name, bowl: bowl.key };

  if (/\bCHAMPIONSHIP\b/.test(n)) {
    for (const [re, name] of CONFERENCES)
      if (re.test(n))
        return { round: 'conference_championship', note: `${name} Championship`, bowl: null };
  }
  return null;
}
