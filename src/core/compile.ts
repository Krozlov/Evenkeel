import type { Person, Ward } from './model.ts';
import { bandOf, relativeRisk } from './risk.ts';

/**
 * Turns a ward into flat integer arrays the optimiser can run on.
 *
 * The central idea: every rule about the *order* of someone's days (rest between shifts, longest run,
 * shortest run, days off after nights) becomes one small finite automaton per person. A sequence of days
 * is legal exactly when the automaton can read it. Totals (hours, weekends, number of nights) are counted
 * alongside. That lets one dynamic program find a person's best legal pattern, whatever the mix of rules.
 */

export interface Automaton {
  size: number;
  start: number;
  /** next[state * width + symbol], -1 if illegal. Symbol 0 is off, s+1 is shift s, width-1 is absence. */
  next: Int16Array;
  /** Fatigue cost of taking that edge. */
  cost: Float64Array;
  works: Uint8Array;
}

/** A limited count of some set of shifts, with an optional cost for ending on each value. */
export interface Counter {
  inSet: Uint8Array;
  max: number;
  endCost: Float64Array | null;
}

export interface CPerson {
  auto: Automaton;
  minUnits: number;
  maxUnits: number;
  maxWeekends: number;
  weekendCost: Float64Array | null;
  counters: Counter[];
  /** Shifts grouped so that members are interchangeable to every rule: only the best priced one matters. */
  classes: { members: number[]; units: number; column: number }[];
}

