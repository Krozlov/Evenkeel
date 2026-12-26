import { OFF, type Roster, type Ward } from './model.ts';

export const dateOf = (ward: Ward, day: number) => new Date(Date.parse(ward.startDate + 'T00:00:00Z') + day * 864e5);
const fmt = (o: Intl.DateTimeFormatOptions) => { const f = new Intl.DateTimeFormat('en-GB', { ...o, timeZone: 'UTC' }); return (w: Ward, d: number) => f.format(dateOf(w, d)); };
export const weekday = fmt({ weekday: 'short' });
export const dayMonth = fmt({ day: 'numeric', month: 'short' });
/** "Sat 16 Jan" */
export const dayName = (w: Ward, d: number) => `${weekday(w, d)} ${dayMonth(w, d)}`;

/** Spreadsheet programs run cells that start with these characters as formulas. */
const cell = (v: string) => { const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };

export function toCsv(ward: Ward, roster: Roster): string {
  const head = ['Name', ...Array.from({ length: ward.days }, (_, d) => dayName(ward, d))];
  return [head, ...roster.map((r, p) => [ward.people[p].name, ...r.map((s) => (s === OFF ? '' : ward.shifts[s].name))])].map((r) => r.map(cell).join(',')).join('\r\n');
}

/** One person's shifts as a calendar file. Times are "floating": 07:00 means 07:00 wherever the ward is. */
export function toIcs(ward: Ward, roster: Roster, person: string): string {
  const p = ward.people.findIndex((x) => x.id === person), pad = (n: number) => String(n).padStart(2, '0');
  const stamp = (day: number, minutes: number) => { const d = dateOf(ward, day + Math.floor(minutes / 1440)), m = minutes % 1440; return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(Math.floor(m / 60))}${pad(m % 60)}00`; };
  const esc = (t: string) => t.replace(/[\\;,]/g, (c) => '\\' + c).replace(/\n/g, '\\n');
  const events = roster[p].flatMap((s, d) => {
    if (s === OFF) return [];
    const x = ward.shifts[s];
    return ['BEGIN:VEVENT', `UID:${ward.startDate}-${d}-${encodeURIComponent(person)}@evenkeel`, `DTSTAMP:${stamp(0, 0)}Z`, `DTSTART:${stamp(d, x.start)}`, `DTEND:${stamp(d, x.start + x.minutes)}`, `SUMMARY:${esc(`${x.name} shift, ${ward.name}`)}`, 'END:VEVENT'];
  });
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Evenkeel//Roster//EN', ...events, 'END:VCALENDAR'].join('\r\n') + '\r\n';
}

export interface Saved { evenkeel: 1; ward: Ward; roster: Roster }
export const toJson = (ward: Ward, roster: Roster) => JSON.stringify({ evenkeel: 1, ward, roster } satisfies Saved, null, 1);

/** Reads a saved file and checks its shape, so that a wrong or damaged file is refused with a reason. */
export function fromJson(text: string): Saved {
  let d: Saved;
  try { d = JSON.parse(text); } catch { throw new Error('That file is not valid JSON.'); }
  const fail = (m: string): never => { throw new Error(`That does not look like an Evenkeel file: ${m}.`); };
  if (!d || d.evenkeel !== 1 || !d.ward || !Array.isArray(d.roster)) fail('the header is missing');
  const w = d.ward, ids = new Set(w.shifts?.map((s) => s.id)), who = new Set(w.people?.map((p) => p.id));
  if (!Number.isInteger(w.days) || w.days < 7 || w.days > 366) fail('the length must be 7 to 366 days');
  if (!ids.size || ids.size > 60 || w.shifts.some((s) => !(s.minutes > 0))) fail('it needs shifts with a length');
  if (!who.size || who.size !== w.people.length) fail('people need unique ids');
  if (Number.isNaN(Date.parse(w.startDate)) || new Date(w.startDate + 'T00:00:00Z').getUTCDay() !== 1) fail('it must start on a Monday');
  if (d.roster.length !== w.people.length || d.roster.some((r) => !Array.isArray(r) || r.length !== w.days || r.some((s) => !Number.isInteger(s) || s < -1 || s >= w.shifts.length))) fail('the roster does not match the people and days');
  if (!Array.isArray(w.cover) || w.cover.some((c) => !ids.has(c.shift) || !(c.day >= 0 && c.day < w.days) || !(c.need >= 0))) fail('a cover line is wrong');
  if (!Array.isArray(w.leave) || w.leave.some((l) => !who.has(l.person))) fail('leave names someone unknown');
  if (!Array.isArray(w.requests) || w.requests.some((r) => !who.has(r.person) || (r.shift !== null && !ids.has(r.shift)) || !(r.day >= 0 && r.day < w.days))) fail('a request is wrong');
  if (!w.policy) fail('the rules are missing');
  return d;
}
