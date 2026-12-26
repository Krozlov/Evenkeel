import { OFF, type Request, type Roster, type Ward } from './model.ts';
import { atMostWeighted, neg, Sat, type Lit } from './sat.ts';

/**
 * Answers "why can't this happen?" with a proof, not a guess.
 *
 * Every fact about the ward (a leave day, a rest rule, a line of cover) becomes a group of clauses behind its own
 * switch. If the question cannot be granted, the solver returns the switches it needed, and these are whittled
 * down until removing any single fact would make the request possible. What is left is a complete, minimal reason.
 *
 * Two things keep this fast and honest:
 *  - Only a few days around the question are modelled at first. Leaving days out can only make things easier, so
 *    "impossible here" is still a proof for the whole roster. The window grows only when it has to.
 *  - Shortages of sheer numbers are hopeless for clause learning (they are pigeonhole problems), but trivial for a
 *    minimum cut. Those are caught first by a flow argument.
 */

export type FactKind =
  | 'question' | 'leave' | 'never' | 'rest' | 'maxRun' | 'minRun' | 'minOff' | 'nightRun' | 'offAfterNights'
  | 'weekends' | 'maxHours' | 'minHours' | 'maxOf' | 'before' | 'cover' | 'capacity' | 'promise';

export interface Fact {
  kind: FactKind;
  person?: string;
  day?: number;
  shift?: string;
  skill?: string;
  text: string;
}

export type Question =
  /** Give this person the day off, or keep them off one shift. */
  | { type: 'off'; person: string; day: number; shift?: string }
  /** Put this person on this shift. */
  | { type: 'on'; person: string; day: number; shift: string }
  /** Fill this line of cover completely. */
  | { type: 'fill'; day: number; shift: string; skill?: string };

export interface Explanation {
  verdict: 'impossible' | 'possible' | 'unknown';
  facts: Fact[];
  /** False if time ran out before every fact had been tested for being necessary. */
  minimal: boolean;
  method: 'logic' | 'counting' | 'none';
  /** Days modelled, first to last. */
  window: [number, number];
  ms: number;
}

export interface ExplainOptions {
  /** Keep cover at least as good as in this roster (or full, where it is already full). Without it, ask for full cover. */
  versus?: Roster;
  /** Requests already granted that must stay granted. */
  promises?: Request[];
  budgetMs?: number;
  /** Days either side of the question to model, tried in this order. */
  reaches?: number[];
  /** Shown in texts. */
  dayName?: (day: number) => string;
}

export const NEAR = [0, 1, 2, 3, 5];
export const FAR = [8, 13, 27];

interface Line { day: number; shift: number; skill?: string; need: number; short: number }

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

export function explain(ward: Ward, q: Question, opt: ExplainOptions = {}): Explanation {
  const t0 = performance.now(), budget = opt.budgetMs ?? 6000;
  const D = ward.days, dayName = opt.dayName ?? ((d: number) => `day ${d + 1}`);
  const lines = linesOf(ward, q, opt.versus);
  const mid = q.day;
  const done = (r: Omit<Explanation, 'ms'>): Explanation => ({ ...r, ms: performance.now() - t0 });

  let last: [number, number] = [mid, mid];
  for (const reach of opt.reaches ?? [...NEAR, ...FAR, D]) {
    const a = Math.max(0, mid - reach), b = Math.min(D - 1, mid + reach);
    if (reach && a === last[0] && b === last[1]) break;
    last = [a, b];
    const left = budget - (performance.now() - t0);
    if (left < 0) return done({ verdict: 'unknown', facts: [], minimal: false, method: 'none', window: last });
    const cut = counting(ward, q, lines, a, b, dayName);
    if (cut) return done({ verdict: 'impossible', facts: cut, minimal: false, method: 'counting', window: last });
    const m = new Model(ward, q, lines, a, b, dayName, opt.promises);
    if (opt.versus) m.prefer(opt.versus);
    const res = m.sat.solve(m.switches(), reach <= 3 ? 20000 : 6000);
    if (res === null) continue;
    if (res) {
      if (a === 0 && b === D - 1) return done({ verdict: 'possible', facts: [], minimal: true, method: 'logic', window: last });
      continue;
    }
    const { facts, minimal } = m.shrink(m.sat.core, t0 + budget);
    return done({ verdict: 'impossible', facts, minimal, method: 'logic', window: last });
  }
  return done({ verdict: 'unknown', facts: [], minimal: false, method: 'none', window: last });
}

