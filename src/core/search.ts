import { OFF, type Roster } from './model.ts';
import type { Compiled, CPerson } from './compile.ts';

/** Penalty per missing unit of contracted hours when a contract simply cannot be met. */
const SHORT_HOURS = 2000;
const BIG = 1e15;

export interface Progress { cost: number; ms: number; iterations: number }

/** Small fast seeded generator (mulberry32), so every run can be repeated exactly. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Roster optimiser: large neighbourhood search around an exact dynamic program.
 *
 * One move takes a few people off part of the roster and puts them back one at a time. Each return is solved
 * *exactly*: given what everyone else is doing, the dynamic program walks the person's rule automaton day by day
 * and finds the cheapest legal pattern out of the astronomically many available. Everyone's personal rules
 * therefore hold at every step, and the search only has to trade off cover, requests, fairness and fatigue.
 * Simulated annealing decides whether to keep the result.
 */
export class Optimiser {
  readonly c: Compiled;
  /** Symbol per person and day: 0 off, s+1 shift s. */
  x: Int8Array;
  readonly count: Float64Array;
  readonly personCost: Float64Array;
  coverCost = 0;
  best: Int8Array;
  bestCost = Infinity;
  iterations = 0;
  /** People for whom no legal pattern exists, given what is locked. */
  readonly stuck = new Set<number>();
  /** No legal roster can cost less than this. Proven by Lagrangian duality, see improveBound. */
  lowerBound = -Infinity;
  /** What one more person on each cover line is really worth, once knock-on effects are counted. */
  private dual: Float64Array;
  private dualX: Int8Array | null = null;
  /** How far above the current floor the subgradient step aims. */
  private reach = 0;
  /** While re-rostering: dual price for a line that still needs people, the plain overstaffing penalty otherwise. */
  private blend = false;
  private stall = 0;
  private direction: Float64Array;
  private trial: Float64Array;
  private pricing: 'marginal' | 'dual' = 'marginal';
  private rand: () => number;
  private startedAt = 0;
  private curve: Progress[] = [];
  private temp = NaN;

  // Scratch space for the dynamic program, grown on demand.
  private val = new Float64Array(0);
  private stamp = new Int32Array(0);
  private back = new Int32Array(0);
  private pick = new Int8Array(0);
  private tick = 0;
  private price: Float64Array;
  private tail = new Int32Array(0);
  /** Cheapest finish from each (day, automaton state), ignoring all totals: a lower bound for pruning. */
  private least = new Float64Array(0);
  /** Which counters the current solve tracks. Cost-free ones join only if an answer overruns them. */
  private tight = new Uint8Array(64);
  private countBuf = new Int32Array(64);
  private classPick = new Int16Array(0);
  private classPrice = new Float64Array(0);
  private listA = new Int32Array(0);
  private listB = new Int32Array(0);

  constructor(c: Compiled, seed = 1, initial?: Roster) {
    this.c = c;
    this.rand = rng(seed);
    this.x = new Int8Array(c.P * c.D);
    this.best = new Int8Array(c.P * c.D);
    this.count = new Float64Array(c.need.length);
    this.personCost = new Float64Array(c.P);
    this.price = new Float64Array(c.D * (c.S + 1));
    this.dual = new Float64Array(c.need.length);
    this.trial = new Float64Array(c.need.length);
    this.direction = new Float64Array(c.need.length);
    for (let i = 0; i < c.need.length; i++) this.coverCost += c.under[i] * c.need[i];
    if (initial) initial.forEach((row, p) => row.forEach((s, d) => { this.x[p * c.D + d] = s === OFF ? 0 : s + 1; }));
    for (let p = 0; p < c.P; p++) {
      this.addCover(p, 0, c.D, 1);
      this.personCost[p] = this.costOf(p);
    }
  }

  get cost() {
    let t = this.coverCost;
    for (let p = 0; p < this.c.P; p++) t += this.personCost[p];
    return t;
  }

