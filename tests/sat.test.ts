import { describe, expect, it } from 'vitest';
import { atMostWeighted, neg, Sat } from '../src/core/sat.ts';
import { rng } from '../src/core/search.ts';

const holds = (clauses: number[][], bits: number) => clauses.every((c) => c.some((l) => ((bits >> (l >> 1)) & 1) === (l & 1 ? 0 : 1)));

describe('SAT solver', () => {
  it('agrees with brute force on 3000 random formulas, with sound cores', () => {
    const r = rng(7);
    let sat = 0, unsat = 0;
    for (let t = 0; t < 3000; t++) {
      const n = 4 + ((r() * 7) | 0), m = (n * (2 + r() * 4)) | 0;
      const clauses = Array.from({ length: m }, () => Array.from({ length: 1 + ((r() * 3) | 0) + (r() < 0.8 ? 1 : 0) }, () => (r() * 2 * n) | 0));
      const assume = Array.from({ length: (r() * 4) | 0 }, () => (r() * 2 * n) | 0);
      const s = new Sat();
      for (let i = 0; i < n; i++) s.newVar();
      clauses.forEach((c) => s.add(c));
      for (const a of [assume, [], assume.slice(1)]) {
        const all = [...clauses, ...a.map((l) => [l])];
        let any = false;
        for (let b = 0; b < 1 << n && !any; b++) any = holds(all, b);
        const got = s.solve(a);
        expect(got).toBe(any);
        if (got) {
          sat++;
          expect(holds(all, s.model.reduce((x, v, i) => x | (v ? 1 << i : 0), 0))).toBe(true);
        } else {
          unsat++;
          expect(s.core.every((l) => a.includes(l))).toBe(true);
          const only = [...clauses, ...s.core.map((l) => [l])];
          for (let b = 0; b < 1 << n; b++) expect(holds(only, b)).toBe(false);
        }
      }
    }
    expect(sat).toBeGreaterThan(500);
    expect(unsat).toBeGreaterThan(500);
  }, 60000);

  it('refutes the pigeonhole principle for 7 holes', () => {
    const s = new Sat(), v = Array.from({ length: 8 }, () => Array.from({ length: 7 }, () => s.newVar()));
    v.forEach((row) => s.add(row.map((x) => 2 * x)));
    for (let h = 0; h < 7; h++) for (let a = 0; a < 8; a++) for (let b = 0; b < a; b++) s.add([neg(2 * v[a][h]), neg(2 * v[b][h])]);
    expect(s.solve()).toBe(false);
  });

  it('counts weights exactly', () => {
    const r = rng(3);
    for (let t = 0; t < 200; t++) {
      const n = 6, w = Array.from({ length: n }, () => 1 + ((r() * 4) | 0)), k = (r() * 12) | 0;
      const s = new Sat(), v = w.map(() => s.newVar());
      atMostWeighted(s, v.map((x, i) => ({ lit: 2 * x, w: w[i] })), k, []);
      for (let b = 0; b < 1 << n; b++) {
        const sum = w.reduce((a, x, i) => a + ((b >> i) & 1 ? x : 0), 0);
        expect(s.solve(v.map((x, i) => 2 * x + ((b >> i) & 1 ? 0 : 1)))).toBe(sum <= k);
      }
    }
  });
});