/**
 * Looks for a roster that grants the question with every rule kept and cover no worse, changing only days close to it.
 * Tries a few days either side first and widens, so the first answer found is also a gentle one.
 */
export function findWay(ward: Ward, roster: Roster, q: Question, from: number, budgetMs: number, promises: Request[] = []): Roster | null {
  const t0 = performance.now(), D = ward.days;
  const lines = linesOf(ward, q, roster);
  const m = new Model(ward, q, lines, 0, D - 1, String, promises);
  m.prefer(roster);
  for (const reach of [1, 2, 3, 5, 7, 10, 14, D]) {
    if (performance.now() - t0 > budgetMs) return null;
    const lo = Math.max(from, q.day - reach), hi = q.day + reach;
    if (!m.sat.solve([...m.switches(), ...m.hold(roster, lo, hi)], 3000)) continue;
    // Now give people their own weeks back, one person at a time, for as long as a way remains.
    let found = m.roster();
    const spared = new Set<number>(), moved = (p: number) => found[p].reduce((n, s, d) => n + (s !== roster[p][d] ? 1 : 0), 0);
    ward.people.forEach((_, p) => { if (!moved(p)) spared.add(p); });
    for (const p of ward.people.map((_, i) => i).filter((i) => !spared.has(i)).sort((x, y) => moved(x) - moved(y))) {
      if (performance.now() - t0 > budgetMs) break;
      if (!moved(p)) { spared.add(p); continue; }
      spared.add(p);
      if (m.sat.solve([...m.switches(), ...m.hold(roster, lo, hi, spared)], 1500)) found = m.roster(); else spared.delete(p);
    }
    return found;
  }
  return null;
}

function linesOf(ward: Ward, q: Question, versus?: Roster): Line[] {
  const sIdx = new Map(ward.shifts.map((s, i) => [s.id, i]));
  const lines: Line[] = ward.cover.map((c) => {
    const s = sIdx.get(c.shift)!;
    let need = c.need, short = 0;
    const asked = q.type === 'fill' && q.day === c.day && q.shift === c.shift && (q.skill ?? '') === (c.skill ?? '');
    if (versus && !asked) {
      const have = ward.people.filter((p, i) => versus[i][c.day] === s && (!c.skill || p.skills.includes(c.skill))).length;
      if (have < need) { short = need - have; need = have; }
    }
    return { day: c.day, shift: s, skill: c.skill, need, short };
  }).filter((l) => l.need > 0);
  return lines;
}

/** Text for a line of cover. */
function coverText(ward: Ward, l: Line, dayName: (d: number) => string): string {
  const who = `${plural(l.need, 'person', 'people')}${l.skill ? ` with ${l.skill} skills` : ''}`;
  const base = `${ward.shifts[l.shift].name} on ${dayName(l.day)} needs ${who}`;
  return l.short ? `${ward.shifts[l.shift].name} on ${dayName(l.day)} is already ${l.short} short${l.skill ? ` of ${l.skill}` : ''} and cannot lose another (${l.need} now)` : base;
}

/** Order in which to try dropping facts: unusual or indirect ones first, so what survives is easy to follow. */
const DROP_ORDER: FactKind[] = ['minHours', 'maxHours', 'weekends', 'maxOf', 'minRun', 'minOff', 'maxRun', 'nightRun', 'offAfterNights', 'before', 'cover', 'rest', 'never', 'leave', 'promise', 'capacity', 'question'];

