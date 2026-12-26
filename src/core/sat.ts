/**
 * A compact CDCL SAT solver: two watched literals, first-UIP clause learning with minimisation, VSIDS,
 * phase saving, Luby restarts, learnt-clause clean-up, and solving under assumptions.
 *
 * Assumptions are what make explanations possible. Each fact about the ward gets its own switch literal.
 * When the switches cannot all be on together, the solver reports which of them it actually used.
 *
 * Literals are 2v for "v is true" and 2v+1 for "v is false".
 */
export type Lit = number;
export const neg = (l: Lit): Lit => l ^ 1;

const UNSET = 2;

export class Sat {
  private clauses: Int32Array[] = [];
  private learnt: { c: Int32Array; act: number }[] = [];
  private watches: Int32Array[][] = [];
  private value: number[] = []; // per literal: 1 true, 0 false, UNSET
  private level: number[] = [];
  private reason: (Int32Array | null)[] = [];
  private trail: Lit[] = [];
  private limits: number[] = [];
  private head = 0;
  private activity: number[] = [];
  private bump = 1;
  private phase: number[] = [];
  private seen: number[] = [];
  private heap: number[] = [];
  private pos: number[] = [];
  private broken = false;
  conflicts = 0;
  /** After an unsatisfiable solve: the assumptions that were used. */
  core: Lit[] = [];
  /** After a satisfiable solve: value of each variable. */
  model: boolean[] = [];

  newVar(): number {
    const v = this.level.length;
    this.level.push(0); this.reason.push(null); this.activity.push(0); this.phase.push(1); this.seen.push(0);
    this.value.push(UNSET, UNSET);
    this.watches.push([], []);
    this.pos.push(-1);
    this.push(v);
    return v;
  }
  get variables() { return this.level.length; }

  /** Suggests a value to try first. */
  prefer(v: number, on: boolean) { this.phase[v] = on ? 0 : 1; }

  /** Adds a clause. Only call between solves. */
  add(lits: Lit[]) {
    if (this.broken) return;
    const out: Lit[] = [];
    for (const l of new Set(lits)) {
      if (lits.includes(neg(l)) || this.value[l] === 1) return;
      if (this.value[l] === UNSET) out.push(l);
    }
    if (!out.length) { this.broken = true; return; }
    if (out.length === 1) { this.enqueue(out[0], null); if (this.propagate()) this.broken = true; return; }
    const c = Int32Array.from(out);
    this.clauses.push(c);
    this.watch(c);
  }

  private watch(c: Int32Array) { this.watches[neg(c[0])].push(c); this.watches[neg(c[1])].push(c); }

  private enqueue(l: Lit, why: Int32Array | null) {
    this.value[l] = 1; this.value[l ^ 1] = 0;
    const v = l >> 1;
    this.level[v] = this.limits.length; this.reason[v] = why;
    this.trail.push(l);
  }

  private propagate(): Int32Array | null {
    const { value, trail } = this;
    while (this.head < trail.length) {
      const p = trail[this.head++], ws = this.watches[p], falseLit = p ^ 1;
      let keep = 0;
      next: for (let i = 0; i < ws.length; i++) {
        const c = ws[i];
        if (c[0] === falseLit) { c[0] = c[1]; c[1] = falseLit; }
        if (value[c[0]] === 1) { ws[keep++] = c; continue; }
        for (let k = 2; k < c.length; k++) {
          if (value[c[k]] !== 0) { c[1] = c[k]; c[k] = falseLit; this.watches[neg(c[1])].push(c); continue next; }
        }
        ws[keep++] = c;
        if (value[c[0]] === 0) {
          for (i++; i < ws.length; i++) ws[keep++] = ws[i];
          ws.length = keep;
          this.head = trail.length;
          return c;
        }
        this.enqueue(c[0], c);
      }
      ws.length = keep;
    }
    return null;
  }

