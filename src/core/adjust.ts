import { compile } from './compile.ts';
import { check, type Verdict } from './check.ts';
import type { Question } from './explain.ts';
import { OFF, type Leave, type Request, type Roster, type Ward } from './model.ts';
import { Optimiser } from './search.ts';

/**
 * Changes a published roster as gently as possible.
 *
 * The same optimiser runs again, but every departure from what people were already told now has a price: more for
 * calling someone in on a day off, more still at short notice. Days already worked are locked. Because the price is
 * per person and day, it slots straight into the exact dynamic program.
 */
export interface Adjustment {
  /** Days before this one are history. */
  from: number;
  /** New absences. */
  absent?: { person: string; days: number[]; kind?: Leave['kind'] };
  /** Something that must now hold. */
  force?: Question;
  /** How much a change to someone's plans weighs against cover. 1 is balanced. */
  gentleness: number;
  ms: number;
  seed?: number;
  /** A roster to start the search from, if one is known that already meets the demand. */
  hint?: Roster;
  /** Requests already granted that should stay granted. */
  promises?: Request[];
}

export interface Change { person: string; day: number; from: number; to: number }
export interface Adjusted { ward: Ward; roster: Roster; changes: Change[]; verdict: Verdict; before: Verdict }

export function adjust(ward: Ward, published: Roster, a: Adjustment): Adjusted {
  const next: Ward = structuredClone(ward);
  const start = published.map((r) => r.slice());
  if (a.absent) {
    const { person, days, kind = 'sick' } = a.absent, p = ward.people.findIndex((x) => x.id === person);
    next.leave = next.leave.filter((l) => !(l.person === person && days.includes(l.day)));
    for (const day of days) {
      const missed = published[p][day];
      next.leave.push({ person, day, kind, credit: kind === 'sick' ? (missed === OFF ? 0 : ward.shifts[missed].minutes) : undefined });
      start[p][day] = OFF;
    }
  }
  const c = compile(next), W = c.S + 1;
  const at = (p: number, d: number, sym: number) => (p * c.D + d) * W + sym;
  for (let p = 0; p < c.P; p++) for (let d = 0; d < c.D; d++) {
    const old = published[p][d] + 1;
    if (d < a.from) {
      for (let k = 0; k < W; k++) if (k !== old) c.pref[at(p, d, k)] = Infinity;
      c.pref[at(p, d, old)] = 0;
      continue;
    }
    const mine = next.people[p].id === a.absent?.person && a.absent.days.includes(d);
    if (mine) continue;
    const notice = 1 + 2 / (1 + d - a.from);
    for (let k = 0; k < W; k++) if (k !== old) c.pref[at(p, d, k)] += a.gentleness * notice * (old === 0 ? 14 : k === 0 ? 7 : 9);
  }
  for (const r of a.promises ?? []) {
    const p = next.people.findIndex((x) => x.id === r.person), only = r.shift === null ? -1 : next.shifts.findIndex((x) => x.id === r.shift);
    if (r.day >= a.from) for (let s = 0; s < c.S; s++) if (only < 0 || only === s) c.pref[at(p, r.day, s + 1)] += 400;
  }
  const q = a.force;
  if (q && q.type !== 'fill') {
    const p = next.people.findIndex((x) => x.id === q.person);
    const s = q.shift === undefined ? -1 : next.shifts.findIndex((x) => x.id === q.shift) + 1;
    for (let k = 0; k < W; k++) {
      const ok = q.type === 'on' ? k === s : q.shift === undefined ? k === 0 : k !== s;
      if (!ok) c.pref[at(p, q.day, k)] = Infinity;
    }
  }
  if (q?.type === 'fill') next.cover.forEach((l, i) => {
    if (l.day === q.day && l.shift === q.shift && (l.skill ?? '') === (q.skill ?? '')) c.under[i] = Math.max(1000, c.under[i] * 10);
  });
  const opt = new Optimiser(c, a.seed ?? 1, a.hint ?? start);
  // The published roster is already good, so start cool: this is a repair, not a rebuild.
  opt.run(a.ms, [a.hint ? 0.8 : 0.5, 1]);
  const roster = opt.bestRoster();
  const changes: Change[] = [];
  roster.forEach((row, p) => row.forEach((s, d) => { if (s !== published[p][d]) changes.push({ person: next.people[p].id, day: d, from: published[p][d], to: s }); }));
  return { ward: next, roster, changes, verdict: check(next, roster), before: check(next, start) };
}

export interface Option extends Adjusted { label: string; note: string }

/** Up to three genuinely different ways to cover an absence. */
export function repairOptions(ward: Ward, published: Roster, a: Omit<Adjustment, 'gentleness'>): Option[] {
  const out: Option[] = [];
  const seen = new Set<string>();
  for (const [label, note, gentleness] of [
    ['Balanced', 'Fills what it can without upending the week', 1],
    ['Fewest changes', 'Leaves other people alone, even if a shift runs short', 6],
    ['Full cover first', 'Fills every place it can, and moves more people to do it', 0.4],
  ] as const) {
    const r = adjust(ward, published, { ...a, gentleness, ms: a.ms / 3 });
    const key = JSON.stringify(r.roster);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...r, label, note });
  }
  return out;
}