class Model {
  readonly sat = new Sat();
  private facts = new Map<Lit, Fact>();
  private works: (number | null)[][][] = [];
  private busy: (number | null)[][] = [];

  constructor(private ward: Ward, q: Question, lines: Line[], private a: number, private b: number, private dayName: (d: number) => string, promises: Request[] = []) {
    const { sat } = this, S = ward.shifts.length;
    const sIdx = new Map(ward.shifts.map((s, i) => [s.id, i]));
    ward.people.forEach((p, pi) => {
      const x: (number | null)[][] = [];
      const busy: (number | null)[] = [];
      for (let d = a; d <= b; d++) {
        const vars = ward.shifts.map(() => sat.newVar());
        x.push(vars);
        const w = sat.newVar();
        busy.push(w);
        for (const v of vars) sat.add([neg(2 * v), 2 * w]);
        sat.add([neg(2 * w), ...vars.map((v) => 2 * v)]);
        for (let i = 0; i < S; i++) for (let j = 0; j < i; j++) sat.add([neg(2 * vars[i]), neg(2 * vars[j])]);
      }
      this.works.push(x); this.busy.push(busy);
      this.personRules(pi, p.id);
    });

    for (const l of lines) {
      if (l.day < a || l.day > b) continue;
      const can = ward.people.flatMap((p, pi) => (!l.skill || p.skills.includes(l.skill) ? [2 * this.works[pi][l.day - a][l.shift]!] : []));
      const off = this.fact({ kind: 'cover', day: l.day, shift: ward.shifts[l.shift].id, skill: l.skill, text: coverText(ward, l, dayName) });
      // At least `need` of `can` is at most (can - need) of their negations.
      atMostWeighted(sat, can.map((c) => ({ lit: neg(c), w: 1 })), can.length - l.need, [off]);
    }

    for (const r of promises) {
      if (r.day < a || r.day > b || r.want) continue;
      const pi = ward.people.findIndex((p) => p.id === r.person), s = r.shift === null ? -1 : sIdx.get(r.shift)!;
      const text = `${ward.people[pi].name} was promised ${r.shift === null ? `${dayName(r.day)} off` : `no ${ward.shifts[s].name} on ${dayName(r.day)}`}${r.note ? ` (${r.note})` : ''}`;
      sat.add([neg(2 * (s < 0 ? this.busy[pi][r.day - a]! : this.works[pi][r.day - a][s]!)), this.fact({ kind: 'promise', person: r.person, day: r.day, shift: r.shift ?? undefined, text })]);
    }
    if (q.type !== 'fill') {
      const pi = ward.people.findIndex((p) => p.id === q.person), name = ward.people[pi].name;
      const d = q.day - a;
      if (q.type === 'on') {
        const off = this.fact({ kind: 'question', person: q.person, day: q.day, text: `${name} works ${ward.shifts[sIdx.get(q.shift)!].name} on ${dayName(q.day)}` });
        sat.add([2 * this.works[pi][d][sIdx.get(q.shift)!]!, off]);
      } else {
        const what = q.shift === undefined ? 'has' : `is kept off ${ward.shifts[sIdx.get(q.shift)!].name} on`;
        const off = this.fact({ kind: 'question', person: q.person, day: q.day, text: q.shift === undefined ? `${name} ${what} ${dayName(q.day)} off` : `${name} ${what} ${dayName(q.day)}` });
        sat.add([neg(2 * (q.shift === undefined ? this.busy[pi][d]! : this.works[pi][d][sIdx.get(q.shift)!]!)), off]);
      }
    }
  }

  /** Try the published pattern first: most questions only need a few changes to it. */
  prefer(r: Roster) {
    this.works.forEach((x, p) => x.forEach((vars, i) => {
      const s = r[p][this.a + i];
      vars.forEach((v, k) => this.sat.prefer(v!, k === s));
      this.sat.prefer(this.busy[p][i]!, s !== OFF);
    }));
    for (const l of this.facts.keys()) this.sat.prefer(l >> 1, true);
  }