  private addCover(p: number, a: number, b: number, sign: 1 | -1) {
    const { D, S, rowsOf, need, under, over } = this.c;
    for (let d = a; d < b; d++) {
      const sym = this.x[p * D + d];
      if (!sym) continue;
      for (const r of rowsOf[p][d * S + sym - 1]) {
        const n = this.count[r];
        this.coverCost -= n < need[r] ? under[r] * (need[r] - n) : over[r] * (n - need[r]);
        const m = (this.count[r] = n + sign);
        this.coverCost += m < need[r] ? under[r] * (need[r] - m) : over[r] * (m - need[r]);
      }
    }
  }

  /** Full cost of one person's current pattern: BIG for each broken rule. */
  costOf(p: number): number {
    const { D, S, pref, absent, units, people } = this.c;
    const me = people[p], { next, cost, works } = me.auto, width = S + 2;
    let q = me.auto.start, total = 0, mins = 0, wk = 0;
    const counts = me.counters.map(() => 0);
    for (let d = 0; d < D; d++) {
      const sym = this.x[p * D + d];
      total += Math.min(pref[(p * D + d) * (S + 1) + sym], BIG);
      const e = q * width + (absent[p * D + d] && sym === 0 ? width - 1 : sym);
      if (next[e] < 0) { total += BIG; q = next[q * width + width - 1]; continue; }
      if (sym) {
        mins += units[sym - 1];
        me.counters.forEach((k, i) => { counts[i] += k.inSet[sym - 1]; });
        const wd = d % 7;
        if (wd === 5 || (wd === 6 && !(d > 0 && works[q]))) wk++;
      }
      total += cost[e];
      q = next[e];
    }
    if (mins > me.maxUnits || wk > me.maxWeekends) total += BIG;
    if (mins < me.minUnits) total += SHORT_HOURS * (me.minUnits - mins);
    if (me.weekendCost) total += me.weekendCost[wk];
    me.counters.forEach((k, i) => { total += counts[i] > k.max ? BIG : k.endCost ? k.endCost[counts[i]] : 0; });
    return total;
  }

  /** What each choice would cost this person on each day of [a, b), given everyone else. */
  private setPrices(p: number, a: number, b: number, noise: number) {
    const dual = this.pricing === 'dual' ? this.dual : null;
    const { D, S, pref, rowsOf, need, under, over } = this.c;
    const W = S + 1, rows = rowsOf[p];
    for (let d = a; d < b; d++) {
      const base = (p * D + d) * W;
      this.price[d * W] = pref[base];
      for (let s = 0; s < S; s++) {
        let v = pref[base + s + 1];
        if (v < Infinity) {
          if (dual && !this.blend) for (const r of rows[d * S + s]) v += dual[r];
          else if (dual) for (const r of rows[d * S + s]) v += this.count[r] < need[r] ? dual[r] : over[r];
          else for (const r of rows[d * S + s]) v += this.count[r] < need[r] ? -under[r] : over[r];
          if (noise) v += (this.rand() - 0.5) * noise;
        }
        this.price[d * W + s + 1] = v;
      }
    }
  }

  /**
   * Finds the cheapest legal pattern for person p on days [a, b), keeping the rest of their roster.
   * Writes it to x and returns true, or returns false if there is none. Cover must already exclude the window.
   */
  private solve(p: number, a: number, b: number, noise: number): boolean {
    this.setPrices(p, a, b, noise);
    const me = this.c.people[p];
    const tight = this.tight;
    for (let i = 0; i < me.counters.length; i++) tight[i] = me.counters[i].endCost ? 1 : 0;
    const bound = this.boundOf(me, p, a, b);
    let soft = false;
    for (;;) {
      const hit = this.dp(me, p, a, b, soft, bound);
      if (hit === -1) return true;
      if (hit >= 0) tight[hit] = 1;
      else if (soft) return false;
      else soft = true;
    }
  }