  private cancel(to: number) {
    if (this.limits.length <= to) return;
    const start = this.limits[to];
    for (let i = this.trail.length - 1; i >= start; i--) {
      const l = this.trail[i], v = l >> 1;
      this.value[l] = this.value[l ^ 1] = UNSET;
      this.phase[v] = l & 1;
      this.reason[v] = null;
      if (this.pos[v] < 0) this.push(v);
    }
    this.trail.length = start; this.limits.length = to; this.head = start;
  }

  private bumpVar(v: number) {
    if ((this.activity[v] += this.bump) > 1e100) {
      for (let i = 0; i < this.activity.length; i++) this.activity[i] *= 1e-100;
      this.bump *= 1e-100;
    }
    if (this.pos[v] >= 0) this.up(this.pos[v]);
  }

  private analyse(conflict: Int32Array): [Int32Array, number] {
    const { seen, level, trail } = this;
    const out: Lit[] = [0], touched: number[] = [];
    let open = 0, p = -1, i = trail.length - 1;
    let c: Int32Array | null = conflict;
    for (;;) {
      for (const q of c!) {
        if (q === p) continue;
        const v = q >> 1;
        if (seen[v] || level[v] === 0) continue;
        seen[v] = 1; touched.push(v); this.bumpVar(v);
        if (level[v] >= this.limits.length) open++; else out.push(q);
      }
      while (!seen[trail[i] >> 1]) i--;
      p = trail[i--];
      c = this.reason[p >> 1];
      seen[p >> 1] = 0;
      if (--open === 0) break;
    }
    out[0] = p ^ 1;
    // Drop literals already implied by the others.
    const kept = out.filter((l, k) => {
      if (k === 0) return true;
      const why = this.reason[l >> 1];
      if (!why) return true;
      for (const q of why) if (q >> 1 !== l >> 1 && !seen[q >> 1] && level[q >> 1] > 0) return true;
      return false;
    });
    for (const v of touched) seen[v] = 0;
    let back = 0;
    for (let k = 1; k < kept.length; k++) if (level[kept[k] >> 1] > back) { back = level[kept[k] >> 1]; [kept[1], kept[k]] = [kept[k], kept[1]]; }
    return [Int32Array.from(kept), back];
  }

  /** Assumption `a` is already false. Traces that back to the assumptions responsible. */
  private blame(a: Lit): Lit[] {
    const out = [a], { seen } = this;
    if (this.level[a >> 1] === 0) return out;
    seen[a >> 1] = 1;
    for (let i = this.trail.length - 1; i >= this.limits[0]; i--) {
      const l = this.trail[i], v = l >> 1;
      if (!seen[v]) continue;
      const why = this.reason[v];
      if (!why) out.push(l);
      else for (const q of why) if (this.level[q >> 1] > 0 && q >> 1 !== v) seen[q >> 1] = 1;
      seen[v] = 0;
    }
    return out;
  }

  private reduce() {
    this.learnt.sort((a, b) => a.act - b.act);
    const locked = new Set(this.reason.filter(Boolean));
    const half = this.learnt.length >> 1, dead = new Set<Int32Array>();
    this.learnt = this.learnt.filter((x, i) => {
      if (i >= half || x.c.length <= 3 || locked.has(x.c)) return true;
      dead.add(x.c);
      return false;
    });
    for (let l = 0; l < this.watches.length; l++) this.watches[l] = this.watches[l].filter((c) => !dead.has(c));
  }