  /** Assumptions that hold every day outside [lo, hi], and everything for some people, to the given roster. */
  hold(r: Roster, lo: number, hi: number, people?: Set<number>): Lit[] {
    const out: Lit[] = [];
    this.works.forEach((x, p) => x.forEach((vars, i) => {
      const d = this.a + i, s = r[p][d];
      if (d < lo || d > hi || people?.has(p)) out.push(s === OFF ? neg(2 * this.busy[p][i]!) : 2 * vars[s]!);
    }));
    return out;
  }

  roster(): Roster { return this.works.map((x) => x.map((vars) => vars.findIndex((v) => this.sat.model[v!]))); }

  switches() { return [...this.facts.keys()]; }

  /** Registers a fact. Returns the literal to add to each of its clauses, which switches them off. */
  private fact(f: Fact): Lit {
    const v = this.sat.newVar();
    this.facts.set(2 * v, f);
    return neg(2 * v);
  }

  private personRules(pi: number, id: string) {
    const { ward, sat, a, b, dayName } = this;
    const p = ward.people[pi], S = ward.shifts.length, D = ward.days;
    const name = p.name;
    const past = p.before ?? [];
    const away = new Map(ward.leave.filter((l) => l.person === id).map((l) => [l.day, l.kind]));
    const soft = (d: number) => { const k = away.get(d); return k === 'leave' || k === 'sick'; };
    const lazily = (f: Fact) => { let l: Lit | null = null; return () => (l ??= this.fact(f)); };

    for (const [d, kind] of away) if (d >= a && d <= b)
      sat.add([neg(2 * this.busy[pi][d - a]!), this.fact({ kind: 'leave', person: id, day: d, text: `${name} is ${kind === 'sick' ? 'off sick' : kind === 'leave' ? 'on leave' : 'guaranteed off'} on ${dayName(d)}` })]);
    ward.shifts.forEach((s, i) => {
      if (p.maxOf[s.id] !== 0) return;
      const off = this.fact({ kind: 'never', person: id, shift: s.id, text: `${name} does not work ${s.name}` });
      for (let d = a; d <= b; d++) sat.add([neg(2 * this.works[pi][d - a][i]!), off]);
    });

    // Literals that also reach back into the days already worked. null: outside what is modelled.
    const before = lazily({ kind: 'before', person: id, text: `what ${name} worked just before this roster` });
    const T = 'T' as const, F = 'F' as const;
    type L = Lit | typeof T | typeof F | null;
    const known = (d: number) => a === 0 && d < 0 && past.length + d >= 0;
    const busy = (d: number): L => {
      if (d >= a && d <= b) return 2 * this.busy[pi][d - a]!;
      return known(d) ? (past[past.length + d] !== null ? T : F) : null;
    };
    const on = (d: number, s: number): L => {
      if (d >= a && d <= b) return 2 * this.works[pi][d - a][s]!;
      return known(d) ? (past[past.length + d] === ward.shifts[s].id ? T : F) : null;
    };
    const not = (l: L): L => (l === T ? F : l === F ? T : l === null ? null : neg(l));
    /** Adds a clause under a rule, resolving known days. Skips it if it touches a day outside the window. */
    const rule = (lits: L[], offs: (() => Lit)[], touchesPast = false) => {
      if (lits.includes(null) || lits.includes(T)) return;
      const real = lits.filter((l): l is Lit => typeof l === 'number');
      if (!real.length) return;
      sat.add([...real, ...offs.map((o) => o()), ...(touchesPast ? [before()] : [])]);
    };

    const rest = lazily({ kind: 'rest', person: id, text: `${name} needs enough rest between shifts` });
    const lo = a === 0 ? -past.length : a;
    for (let d = Math.max(lo, a - 1); d < b; d++) for (let s = 0; s < S; s++) for (const f of ward.shifts[s].notBefore) {
      const j = ward.shifts.findIndex((x) => x.id === f);
      if (j >= 0) rule([not(on(d, s)), not(on(d + 1, j))], [rest], d < 0);
    }
    const maxRun = lazily({ kind: 'maxRun', person: id, text: `${name} works at most ${p.maxRun} days in a row` });
    for (let d = lo; d + p.maxRun <= b; d++) if (d + p.maxRun >= a)
      rule(Array.from({ length: p.maxRun + 1 }, (_, k) => not(busy(d + k))), [maxRun], d < 0);

    const nights = ward.shifts.flatMap((s, i) => (s.night ? [i] : []));
    const { maxNightRun, offAfterNights } = ward.policy;
    if (nights.length && maxNightRun < D) {
      // One night variable per day, so that any mix of night shifts counts.
      const cache = new Map<number, L>();
      const night = (d: number): L => {
        if (cache.has(d)) return cache.get(d)!;
        let l: L;
        if (d >= a && d <= b) {
          if (nights.length === 1) l = on(d, nights[0]);
          else {
            const v = sat.newVar();
            for (const n of nights) sat.add([neg(on(d, n) as Lit), 2 * v]);
            sat.add([neg(2 * v), ...nights.map((n) => on(d, n) as Lit)]);
            l = 2 * v;
          }
        } else l = known(d) ? (nights.some((n) => on(d, n) === T) ? T : F) : null;
        cache.set(d, l);
        return l;
      };
      const run = lazily({ kind: 'nightRun', person: id, text: `${name} works at most ${maxNightRun} nights in a row` });
      for (let d = lo; d + maxNightRun <= b; d++) if (d + maxNightRun >= a)
        rule(Array.from({ length: maxNightRun + 1 }, (_, k) => not(night(d + k))), [run], d < 0);
      const after = lazily({ kind: 'offAfterNights', person: id, text: `${name} needs ${plural(offAfterNights, 'day')} off after nights` });
      if (offAfterNights > p.minOff) for (let k = 1; k < offAfterNights; k++) for (let d = lo; d + k + 1 <= b; d++) {
        const gap = Array.from({ length: k }, (_, j) => d + 1 + j);
        if (d + k + 1 < a || gap.some(soft)) continue;
        rule([not(night(d)), ...gap.map(busy), not(busy(d + k + 1))], [after], d < 0);
      }
    }
    const minOff = lazily({ kind: 'minOff', person: id, text: `${name} needs at least ${plural(p.minOff, 'day')} off at a time` });
    for (let k = 1; k < p.minOff; k++) for (let d = lo; d + k + 1 <= b; d++) {
      const gap = Array.from({ length: k }, (_, j) => d + 1 + j);
      if (d + k + 1 < a || gap.some(soft)) continue;
      rule([not(busy(d)), ...gap.map(busy), not(busy(d + k + 1))], [minOff], d < 0);
    }
    const minRun = lazily({ kind: 'minRun', person: id, text: `${name} works at least ${p.minRun} days at a time` });
    for (let k = 1; k < p.minRun; k++) for (let d = lo; d + k + 1 <= b; d++) {
      if (d + k + 1 < a || soft(d) || soft(d + k + 1)) continue;
      rule([busy(d), ...Array.from({ length: k }, (_, j) => not(busy(d + 1 + j))), busy(d + k + 1)], [minRun], d < 0);
    }

    // Upper limits on totals hold inside any window too.
    const sats: Lit[] = [];
    for (let s = 5; s < D; s += 7) {
      const days = [s, s + 1].filter((d) => d >= a && d <= b && d < D);
      if (!days.length) continue;
      const v = sat.newVar();
      for (const d of days) sat.add([neg(2 * this.busy[pi][d - a]!), 2 * v]);
      sats.push(2 * v);
    }
    if (sats.length > p.maxWeekends)
      atMostWeighted(sat, sats.map((lit) => ({ lit, w: 1 })), p.maxWeekends, [this.fact({ kind: 'weekends', person: id, text: `${name} works at most ${plural(p.maxWeekends, 'weekend')}` })]);
    const n = b - a + 1, longest = Math.max(...ward.shifts.map((s) => s.minutes));
    if (n * longest > p.maxMinutes) {
      const g = ward.shifts.map((s) => s.minutes).reduce(function gcd(x: number, y: number): number { return y ? gcd(y, x % y) : x; });
      const same = ward.shifts.every((s) => s.minutes === longest);
      const items = same
        ? Array.from({ length: n }, (_, i) => ({ lit: 2 * this.busy[pi][i]!, w: longest / g }))
        : Array.from({ length: n }, (_, i) => ward.shifts.map((s, j) => ({ lit: 2 * this.works[pi][i][j]!, w: s.minutes / g }))).flat();
      atMostWeighted(sat, items, Math.floor(p.maxMinutes / g), [this.fact({ kind: 'maxHours', person: id, text: `${name} is contracted for at most ${p.maxMinutes / 60} hours` })]);
    }
    // A minimum only binds once every day is in view.
    if (n === D && p.minMinutes > 0) {
      const g = ward.shifts.map((s) => s.minutes).reduce(function gcd(x: number, y: number): number { return y ? gcd(y, x % y) : x; });
      const credited = new Map(ward.leave.filter((l) => l.person === id && l.kind !== 'off').map((l) => [l.day, l.credit ?? p.minMinutes / D]));
      const credit = [...credited.values()].reduce((x, y) => x + y, 0);
      const owed = credit ? Math.floor((p.minMinutes - credit) / g) : Math.ceil(p.minMinutes / g);
      // Count what each day falls short of the longest shift: a day off falls short by all of it.
      const items = Array.from({ length: n }, (_, i) => [
        { lit: neg(2 * this.busy[pi][i]!), w: longest / g },
        ...ward.shifts.flatMap((s, j) => (s.minutes < longest ? [{ lit: 2 * this.works[pi][i][j]!, w: (longest - s.minutes) / g }] : [])),
      ]).flat();
      atMostWeighted(sat, items, (n * longest) / g - owed, [this.fact({ kind: 'minHours', person: id, text: `${name} is owed at least ${(owed * g) / 60} hours` })]);
    }
    ward.shifts.forEach((s, i) => {
      const max = p.maxOf[s.id];
      if (max === undefined || max === 0 || max >= n) return;
      atMostWeighted(sat, Array.from({ length: n }, (_, d) => ({ lit: 2 * this.works[pi][d][i]!, w: 1 })), max, [this.fact({ kind: 'maxOf', person: id, shift: s.id, text: `${name} works at most ${max} ${s.name} shifts` })]);
    });
  }