export interface Compiled {
  P: number; D: number; S: number;
  /** Minutes in one unit (gcd of the shift lengths). */
  unit: number;
  units: Int32Array;
  people: CPerson[];
  /** [p*D*(S+1) + d*(S+1) + symbol]: preference cost, Infinity where locked out. */
  pref: Float64Array;
  /** 1 where the person is on leave or sick that day. */
  absent: Uint8Array;
  need: Float64Array; under: Float64Array; over: Float64Array;
  rowDay: Int32Array;
  /** rowsOf[p][d*S+s]: cover lines this person would count towards. */
  rowsOf: Int32Array[][];
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** Points per unit of extra relative risk, at fatigue = 1. */
const FATIGUE_SCALE = 20;

export function buildAutomaton(ward: Ward, person: Person): Automaton {
  const S = ward.shifts.length;
  const width = S + 2;
  const idx = new Map(ward.shifts.map((s, i) => [s.id, i]));
  const banned = ward.shifts.map((s) => new Set(s.notBefore.map((x) => idx.get(x)!)));
  // Two shifts that forbid the same followers leave a person in the same state.
  const followKey = banned.map((b, i) => [...b].sort((x, y) => x - y).join('.') + (ward.shifts[i].night ? 'n' : ''));
  const { maxNightRun, offAfterNights, fatigue } = ward.policy;

  type St = { work: boolean; last: number; run: number; nights: number; free: boolean; off: number; need: number };
  const states: St[] = [];
  const ids = new Map<string, number>();
  const intern = (st: St) => {
    const key = st.work
      ? `w${followKey[st.last]}|${st.run}|${st.nights}|${st.free || st.run >= person.minRun}`
      : `o${Math.min(st.off, st.need)}/${st.need}${st.free ? 'f' : ''}`;
    let id = ids.get(key);
    if (id === undefined) { id = states.length; ids.set(key, id); states.push(st); }
    return id;
  };

  /** `done`: the day has already been worked, so it counts towards limits but can no longer be refused. */
  const step = (st: St, sym: number, done = false): [St, number] | null => {
    // Absence clears the slate: whatever run it cut short, and the one that follows, are not held to a minimum.
    if (sym === width - 1) return [{ work: false, last: -1, run: 0, nights: 0, free: true, off: 0, need: 0 }, 0];
    if (sym === 0) {
      if (!st.work) return [{ ...st, free: false, off: Math.min(st.off + 1, st.need) }, 0];
      if (!st.free && st.run < person.minRun && !done) return null;
      const need = Math.max(person.minOff, st.nights > 0 ? offAfterNights : 0);
      return [{ work: false, last: -1, run: 0, nights: 0, free: false, off: Math.min(1, need), need }, 0];
    }
    const s = sym - 1;
    if (!st.work && st.off < st.need && !done) return null;
    if (st.work && banned[st.last].has(s) && !done) return null;
    const run = Math.min(st.work ? st.run + 1 : 1, done ? person.maxRun : Infinity);
    if (run > person.maxRun) return null;
    const night = !!ward.shifts[s].night;
    const nights = night ? Math.min((st.work ? st.nights : 0) + 1, done ? maxNightRun : Infinity) : 0;
    if (nights > maxNightRun) return null;
    let cost = 0;
    if (fatigue > 0) {
      const band = bandOf(ward.shifts[s].start, night);
      // Only the part a better pattern could avoid: the climb over consecutive days, not the shift itself.
      cost = fatigue * FATIGUE_SCALE * (relativeRisk(band, night ? nights : run) - relativeRisk(band, 1));
    }
    return [{ work: true, last: s, run, nights, free: st.free, off: 0, need: 0 }, cost];
  };

  // A run already going on day 0 is assumed to have started earlier, so its minimum length is met.
  const origin: St = { work: false, last: -1, run: 0, nights: 0, free: true, off: 0, need: 0 };
  let state = origin;
  for (const b of person.before ?? []) state = step(state, b === null ? 0 : idx.get(b)! + 1, true)![0];
  const start = intern(state);
  const next: number[] = [];
  const cost: number[] = [];
  for (let q = 0; q < states.length; q++) {
    for (let sym = 0; sym < width; sym++) {
      const r = step(states[q], sym);
      next.push(r ? intern(r[0]) : -1);
      cost.push(r ? r[1] : 0);
    }
  }
  return {
    size: states.length, start, next: Int16Array.from(next), cost: Float64Array.from(cost),
    works: Uint8Array.from(states, (s) => (s.work ? 1 : 0)),
  };
}

export function compile(ward: Ward): Compiled {
  const P = ward.people.length, D = ward.days, S = ward.shifts.length;
  const W = S + 1;
  const sIdx = new Map(ward.shifts.map((s, i) => [s.id, i]));
  const pIdx = new Map(ward.people.map((p, i) => [p.id, i]));
  const unit = ward.shifts.reduce((g, s) => gcd(g, s.minutes), 0) || 1;
  const units = Int32Array.from(ward.shifts, (s) => s.minutes / unit);

  const pref = new Float64Array(P * D * W);
  const absent = new Uint8Array(P * D);
  const credit = new Float64Array(P);
  const at = (p: number, d: number, sym: number) => (p * D + d) * W + sym;
  const seen = new Set<number>();
  for (const l of ward.leave) {
    const p = pIdx.get(l.person);
    if (p === undefined || l.day < 0 || l.day >= D) continue;
    for (let s = 0; s < S; s++) pref[at(p, l.day, s + 1)] = Infinity;
    if (l.kind !== 'off') {
      absent[p * D + l.day] = 1;
      if (!seen.has(p * D + l.day)) credit[p] += l.credit ?? ward.people[p].minMinutes / D;
      seen.add(p * D + l.day);
    }
  }
  for (const r of ward.requests) {
    const p = pIdx.get(r.person);
    if (p === undefined || r.day < 0 || r.day >= D) continue;
    if (r.shift === null) {
      if (r.want) pref[at(p, r.day, 0)] += r.weight;
      else for (let s = 0; s < S; s++) pref[at(p, r.day, s + 1)] += r.weight;
    } else {
      const s = sIdx.get(r.shift)!;
      if (r.want) { for (let k = 0; k <= S; k++) if (k !== s + 1) pref[at(p, r.day, k)] += r.weight; }
      else pref[at(p, r.day, s + 1)] += r.weight;
    }
  }

  // Fair share: what each person would carry if nights and weekends went out in proportion to contracted hours.
  const nightNeed = ward.cover.filter((c) => !c.skill && ward.shifts[sIdx.get(c.shift)!].night).reduce((a, c) => a + c.need, 0);
  const canNight = ward.people.map((p) => ward.shifts.some((s) => s.night && (p.maxOf[s.id] ?? 99) > 0));
  const hoursOfNight = ward.people.reduce((a, p, i) => a + (canNight[i] ? p.maxMinutes : 0), 0) || 1;
  const wkNeed = ward.cover.filter((c) => !c.skill && c.day % 7 >= 5).reduce((a, c) => a + c.need, 0) / 2;
  const hours = ward.people.reduce((a, p) => a + p.maxMinutes, 0) || 1;
  const fair = ward.policy.fairness;

  const people = ward.people.map((person, p): CPerson => {
    const auto = buildAutomaton(ward, person);
    const width = S + 2;
    const counters: Counter[] = [];
    const nights = Uint8Array.from(ward.shifts, (s) => (s.night ? 1 : 0));
    if (fair > 0 && canNight[p] && nights.some(Boolean)) {
      const target = (nightNeed * person.maxMinutes) / hoursOfNight - (person.carried?.nights ?? 0);
      const max = Math.min(D, Math.ceil(target) + 8);
      counters.push({ inSet: nights, max: Math.max(max, 4), endCost: Float64Array.from({ length: Math.max(max, 4) + 1 }, (_, n) => fair * 2 * (n - target) ** 2) });
    }
    ward.shifts.forEach((s, i) => {
      const max = person.maxOf[s.id];
      if (max === undefined || max * s.minutes >= person.maxMinutes) return;
      if (max === 0) for (let d = 0; d < D; d++) pref[at(p, d, i + 1)] = Infinity;
      else counters.push({ inSet: Uint8Array.from({ length: S }, (_, k) => (k === i ? 1 : 0)), max, endCost: null });
    });
    const weekendTarget = (wkNeed * person.maxMinutes) / hours - (person.carried?.weekends ?? 0);
    const byKey = new Map<string, CPerson['classes'][number]>();
    for (let s = 0; s < S; s++) {
      if ((person.maxOf[ward.shifts[s].id] ?? 1) === 0) continue;
      let key = `${units[s]}|${counters.map((c) => c.inSet[s]).join('')}|`;
      for (let q = 0; q < auto.size; q++) key += `${auto.next[q * width + s + 1]}:${auto.cost[q * width + s + 1]},`;
      const c = byKey.get(key);
      if (c) c.members.push(s);
      else byKey.set(key, { members: [s], units: units[s], column: s + 1 });
    }
    return {
      auto, counters, classes: [...byKey.values()],
      // Credit is rounded in the person's favour, to a whole number of units.
      minUnits: credit[p] ? Math.floor(Math.max(0, person.minMinutes - credit[p]) / unit) : Math.ceil(person.minMinutes / unit),
      maxUnits: Math.floor(person.maxMinutes / unit),
      maxWeekends: person.maxWeekends,
      weekendCost: fair > 0 ? Float64Array.from({ length: Math.ceil(D / 7) + 2 }, (_, n) => fair * 4 * (n - weekendTarget) ** 2) : null,
    };
  });

  const rows = ward.cover.map((c) => ({ ...c, s: sIdx.get(c.shift)! }));
  const byClass = new Map<string, Int32Array[]>();
  const rowsOf = ward.people.map((p) => {
    const key = [...p.skills].sort().join('|');
    let r = byClass.get(key);
    if (!r) {
      const lists: number[][] = Array.from({ length: D * S }, () => []);
      rows.forEach((c, i) => { if (!c.skill || p.skills.includes(c.skill)) lists[c.day * S + c.s].push(i); });
      byClass.set(key, (r = lists.map((l) => Int32Array.from(l))));
    }
    return r;
  });
  return {
    P, D, S, unit, units, people, pref, absent, rowsOf,
    need: Float64Array.from(rows, (r) => r.need), under: Float64Array.from(rows, (r) => r.under),
    over: Float64Array.from(rows, (r) => r.over), rowDay: Int32Array.from(rows, (r) => r.day),
  };
}