  /** What the person's current pattern costs in the window at today's prices: anything dearer can be cut. */
  private boundOf(me: CPerson, p: number, a: number, b: number): number {
    if (!(this.personCost[p] < SHORT_HOURS)) return Infinity;
    const { D, S, absent } = this.c, { next, cost, works } = me.auto, width = S + 2, base = p * D, x = this.x;
    let q = me.auto.start, v = 0, wk = 0;
    const n = this.countBuf;
    for (let i = 0; i < me.counters.length; i++) n[i] = 0;
    for (let d = 0; d < D; d++) {
      const sym = x[base + d], e = q * width + (sym === 0 && absent[base + d] ? width - 1 : sym);
      if (d >= a && d < b) v += this.price[d * (S + 1) + sym] + cost[e];
      if (sym) {
        for (let i = 0; i < me.counters.length; i++) n[i] += me.counters[i].inSet[sym - 1];
        if (d % 7 === 5 || (d % 7 === 6 && !(d > 0 && works[q]))) wk++;
      }
      q = next[e];
    }
    if (me.weekendCost) v += me.weekendCost[wk];
    for (let i = 0; i < me.counters.length; i++) { const k = me.counters[i]; if (k.endCost) v += k.endCost[n[i]]; }
    return v + 1e-7;
  }

