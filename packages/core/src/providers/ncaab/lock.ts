/**
 * College basketball's true lock from play-by-play (SPEC 6.5.1): the wall-clock time of the
 * first play at or past the format's lock point. In quarters that is the end of the first
 * quarter, the NBA's rule; in halves the first play with 8:00 or less left in the first half.
 * Wall clocks the parser distrusted are null (`wallclocksTrusted`, the +5 h game 401263397),
 * so such a game has no reliable lock and its picks stay valid, as SPEC 6.5.1 says.
 */
import { regulationPeriods } from '../../periods.js';
import type { TrueLock } from '../../pledge.js';
import type { NbaPlay } from '../../types.js';
import { type NcaabSport, atOrPast, formatFor } from './rules.js';

export function ncaabTrueLock(
  sport: NcaabSport,
  season: number,
  plays: readonly NbaPlay[],
): TrueLock {
  const format = formatFor(sport, regulationPeriods(sport, season));
  const reason = format.periodNoun === 'half' ? 'eight_minutes_h1' : 'end_of_first';
  const at = plays.find(
    (p) =>
      p.periodSecondsRemaining != null &&
      atOrPast(
        { period: p.period, secondsRemaining: p.periodSecondsRemaining },
        format.lockAt,
        format,
      ),
  );
  if (!at) return { at: null, reliable: false, reason: 'unknown' };
  if (!at.timeActual) return { at: null, reliable: false, reason };
  return { at: at.timeActual, reliable: true, reason };
}