  /** Deletes facts one at a time, keeping only those without which the request would be possible. */
  shrink(core: Lit[], deadline: number): { facts: Fact[]; minimal: boolean } {
    const rank = (l: Lit) => DROP_ORDER.indexOf(this.facts.get(l)!.kind);
    let todo = [...core].sort((x, y) => rank(x) - rank(y));
    const keep: Lit[] = [];
    let minimal = true;
    while (todo.length) {
      const l = todo.shift()!;
      if (performance.now() > deadline) { minimal = false; keep.push(l); continue; }
      const res = this.sat.solve([...keep, ...todo], 4000);
      if (res === false) {
        const used = new Set(this.sat.core);
        todo = todo.filter((x) => used.has(x));
      } else { if (res === null) minimal = false; keep.push(l); }
    }
    const order = [...DROP_ORDER].reverse();
    const facts = keep.map((l) => this.facts.get(l)!).sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind) || (x.day ?? 0) - (y.day ?? 0));
    return { facts, minimal };
  }
}

/**
 * Counting argument. Could the lines in the window be filled if the only limits were who can do what, who is away,
 * one shift a day, and how many shifts each contract holds? If a maximum flow says no, the minimum cut names a group
 * of lines and everyone able to work them, and shows the numbers do not add up.
 */