  /** -1 solved, -2 no solution, otherwise the index of an untracked counter that the answer overran. */
  private dp(me: CPerson, p: number, a: number, b: number, soft: boolean, bound: number): number {
    const { D, S, absent, units } = this.c;
    const { next, cost: edge, works, size: Q } = me.auto;
    const width = S + 2, W = S + 1, x = this.x, len = b - a, base = p * D;

    // Everything outside the window is fixed: collect its totals.
    let q0 = me.auto.start, mins = 0, wk = 0;
    const nK = me.counters.length;
    const fixed = new Array<number>(nK).fill(0);
    const tally = (d: number, q: number) => {
      const sym = x[base + d];
      if (sym) {
        mins += units[sym - 1];
        for (let i = 0; i < nK; i++) fixed[i] += me.counters[i].inSet[sym - 1];
        if (d % 7 === 5 || (d % 7 === 6 && !(d > 0 && works[q]))) wk++;
      }
      return next[q * width + (sym === 0 && absent[base + d] ? width - 1 : sym)];
    };
    for (let d = 0; d < a; d++) { q0 = tally(d, q0); if (q0 < 0) return -2; }

    // Which automaton states may we leave the window in, and with how many weekends after?
    if (this.tail.length < (len + 1) * Q) { this.tail = new Int32Array((len + 1) * Q * 2); this.least = new Float64Array((len + 1) * Q * 2); }
    const tail = this.tail, least = this.least;
    least.fill(0, len * Q, len * Q + Q);
    if (b < D) {
      let q = 0;
      // Weekend windows are cut on Mondays, so the count after b does not depend on the state at b.
      for (let d = b; d < D; d++) {
        const sym = x[base + d];
        if (sym) {
          mins += units[sym - 1];
          for (let i = 0; i < nK; i++) fixed[i] += me.counters[i].inSet[sym - 1];
          if (d % 7 === 5 || (d % 7 === 6 && !x[base + d - 1])) wk++;
        }
      }
      for (let s = 0; s < Q; s++) {
        q = s;
        for (let d = b; d < D && q >= 0; d++) {
          const sym = x[base + d];
          q = next[q * width + (sym === 0 && absent[base + d] ? width - 1 : sym)];
        }
        tail[len * Q + s] = q >= 0 ? 0 : -1;
      }
    } else tail.fill(0, len * Q, len * Q + Q);

    const cls = me.classes, nC = cls.length;
    const price = this.price;
    if (this.classPick.length < len * nC) { this.classPick = new Int16Array(len * nC * 2); this.classPrice = new Float64Array(len * nC * 2); }
    const bestS = this.classPick, bestV = this.classPrice;
    for (let i = 0; i < len; i++) for (let k = 0; k < nC; k++) {
      let bv = Infinity, bs = -1;
      for (const s of cls[k].members) { const v = price[(a + i) * W + s + 1]; if (v < bv) { bv = v; bs = s; } }
      bestS[i * nC + k] = bs; bestV[i * nC + k] = bv;
    }
    // tail[i][q]: most units still workable from state q at day i, or -1 for a dead end. Prunes both ways.
    for (let i = len - 1; i >= 0; i--) {
      const offSym = absent[base + a + i] ? width - 1 : 0;
      const canRest = price[(a + i) * W] < Infinity;
      for (let q = 0; q < Q; q++) {
        let t = -1, h = Infinity;
        const o = next[q * width + offSym];
        if (o >= 0 && canRest) {
          t = tail[(i + 1) * Q + o];
          if (t >= 0) h = price[(a + i) * W] + edge[q * width + offSym] + least[(i + 1) * Q + o];
        }
        for (let k = 0; k < nC; k++) {
          if (bestV[i * nC + k] === Infinity) continue;
          const n = next[q * width + cls[k].column];
          if (n < 0) continue;
          const u = tail[(i + 1) * Q + n];
          if (u < 0) continue;
          if (u + cls[k].units > t) t = u + cls[k].units;
          const v = bestV[i * nC + k] + edge[q * width + cls[k].column] + least[(i + 1) * Q + n];
          if (v < h) h = v;
        }
        tail[i * Q + q] = t;
        least[i * Q + q] = h;
      }
    }
    if (tail[q0] < 0) return -2;

    // State layout: automaton x units x weekends x tracked counters.
    const maxU = me.maxUnits - mins, minU = soft ? -1 : me.minUnits - mins;
    if (maxU < 0) return -2;
    const nU = maxU + 1;
    const nW = Math.min(me.maxWeekends - wk, Math.ceil(len / 7) + 1) + 1;
    if (nW <= 0) return -2;
    let N = Q * nU * nW;
    const tracked: { inSet: Uint8Array; stride: number; cap: number; fixed: number; end: Float64Array | null }[] = [];
    for (let i = 0; i < nK; i++) {
      const k = me.counters[i];
      if (!this.tight[i]) continue;
      const cap = Math.min(k.max - fixed[i], len);
      if (cap < 0) return -2;
      tracked.push({ inSet: k.inSet, stride: N, cap, fixed: fixed[i], end: k.endCost });
      N *= cap + 1;
    }
    const nT = tracked.length;
    if (this.val.length < 2 * N) { this.val = new Float64Array(2 * N); this.stamp = new Int32Array(2 * N); }
    if (this.back.length < (len + 1) * N) { this.back = new Int32Array((len + 1) * N); this.pick = new Int8Array((len + 1) * N); }
    const { val, stamp, back, pick } = this;
    const QU = Q * nU;
    if (this.listA.length < N) { this.listA = new Int32Array(N); this.listB = new Int32Array(N); }
    let frontier = this.listA, out = this.listB, size = 1;
    frontier[0] = q0;
    val[0 + q0] = 0;
    stamp[q0] = ++this.tick;

    for (let i = 0; i < len; i++) {
      const d = a + i, wd = d % 7, from = (i & 1) * N, to = N - from, t = ++this.tick;
      const layer = (i + 1) * N;
      let made = 0;
      const offSym = absent[base + d] ? width - 1 : 0;
      const offPrice = price[d * W];
      for (let f = 0; f < size; f++) {
        const st = frontier[f], v = val[from + st];
        const q = st % Q, u = ((st % QU) / Q) | 0;
        const o = next[q * width + offSym];
        if (o >= 0 && offPrice < Infinity) {
          const left = tail[(i + 1) * Q + o];
          if (left >= 0 && u + left >= minU) {
            const ns = st - q + o, nv = v + offPrice + edge[q * width + offSym];
            if (nv + least[(i + 1) * Q + o] > bound) { /* cannot beat what they already have */ }
            else if (stamp[to + ns] !== t) { stamp[to + ns] = t; val[to + ns] = nv; back[layer + ns] = st; pick[layer + ns] = 0; out[made++] = ns; }
            else if (nv < val[to + ns]) { val[to + ns] = nv; back[layer + ns] = st; pick[layer + ns] = 0; }
          }
        }
        classes: for (let k = 0; k < nC; k++) {
          const pv = bestV[i * nC + k];
          if (pv === Infinity) continue;
          const c = cls[k], n = next[q * width + c.column];
          if (n < 0) continue;
          const nu = u + c.units;
          if (nu > maxU) continue;
          const left = tail[(i + 1) * Q + n];
          if (left < 0 || nu + left < minU) continue;
          const nv = v + pv + edge[q * width + c.column];
          if (nv + least[(i + 1) * Q + n] > bound) continue;
          let ns = st - q + n + c.units * Q;
          if (wd === 5 || (wd === 6 && !(d > 0 && works[q]))) {
            if ((((st / QU) | 0) % nW) + 1 >= nW) continue;
            ns += QU;
          }
          const s = bestS[i * nC + k];
          for (let j = 0; j < nT; j++) {
            const T = tracked[j];
            if (!T.inSet[s]) continue;
            if ((((st / T.stride) | 0) % (T.cap + 1)) >= T.cap) continue classes;
            ns += T.stride;
          }
          if (stamp[to + ns] !== t) { stamp[to + ns] = t; val[to + ns] = nv; back[layer + ns] = st; pick[layer + ns] = s + 1; out[made++] = ns; }
          else if (nv < val[to + ns]) { val[to + ns] = nv; back[layer + ns] = st; pick[layer + ns] = s + 1; }
        }
      }
      const swap = frontier; frontier = out; out = swap; size = made;
      if (!made) return -2;
    }

    const from = (len & 1) * N;
    let bv = Infinity, bs = -1;
    for (let f = 0; f < size; f++) {
      const st = frontier[f];
      let v = val[from + st];
      const u = ((st % QU) / Q) | 0;
      if (u + mins < me.minUnits) v += SHORT_HOURS * (me.minUnits - mins - u);
      if (me.weekendCost) v += me.weekendCost[wk + (((st / QU) | 0) % nW)];
      for (const T of tracked) if (T.end) v += T.end[T.fixed + (((st / T.stride) | 0) % (T.cap + 1))];
      if (v < bv) { bv = v; bs = st; }
    }
    if (bs < 0) return -2;
    const saved = x.slice(base + a, base + b);
    for (let i = len; i > 0; i--) { x[base + a + i - 1] = pick[i * N + bs]; bs = back[i * N + bs]; }
    // Counters without a cost are only tracked once they have been overrun: most never are.
    for (let i = 0; i < nK; i++) {
      if (this.tight[i]) continue;
      let n = fixed[i];
      for (let d = a; d < b; d++) { const sym = x[base + d]; if (sym) n += me.counters[i].inSet[sym - 1]; }
      if (n > me.counters[i].max) { x.set(saved, base + a); return i; }
    }
    return -1;
  }

