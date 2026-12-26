import { isSaturday, OFF, type Roster, type Ward } from './model.ts';
import { bandOf, relativeRisk } from './risk.ts';

/** Per-person and whole-ward figures, for people to read. */
export interface PersonStats {
  id: string; name: string;
  hours: number; minHours: number; maxHours: number;
  shifts: number; nights: number; weekends: number;
  /** Fair share of nights and weekends for these contracted hours. null where the person cannot do nights. */
  fairNights: number | null; fairWeekends: number;
  asked: number; granted: number;
  /** Mean relative accident risk per shift worked. 1.00 is a first morning shift. */
  risk: number; peakRisk: number; peakDay: number;
}

export function measure(ward: Ward, roster: Roster): PersonStats[] {
  const cover = ward.cover.filter((c) => !c.skill), night = new Set(ward.shifts.filter((s) => s.night).map((s) => s.id));
  const nightNeed = cover.filter((c) => night.has(c.shift)).reduce((a, c) => a + c.need, 0);
  const weekendNeed = cover.filter((c) => c.day % 7 >= 5).reduce((a, c) => a + c.need, 0) / 2;
  const canNight = ward.people.map((p) => ward.shifts.some((s) => s.night && p.maxOf[s.id] !== 0));
  const nightHours = ward.people.reduce((a, p, i) => a + (canNight[i] ? p.maxMinutes : 0), 0) || 1;
  const allHours = ward.people.reduce((a, p) => a + p.maxMinutes, 0) || 1;
  return ward.people.map((p, i) => {
    const row = roster[i];
    let minutes = 0, shifts = 0, nights = 0, weekends = 0, risk = 0, peakRisk = 0, peakDay = -1, run = 0, nrun = 0;
    for (const b of p.before ?? []) { run = b === null ? 0 : run + 1; nrun = b !== null && night.has(b) ? nrun + 1 : 0; }
    row.forEach((s, d) => {
      if (isSaturday(d) && (s !== OFF || (d + 1 < ward.days && row[d + 1] !== OFF))) weekends++;
      if (s === OFF) { run = nrun = 0; return; }
      const sh = ward.shifts[s];
      minutes += sh.minutes; shifts++; run++;
      nrun = sh.night ? nrun + 1 : 0;
      if (sh.night) nights++;
      const r = relativeRisk(bandOf(sh.start, sh.night), sh.night ? nrun : run);
      risk += r;
      if (r > peakRisk) { peakRisk = r; peakDay = d; }
    });
    const mine = ward.requests.filter((r) => r.person === p.id);
    const granted = mine.filter((r) => { const s = row[r.day]; return (s !== OFF && (r.shift === null || ward.shifts[s].id === r.shift)) === r.want; }).length;
    return {
      id: p.id, name: p.name, hours: minutes / 60, minHours: p.minMinutes / 60, maxHours: p.maxMinutes / 60, shifts, nights, weekends,
      fairNights: canNight[i] ? (nightNeed * p.maxMinutes) / nightHours - (p.carried?.nights ?? 0) : null,
      fairWeekends: (weekendNeed * p.maxMinutes) / allHours - (p.carried?.weekends ?? 0),
      asked: mine.length, granted, risk: shifts ? risk / shifts : 0, peakRisk, peakDay,
    };
  });
}