  /** true: satisfiable. false: not, see core. null: gave up after maxConflicts. */
  solve(assumptions: Lit[] = [], maxConflicts = Infinity): boolean | null {
    this.core = [];
    if (this.broken) return false;
    this.cancel(0);
    let used = 0, restart = 0, budget = 100 * luby(0), cap = Math.max(2000, this.clauses.length / 3);
    for (;;) {
      const conflict = this.propagate();
      if (conflict) {
        this.conflicts++; used++; budget--;
        if (!this.limits.length) { this.broken = true; return false; }
        const [c, back] = this.analyse(conflict);
        this.cancel(back);
        if (c.length === 1) this.enqueue(c[0], null);
        else { this.learnt.push({ c, act: this.conflicts - 40 * c.length }); this.watch(c); this.enqueue(c[0], c); }
        this.bump /= 0.95;
        continue;
      }
      if (used >= maxConflicts) { this.cancel(0); return null; }
      if (budget <= 0) { budget = 100 * luby(++restart); this.cancel(0); continue; }
      if (this.learnt.length > cap) { this.reduce(); cap *= 1.1; }
      let pick = -1;
      while (this.limits.length < assumptions.length) {
        const a = assumptions[this.limits.length];
        if (this.value[a] === 1) this.limits.push(this.trail.length);
        else if (this.value[a] === 0) { this.core = this.blame(a); this.cancel(0); return false; }
        else { pick = a; break; }
      }
      if (pick < 0) {
        while (this.heap.length) { const v = this.pop(); if (this.value[2 * v] === UNSET) { pick = 2 * v + this.phase[v]; break; } }
        if (pick < 0) {
          this.model = Array.from({ length: this.variables }, (_, v) => this.value[2 * v] === 1);
          this.cancel(0);
          return true;
        }
      }
      this.limits.push(this.trail.length);
      this.enqueue(pick, null);
    }
  }

  // Binary heap of variables by activity.
  private less(a: number, b: number) { return this.activity[a] > this.activity[b]; }
  private push(v: number) { this.pos[v] = this.heap.length; this.heap.push(v); this.up(this.pos[v]); }
  private up(i: number) {
    const v = this.heap[i];
    while (i > 0) { const j = (i - 1) >> 1; if (!this.less(v, this.heap[j])) break; this.heap[i] = this.heap[j]; this.pos[this.heap[i]] = i; i = j; }
    this.heap[i] = v; this.pos[v] = i;
  }
  private pop(): number {
    const top = this.heap[0], v = this.heap.pop()!;
    this.pos[top] = -1;
    if (this.heap.length) {
      let i = 0;
      for (;;) {
        let j = 2 * i + 1;
        if (j >= this.heap.length) break;
        if (j + 1 < this.heap.length && this.less(this.heap[j + 1], this.heap[j])) j++;
        if (!this.less(this.heap[j], v)) break;
        this.heap[i] = this.heap[j]; this.pos[this.heap[i]] = i; i = j;
      }
      this.heap[i] = v; this.pos[v] = i;
    }
    return top;
  }
}

/** 1 1 2 1 1 2 4 1 1 2 1 1 2 4 8 ... */
function luby(i: number): number {
  let size = 1, seq = 0;
  while (size < i + 1) { seq++; size = 2 * size + 1; }
  while (size - 1 !== i) { size = (size - 1) >> 1; seq--; i %= size; }
  return 2 ** seq;
}

/** At most k of the literals, by a sequential counter. Clauses that enforce it carry `unless`. */
export function atMost(sat: Sat, lits: Lit[], k: number, unless: Lit[]) {
  atMostWeighted(sat, lits.map((lit) => ({ lit, w: 1 })), k, unless);
}

/** Sum of weights of true literals is at most k. */
export function atMostWeighted(sat: Sat, items: { lit: Lit; w: number }[], k: number, unless: Lit[]) {
  if (items.reduce((a, x) => a + x.w, 0) <= k) return;
  if (k < 0) { sat.add(unless); return; }
  let prev: number[] = []; // prev[j]: the running sum is at least j+1
  for (let i = 0; i < items.length; i++) {
    const { lit, w } = items[i];
    if (w > k) { sat.add([neg(lit), ...unless]); continue; }
    if (prev[k - w] !== undefined) sat.add([neg(lit), neg(2 * prev[k - w]), ...unless]);
    if (i === items.length - 1) break;
    const reach = Math.min(k, prev.length + w);
    const cur = Array.from({ length: reach }, () => sat.newVar());
    for (let j = 0; j < reach; j++) {
      if (j < prev.length) sat.add([neg(2 * prev[j]), 2 * cur[j]]);
      if (j < w) sat.add([neg(lit), 2 * cur[j]]);
      else if (prev[j - w] !== undefined) sat.add([neg(lit), neg(2 * prev[j - w]), 2 * cur[j]]);
    }
    prev = cur;
  }
}
