/**
 * Relative accident risk of a shift, from pooled injury and accident studies.
 *
 *   Folkard S, Lombardi DA (2004) Toward a "Risk Index" to assess work schedules. Chronobiology International 21(6).
 *   Folkard S, Tucker P (2003) Shift work, safety and productivity. Occupational Medicine 53(2).
 *
 * 1.00 is a first morning shift. These are group averages for comparing rosters with each other.
 * They are not a prediction about any one person, and they are not a medical or legal assessment.
 */
const BY_NIGHT = [1, 1.06, 1.17, 1.36];
const BY_DAY = [1, 1.02, 1.07, 1.17];

export type Band = 'morning' | 'afternoon' | 'night';

export function bandOf(start: number, night?: boolean): Band {
  if (night) return 'night';
  return start >= 11 * 60 ? 'afternoon' : 'morning';
}

const BAND_RISK: Record<Band, number> = { morning: 1, afternoon: 1.18, night: 1.3 };

/** nth is 1 for the first day (or night) of a run. Beyond the fourth the studies are thin, so the value is held. */
export function relativeRisk(band: Band, nth: number): number {
  const curve = band === 'night' ? BY_NIGHT : BY_DAY;
  return BAND_RISK[band] * curve[Math.min(nth, curve.length) - 1];
}