function counting(ward: Ward, q: Question, lines: Line[], a: number, b: number, dayName: (d: number) => string): Fact[] | null {
  const shortest = Math.min(...ward.shifts.map((s) => s.minutes));
  const away = new Set(ward.leave.map((l) => `${l.person}|${l.day}`));
  const skills = new Set(lines.map((l) => l.skill));
  for (const skill of skills) {
    const L = lines.filter((l) => l.skill === skill && l.day >= a && l.day <= b);
    const people = ward.people.filter((p) => !skill || p.skills.includes(skill));
    const n = b - a + 1;
    // Nodes: source, people, person-days, lines, sink.
    const P = people.length, src = 0, person = (i: number) => 1 + i, pd = (i: number, d: number) => 1 + P + i * n + (d - a), line = (j: number) => 1 + P + P * n + j, sink = 1 + P + P * n + L.length;
    const net = new Flow(sink + 1);
    people.forEach((p, i) => {
      net.edge(src, person(i), Math.min(n, Math.floor(p.maxMinutes / shortest)));
      for (let d = a; d <= b; d++) {
        if (away.has(`${p.id}|${d}`)) continue;
        if (q.type === 'off' && q.shift === undefined && q.person === p.id && q.day === d) continue;
        net.edge(person(i), pd(i, d), 1);
        L.forEach((l, j) => {
          if (l.day !== d || p.maxOf[ward.shifts[l.shift].id] === 0) return;
          if (q.type === 'off' && q.shift === ward.shifts[l.shift].id && q.person === p.id && q.day === d) return;
          if (q.type === 'on' && q.person === p.id && q.day === d && q.shift !== ward.shifts[l.shift].id) return;
          net.edge(pd(i, d), line(j), 1);
        });
      }
    });
    L.forEach((l, j) => net.edge(line(j), sink, l.need));
    const demand = L.reduce((t, l) => t + l.need, 0);
    if (net.run(src, sink) >= demand) continue;
    // Lines on the sink side of the cut nearest the sink are the ones that cannot be filled together.
    const stuck = net.reaches(sink);
    const tight = L.filter((_, j) => stuck[line(j)]);
    const total = tight.reduce((t, l) => t + l.need, 0);
    const able = people.map((p) => ({ p, days: [...new Set(tight.filter((l) => p.maxOf[ward.shifts[l.shift].id] !== 0 && !away.has(`${p.id}|${l.day}`) && !(q.type === 'off' && q.person === p.id && q.day === l.day && (q.shift === undefined || q.shift === ward.shifts[l.shift].id)) && !(q.type === 'on' && q.person === p.id && q.day === l.day && q.shift !== ward.shifts[l.shift].id)).map((l) => l.day))].length }))
      .map((x) => ({ ...x, can: Math.min(x.days, Math.floor(x.p.maxMinutes / shortest)) })).filter((x) => x.can > 0);
    const supply = able.reduce((t, x) => t + x.can, 0);
    if (supply >= total) continue;
    const out: Fact[] = [];
    if (q.type !== 'fill' && people.some((p) => p.id === q.person)) {
      const nm = ward.people.find((p) => p.id === q.person)!.name;
      out.push({ kind: 'question', person: q.person, day: q.day, text: q.type === 'on' ? `${nm} works ${ward.shifts.find((s) => s.id === q.shift)!.name} on ${dayName(q.day)}` : `${nm} is not available on ${dayName(q.day)}` });
    }
    if (tight.length <= 6) for (const l of tight) out.push({ kind: 'cover', day: l.day, shift: ward.shifts[l.shift].id, skill, text: coverText(ward, l, dayName) });
    else out.push({ kind: 'cover', skill, text: `${tight.length} shifts between ${dayName(Math.min(...tight.map((l) => l.day)))} and ${dayName(Math.max(...tight.map((l) => l.day)))} need ${total} ${skill ? `${skill} ` : ''}places filled` });
    const who = able.length <= 8 ? able.map((x) => x.p.name).join(', ') : plural(able.length, 'person', 'people');
    out.push({ kind: 'capacity', skill, text: able.length ? `Only ${who} can work ${tight.length === 1 ? 'it' : 'them'}, and together that is ${plural(supply, 'place')} for ${total} needed` : `Nobody ${skill ? `with ${skill} ` : ''}is available` });
    const names = new Set(people.map((p) => p.id));
    for (const l of ward.leave) if (names.has(l.person) && tight.some((t) => t.day === l.day && ward.people.find((p) => p.id === l.person)!.maxOf[ward.shifts[t.shift].id] !== 0) && out.length < 14)
      out.push({ kind: 'leave', person: l.person, day: l.day, text: `${ward.people.find((p) => p.id === l.person)!.name} is ${l.kind === 'sick' ? 'off sick' : l.kind === 'leave' ? 'on leave' : 'guaranteed off'} on ${dayName(l.day)}` });
    return out;
  }
  return null;
}

