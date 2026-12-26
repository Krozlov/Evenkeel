import { OFF, type Roster, type Ward } from './model.ts';

/**
 * An independent referee. It shares no code with the optimiser: it reads the ward in its original form,
 * counts everything again the slow, obvious way, and reports every broken rule in plain words.
 */

export interface Violation { person: string; day: number; rule: string; text: string }
export interface Gap { day: number; shift: string; skill?: string; need: number; have: number; cost: number }

export interface Verdict {
  valid: boolean;
  violations: Violation[];
  gaps: Gap[];
  coverPenalty: number;
  requestPenalty: number;
  refused: { index: number; weight: number }[];
}

export function check(ward: Ward, roster: Roster): Verdict {
  const violations: Violation[] = [];
  const bad = (person: string, day: number, rule: string, text: string) => violations.push({ person, day, rule, text });
  const shift = (i: number) => ward.shifts[i];
  const index = new Map(ward.shifts.map((s, i) => [s.id, i]));

  ward.people.forEach((p, pi) => {
    const row = roster[pi];
    const away = new Map(ward.leave.filter((l) => l.person === p.id).map((l) => [l.day, l.kind]));
    let minutes = 0;
    const counts: Record<string, number> = {};
    row.forEach((s, d) => {
      if (s === OFF) return;
      minutes += shift(s).minutes;
      counts[shift(s).id] = (counts[shift(s).id] ?? 0) + 1;
      if (away.has(d)) bad(p.id, d, 'leave', `${p.name} is rostered on a day off that was guaranteed`);
      const yesterday = d > 0 ? row[d - 1] : p.before?.length ? (p.before.at(-1) === null ? OFF : index.get(p.before.at(-1)!)!) : OFF;
      if (yesterday !== OFF && shift(yesterday).notBefore.includes(shift(s).id))
        bad(p.id, d, 'rest', `${p.name} goes from ${shift(yesterday).name} to ${shift(s).name} without enough rest`);
    });
    for (const [id, max] of Object.entries(p.maxOf))
      if ((counts[id] ?? 0) > max) bad(p.id, -1, 'maxOf', `${p.name} has ${counts[id]} ${id} shifts, the limit is ${max}`);
    const credited = new Map(ward.leave.filter((l) => l.person === p.id && l.kind !== 'off').map((l) => [l.day, l.credit ?? p.minMinutes / ward.days]));
    const credit = [...credited.values()].reduce((a, b) => a + b, 0);
    const step = ward.shifts.map((s) => s.minutes).reduce(function gcd(a: number, b: number): number { return b ? gcd(b, a % b) : a; });
    const owed = credit ? Math.floor((p.minMinutes - credit) / step) * step : p.minMinutes;
    if (minutes > p.maxMinutes) bad(p.id, -1, 'maxHours', `${p.name} works ${minutes / 60} h, the limit is ${p.maxMinutes / 60} h`);
    if (minutes < owed) bad(p.id, -1, 'minHours', `${p.name} works ${minutes / 60} h, the contract asks for ${owed / 60} h`);
    let weekends = 0;
    for (let sat = 5; sat < ward.days; sat += 7) if (row[sat] !== OFF || (sat + 1 < ward.days && row[sat + 1] !== OFF)) weekends++;
    if (weekends > p.maxWeekends) bad(p.id, -1, 'weekends', `${p.name} works ${weekends} weekends, the limit is ${p.maxWeekends}`);

    // Runs of work and rest, joined to the days before this roster.
    const past = (p.before ?? []).map((b) => (b === null ? OFF : index.get(b)!));
    const line = [...past, ...row];
    const at = (i: number) => i - past.length;
    const softBreak = (i: number) => { const k = away.get(at(i)); return k === 'leave' || k === 'sick'; };
    let i = 0;
    while (i < line.length) {
      let j = i;
      const working = line[i] !== OFF;
      while (j < line.length && (line[j] !== OFF) === working) j++;
      const n = j - i, atStart = i === 0, atEnd = j === line.length;
      const inside = j > past.length;
      if (inside && working) {
        if (n > p.maxRun) bad(p.id, at(i), 'maxRun', `${p.name} works ${n} days in a row, the limit is ${p.maxRun}`);
        if (n < p.minRun && !atStart && !atEnd && !softBreak(i - 1) && !softBreak(j)) bad(p.id, at(i), 'minRun', `${p.name} works a run of only ${n}, the minimum is ${p.minRun}`);
        let nights = 0;
        for (let k = i; k < j; k++) {
          nights = shift(line[k]).night ? nights + 1 : 0;
          // The limit may already have been passed before this roster began: any further night still breaks it.
          if (nights > ward.policy.maxNightRun && at(k) >= 0) { bad(p.id, at(k), 'nightRun', `${p.name} works more than ${ward.policy.maxNightRun} nights in a row`); break; }
        }
      } else if (inside && !working && !atStart && !atEnd) {
        let soft = false;
        for (let k = i; k < j; k++) soft ||= softBreak(k);
        const need = shift(line[i - 1]).night ? Math.max(p.minOff, ward.policy.offAfterNights) : p.minOff;
        if (n < need && !soft) bad(p.id, at(i), 'minOff', `${p.name} has ${n} day${n === 1 ? '' : 's'} off, the minimum here is ${need}`);
      }
      i = j;
    }
  });

  const gaps: Gap[] = [];
  let coverPenalty = 0;
  for (const c of ward.cover) {
    let have = 0;
    ward.people.forEach((p, pi) => {
      const s = roster[pi][c.day];
      if (s !== OFF && shift(s).id === c.shift && (!c.skill || p.skills.includes(c.skill))) have++;
    });
    const cost = have < c.need ? c.under * (c.need - have) : c.over * (have - c.need);
    coverPenalty += cost;
    if (have !== c.need) gaps.push({ day: c.day, shift: c.shift, skill: c.skill, need: c.need, have, cost });
  }

  let requestPenalty = 0;
  const refused: Verdict['refused'] = [];
  const personIndex = new Map(ward.people.map((p, i) => [p.id, i]));
  ward.requests.forEach((r, i) => {
    const s = roster[personIndex.get(r.person)!][r.day];
    const works = s !== OFF && (r.shift === null || shift(s).id === r.shift);
    if (works !== r.want) { requestPenalty += r.weight; refused.push({ index: i, weight: r.weight }); }
  });
  return { valid: violations.length === 0, violations, gaps, coverPenalty, requestPenalty, refused };
}