  /** Builds a first roster, hardest-to-place people first. */
  private construct() {
    const { P, D } = this.c;
    const order = Array.from({ length: P }, (_, i) => i).sort((a, b) => this.c.people[a].classes.length - this.c.people[b].classes.length);
    for (const p of order) {
      this.addCover(p, 0, D, -1);
      this.x.fill(0, p * D, (p + 1) * D);
      let ok = true;
      // Very long rosters are laid down a few weeks at a time.
      if (D <= 42) ok = this.solve(p, 0, D, 0);
      else ok = this.constructLong(p);
      if (!ok) this.stuck.add(p);
      this.addCover(p, 0, D, 1);
      this.personCost[p] = this.costOf(p);
    }
  }

  private constructLong(p: number): boolean {
    const { D } = this.c;
    const me = this.c.people[p];
    if (me.auto.size * (me.maxUnits + 1) * (me.maxWeekends + 1) * D < 4e7) return this.solve(p, 0, D, 0);
    // Pace hours and weekends evenly across blocks, then let the search even things out.
    const { minUnits, maxUnits, maxWeekends } = me;
    let ok = true;
    for (let a = 0; a < D; a += 28) {
      const b = Math.min(D, a + 28), f = b / D;
      me.minUnits = b === D ? minUnits : Math.floor(minUnits * f) - 1;
      me.maxUnits = b === D ? maxUnits : Math.ceil(maxUnits * f);
      me.maxWeekends = b === D ? maxWeekends : Math.ceil(maxWeekends * f);
      if (!this.solve(p, a, b, 0)) { ok = false; break; }
    }
    Object.assign(me, { minUnits, maxUnits, maxWeekends });
    return ok;
  }