/** Dinic's maximum flow. */
class Flow {
  private to: number[] = [];
  private cap: number[] = [];
  private adj: number[][];
  constructor(n: number) { this.adj = Array.from({ length: n }, () => []); }
  edge(a: number, b: number, c: number) {
    this.adj[a].push(this.to.length); this.to.push(b); this.cap.push(c);
    this.adj[b].push(this.to.length); this.to.push(a); this.cap.push(0);
  }
  run(s: number, t: number): number {
    let flow = 0;
    for (;;) {
      const lvl = new Int32Array(this.adj.length).fill(-1); lvl[s] = 0;
      const queue = [s];
      for (const u of queue) for (const e of this.adj[u]) if (this.cap[e] > 0 && lvl[this.to[e]] < 0) { lvl[this.to[e]] = lvl[u] + 1; queue.push(this.to[e]); }
      if (lvl[t] < 0) return flow;
      const it = new Int32Array(this.adj.length);
      const go = (u: number, f: number): number => {
        if (u === t) return f;
        for (; it[u] < this.adj[u].length; it[u]++) {
          const e = this.adj[u][it[u]], v = this.to[e];
          if (this.cap[e] > 0 && lvl[v] === lvl[u] + 1) {
            const got = go(v, Math.min(f, this.cap[e]));
            if (got) { this.cap[e] -= got; this.cap[e ^ 1] += got; return got; }
          }
        }
        return 0;
      };
      for (let f; (f = go(s, Infinity)); ) flow += f;
    }
  }
  /** Which nodes can still push flow to t. */
  reaches(t: number): boolean[] {
    const seen = new Array<boolean>(this.adj.length).fill(false); seen[t] = true;
    const queue = [t];
    for (const u of queue) for (const e of this.adj[u]) if (this.cap[e ^ 1] > 0 && !seen[this.to[e]]) { seen[this.to[e]] = true; queue.push(this.to[e]); }
    return seen;
  }
}

/** Convenience for tests and callers: does the roster satisfy the question? */
export function grants(ward: Ward, roster: Roster, q: Question): boolean {
  if (q.type === 'fill') {
    const need = ward.cover.find((c) => c.day === q.day && c.shift === q.shift && (c.skill ?? '') === (q.skill ?? ''))!.need;
    return ward.people.filter((p, i) => roster[i][q.day] !== OFF && ward.shifts[roster[i][q.day]].id === q.shift && (!q.skill || p.skills.includes(q.skill))).length >= need;
  }
  const s = roster[ward.people.findIndex((p) => p.id === q.person)][q.day];
  if (q.type === 'on') return s !== OFF && ward.shifts[s].id === q.shift;
  return s === OFF || (q.shift !== undefined && ward.shifts[s].id !== q.shift);
}