  private keep() {
    const cost = this.cost;
    if (cost < this.bestCost - 1e-6) {
      this.bestCost = cost;
      this.best.set(this.x);
      this.curve.push({ cost, ms: performance.now() - this.startedAt, iterations: this.iterations });
      return true;
    }
    return false;
  }

  /** People worth moving together: someone tied to a costly cover line, then others who could trade with them. */
  private choose(k: number, a: number, b: number, out: number[]) {
    const { P, S, need, rowDay, rowsOf } = this.c;
    out.length = 0;
    const r = this.rand;
    if (r() < 0.5) {
      // Find a line in the window that is off target, and take someone who counts towards it.
      const R = need.length;
      let row = -1;
      for (let t = 0; t < 40; t++) {
        const i = (r() * R) | 0;
        if (rowDay[i] >= a && rowDay[i] < b && this.count[i] !== need[i]) { row = i; break; }
      }
      if (row >= 0) for (let t = 0; t < 30 && !out.length; t++) {
        const p = (r() * P) | 0;
        const d = rowDay[row];
        for (let s = 0; s < S; s++) if (rowsOf[p][d * S + s].includes(row) && this.c.pref[(p * this.c.D + d) * (S + 1) + s + 1] < Infinity) { out.push(p); break; }
      }
    }
    while (out.length < Math.min(k, P)) {
      const p = (r() * P) | 0;
      if (!out.includes(p)) out.push(p);
    }
  }

  /**
   * Runs for the given number of milliseconds and returns the best cost so far. Can be called again to continue:
   * `progress` (0 to 1) places this slice on the cooling schedule.
   */
  run(ms: number, span: [number, number] = [0, 1], onBest?: (p: Progress) => void): number {
    const { P, D } = this.c;
    const t0 = performance.now();
    if (!this.startedAt) this.startedAt = t0;
    if (this.bestCost === Infinity) {
      if (this.x.every((v) => v === 0) || this.cost >= BIG) this.construct();
      this.keep();
      onBest?.(this.curve[this.curve.length - 1]);
    }
    const r = this.rand;
    const maxCover = this.c.under.reduce((a, b) => Math.max(a, b), 1);
    const T0 = maxCover * 0.12, T1 = maxCover * 0.004;
    const saved = new Int8Array(P * D), people: number[] = [];
    for (;;) {
      const el = performance.now() - t0;
      if (el >= ms) break;
      const f = span[0] + (span[1] - span[0]) * (el / ms);
      this.temp = T0 * (T1 / T0) ** f;
      for (let inner = 0; inner < 8; inner++) {
        this.iterations++;
        const weeks = Math.ceil(D / 7);
        const w = Math.min(weeks, r() < 0.5 ? 1 + ((r() * 2) | 0) : 2 + ((r() * 3) | 0));
        const w0 = (r() * (weeks - w + 1)) | 0;
        const a = w0 * 7, b = Math.min(D, (w0 + w) * 7);
        const u = r();
        const k = u < 0.12 ? 1 : u < 0.6 ? 2 : u < 0.88 ? 3 : 4 + ((r() * 3) | 0);
        this.choose(k, a, b, people);
        const before = this.cost;
        for (const p of people) {
          saved.set(this.x.subarray(p * D + a, p * D + b), p * D + a);
          this.addCover(p, a, b, -1);
        }
        const oldCosts = people.map((p) => this.personCost[p]);
        const order = people.slice();
        for (let i = order.length - 1; i > 0; i--) { const j = (r() * (i + 1)) | 0; [order[i], order[j]] = [order[j], order[i]]; }
        const noise = r() < 0.5 ? this.temp * 2 : 0;
        // Everyone but the last is placed at the dual prices, which already know what others could do instead.
        const guided = this.dualX !== null && r() < 0.7;
        for (const p of order) {
          this.blend = guided;
          this.pricing = guided && p !== order[order.length - 1] ? 'dual' : 'marginal';
          if (!this.solve(p, a, b, noise)) this.x.set(saved.subarray(p * D + a, p * D + b), p * D + a);
          this.addCover(p, a, b, 1);
          this.personCost[p] = this.costOf(p);
        }
        this.pricing = 'marginal';
        this.blend = false;
        const delta = this.cost - before;
        if (delta > 0 && r() >= Math.exp(-delta / this.temp)) {
          people.forEach((p, i) => {
            this.addCover(p, a, b, -1);
            this.x.set(saved.subarray(p * D + a, p * D + b), p * D + a);
            this.addCover(p, a, b, 1);
            this.personCost[p] = oldCosts[i];
          });
        } else if (delta < 0 && this.keep()) onBest?.(this.curve[this.curve.length - 1]);
      }
    }
    return this.bestCost;
  }

  /**
   * Lagrangian relaxation. Drop the link between people and cover, and charge a price for each line instead.
   * The problem then falls apart into one exact dynamic program per person, and for *any* prices
   *
   *     sum over people of (cheapest pattern at those prices)  -  sum over lines of price x need
   *
   * can never exceed the cost of the best legal roster. Subgradient steps look for the prices that push
   * this floor as high as possible.
   */
  improveBound(ms: number, onStep?: (lower: number) => void): number {
    const { P, D, S, rowsOf, need, under, over } = this.c;
    const R = need.length, t0 = performance.now();
    if (this.stuck.size) return this.lowerBound;
    if (!this.dualX) this.dualX = this.x.slice();
    if (!this.reach) this.reach = 0.5 * Math.abs(this.bestCost);
    const real = this.x, realPrices = this.dual;
    const got = new Float64Array(R);
    this.x = this.dualX;
    this.pricing = 'dual';
    this.dual = this.trial;
    try {
      while (performance.now() - t0 < ms && this.reach > 1e-4 * Math.abs(this.bestCost)) {
        let total = 0;
        got.fill(0);
        for (let p = 0; p < P; p++) {
          if (!this.solve(p, 0, D, 0)) return this.lowerBound;
          total += this.boundOf(this.c.people[p], p, 0, D) - 1e-7;
          for (let d = 0; d < D; d++) { const sym = this.x[p * D + d]; if (sym) for (const r of rowsOf[p][d * S + sym - 1]) got[r]++; }
          if (performance.now() - t0 > ms * 1.5) return this.lowerBound;
        }
        for (let r = 0; r < R; r++) total -= this.trial[r] * need[r];
        if (total > this.lowerBound) {
          if (total > this.lowerBound + this.reach * 0.1) this.reach *= 1.1;
          this.stall = 0;
          this.lowerBound = total;
          realPrices.set(this.trial);
          onStep?.(total);
        } else if (++this.stall >= 10) {
          this.reach *= 0.5;
          this.stall = 0;
        }
        let norm = 0;
        for (let r = 0; r < R; r++) {
          const g = got[r] - need[r];
          this.direction[r] = g + 0.6 * this.direction[r];
          norm += this.direction[r] ** 2;
        }
        if (norm < 1e-9) break;
        const step = (this.lowerBound + this.reach - total) / norm;
        for (let r = 0; r < R; r++) this.trial[r] = Math.max(-under[r], Math.min(over[r], this.trial[r] + step * this.direction[r]));
      }
    } finally {
      this.x = real;
      this.dual = realPrices;
      this.pricing = 'marginal';
    }
    return this.lowerBound;
  }

  get history(): readonly Progress[] { return this.curve; }

  bestRoster(): Roster {
    const { P, D } = this.c;
    return Array.from({ length: P }, (_, p) => Array.from({ length: D }, (_, d) => this.best[p * D + d] - 1));
  }
}
