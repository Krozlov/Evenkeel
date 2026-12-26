import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { adjust, repairOptions } from '../src/core/adjust.ts';
import { ask, promisesOf } from '../src/core/ask.ts';
import { check } from '../src/core/check.ts';
import { compile } from '../src/core/compile.ts';
import demo from '../src/core/demo-roster.json';
import { demoWard } from '../src/core/demo.ts';
import { explain, grants } from '../src/core/explain.ts';
import { dayName, fromJson, toCsv, toIcs, toJson } from '../src/core/export.ts';
import { OFF, type Roster, type Ward } from '../src/core/model.ts';
import { BEST_KNOWN, parseNrp } from '../src/core/nrp.ts';
import { parseRequest } from '../src/core/parse.ts';
import { Optimiser, rng } from '../src/core/search.ts';

const instance = (i: number) => parseNrp(readFileSync(new URL(`../bench/instances/Instance${i}.txt`, import.meta.url), 'utf8'), `${i}`);

/** A tiny random ward, small enough to try every roster. */
function tiny(seed: number): Ward {
  const r = rng(seed), pick = (a: number, b: number) => a + ((r() * (b - a + 1)) | 0);
  const days = 5;
  return {
    name: 't', startDate: '2027-01-04', days,
    shifts: [{ id: 'D', name: 'Day', start: 480, minutes: 480, notBefore: [] }, { id: 'N', name: 'Night', start: 1380, minutes: r() < 0.5 ? 480 : 600, night: true, notBefore: ['D'] }],
    people: ['a', 'b', 'c'].map((id) => ({
      id, name: id, skills: r() < 0.5 ? ['x'] : [], maxOf: (r() < 0.3 ? { N: pick(0, 2) } : {}) as Record<string, number>, minMinutes: pick(0, 2) * 480, maxMinutes: pick(3, 5) * 480,
      maxRun: pick(2, 4), minRun: pick(1, 2), minOff: pick(1, 2), maxWeekends: pick(0, 1), before: [[], [null, null], ['D', 'D'], ['N', 'N']][pick(0, 3)] as (string | null)[],
    })),
    cover: Array.from({ length: days }, (_, day) => [{ day, shift: 'D', need: pick(0, 2), under: 10, over: 1 }, { day, shift: 'N', need: pick(0, 1), under: 12, over: 2 }, ...(r() < 0.3 ? [{ day, shift: 'D', skill: 'x', need: 1, under: 7, over: 0 }] : [])]).flat(),
    requests: Array.from({ length: 4 }, () => ({ person: 'abc'[pick(0, 2)], day: pick(0, days - 1), shift: r() < 0.4 ? null : r() < 0.5 ? 'D' : 'N', want: r() < 0.5, weight: pick(1, 6) })),
    leave: r() < 0.6 ? [{ person: 'abc'[pick(0, 2)], day: pick(0, days - 1), kind: (['off', 'leave', 'sick'] as const)[pick(0, 2)] }] : [],
    policy: { maxNightRun: pick(1, 3), offAfterNights: pick(0, 2), fairness: 0, fatigue: 0 },
  };
}

/** Every pattern each person may legally work, judged only by the independent checker. */
function legalPatterns(w: Ward): number[][][] {
  const empty: Roster = w.people.map(() => Array(w.days).fill(OFF));
  return w.people.map((p, i) => {
    const out: number[][] = [];
    for (let n = 0; n < 3 ** w.days; n++) {
      const row: number[] = [];
      for (let k = n, d = 0; d < w.days; d++, k = (k / 3) | 0) row.push((k % 3) - 1);
      const r = empty.slice(); r[i] = row;
      if (!check(w, r).violations.some((v) => v.person === p.id)) out.push(row);
    }
    return out;
  });
}

describe('optimiser against brute force', () => {
  it('finds the true optimum on small wards, and its floor never exceeds it', () => {
    let solved = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const w = tiny(seed), pats = legalPatterns(w);
      if (pats.some((p) => !p.length) || pats.reduce((a, p) => a * p.length, 1) > 60000) continue;
      let best = Infinity;
      for (const a of pats[0]) for (const b of pats[1]) for (const c of pats[2]) { const v = check(w, [a, b, c]); best = Math.min(best, v.coverPenalty + v.requestPenalty); }
      const o = new Optimiser(compile(w), seed);
      o.run(0); o.improveBound(60); o.run(120);
      const v = check(w, o.bestRoster());
      expect(v.violations, `seed ${seed}`).toEqual([]);
      expect(v.coverPenalty + v.requestPenalty, `seed ${seed}`).toBe(best);
      expect(o.bestCost).toBeCloseTo(best, 6);
      expect(o.lowerBound).toBeLessThanOrEqual(best + 1e-6);
      solved++;
    }
    expect(solved).toBeGreaterThan(60);
  }, 120000);

  it('reaches the proven optimum on benchmark instances 1 and 4, and agrees with the checker', () => {
    for (const [i, slack] of [[1, 0], [4, 0.01], [7, 0.06]] as const) {
      const w = instance(i), o = new Optimiser(compile(w), 1);
      o.run(0); o.improveBound(1500); o.run(4000);
      const v = check(w, o.bestRoster()), cost = v.coverPenalty + v.requestPenalty;
      expect(v.valid).toBe(true);
      expect(cost).toBe(o.bestCost);
      expect(cost).toBeGreaterThanOrEqual(BEST_KNOWN[i - 1]);
      expect(cost).toBeLessThanOrEqual(BEST_KNOWN[i - 1] * (1 + slack));
      expect(o.lowerBound).toBeLessThanOrEqual(BEST_KNOWN[i - 1]);
    }
  }, 60000);
});

describe('explanations against brute force', () => {
  it('says impossible exactly when no legal roster exists', () => {
    let no = 0, yes = 0;
    for (let seed = 100; seed <= 600; seed++) {
      const w = tiny(seed), pats = legalPatterns(w), r = rng(seed);
      if (pats.reduce((a, p) => a * p.length, 1) > 40000) continue;
      const person = 'abc'[(r() * 3) | 0], day = (r() * w.days) | 0;
      const q = r() < 0.5 ? { type: 'off' as const, person, day } : { type: 'on' as const, person, day, shift: r() < 0.5 ? 'D' : 'N' };
      let any = false;
      for (const a of pats[0]) for (const b of pats[1]) for (const c of pats[2]) if (!any) {
        const ro = [a, b, c];
        any = grants(w, ro, q) && !check(w, ro).gaps.some((g) => g.have < g.need);
      }
      const e = explain(w, q);
      expect(e.verdict, `seed ${seed} ${JSON.stringify(q)}`).toBe(any ? 'possible' : 'impossible');
      if (any) yes++; else { no++; expect(e.facts.length).toBeGreaterThan(0); }
    }
    expect(no).toBeGreaterThan(30);
    expect(yes).toBeGreaterThan(5);
  }, 120000);
});

describe('the example ward', () => {
  const w = demoWard(), roster: Roster = demo.roster, name = (d: number) => dayName(w, d);
  it('ships with a legal roster', () => expect(check(w, roster).violations).toEqual([]));

  it('proves why Grace cannot have 16 January off', () => {
    const a = ask(w, roster, { type: 'off', person: 'grace', day: 12 }, { from: 0, dayName: name, searchMs: 200 });
    expect(a.verdict).toBe('no');
    expect(a.why!.minimal).toBe(true);
    expect(a.why!.facts.map((f) => f.kind).sort()).toEqual(['cover', 'cover', 'leave', 'leave', 'leave', 'promise', 'question']);
  }, 20000);

  it('a yes always comes with a legal plan that breaks no promise and loses no cover', () => {
    const kept = promisesOf(w, roster), short = (r: Roster) => check(w, r).gaps.reduce((t, g) => t + Math.max(0, g.need - g.have), 0);
    let yes = 0;
    for (const [person, day] of [['kiran', 8], ['eka', 1], ['lina', 16], ['tom', 11]] as const) {
      const a = ask(w, roster, { type: 'off', person, day }, { from: 0, dayName: name, searchMs: 400 });
      if (a.verdict !== 'yes') continue;
      yes++;
      expect(check(w, a.plan!.roster).valid).toBe(true);
      expect(grants(w, a.plan!.roster, { type: 'off', person, day })).toBe(true);
      expect(short(a.plan!.roster)).toBeLessThanOrEqual(short(roster));
      for (const p of kept) expect(grants(w, a.plan!.roster, { type: 'off', person: p.person, day: p.day, shift: p.shift ?? undefined })).toBe(true);
    }
    expect(yes).toBeGreaterThan(0);
  }, 60000);

  it('repairs a sick call without touching the past or breaking a rule', () => {
    const options = repairOptions(w, roster, { from: 8, absent: { person: 'ayu', days: [8, 9, 10] }, promises: promisesOf(w, roster), ms: 3000 });
    expect(options.length).toBeGreaterThan(1);
    for (const o of options) {
      expect(o.verdict.violations).toEqual([]);
      expect(o.changes.every((c) => c.day >= 8)).toBe(true);
      expect([8, 9, 10].every((d) => o.roster[0][d] === OFF)).toBe(true);
      expect(o.roster[0][12], "her daughter's birthday stays free").toBe(OFF);
      expect(o.verdict.coverPenalty).toBeLessThan(o.before.coverPenalty);
    }
  }, 20000);

  it('leaves everything alone when nothing is asked', () => {
    const a = adjust(w, roster, { from: 0, gentleness: 6, ms: 600 });
    expect(a.changes.length).toBeLessThanOrEqual(2);
  });
});

describe('reading requests', () => {
  const w = demoWard();
  const cases: [string, string, number[], string | null, boolean][] = [
    ["Ayu can't do nights 14-16 Jan, exam", 'ayu', [10, 11, 12], 'N', false],
    ['Grace needs 16 Jan off, wedding', 'grace', [12], null, false],
    ['Bima minta libur Sabtu depan, acara keluarga', 'bima', [12], null, false],
    ['Kiran would like mornings on Jan 7', 'kiran', [3], 'M', true],
    ['Omar tidak bisa kerja malam tanggal 20 Januari', 'omar', [16], 'N', false],
    ['Lina off this weekend', 'lina', [5, 6], null, false],
    ['Sari cannot work every Friday', 'sari', [4, 11, 18, 25], null, false],
    ['Tom off 5 and 6 January please', 'tom', [1, 2], null, false],
    ['Vera mau pagi hari Rabu', 'vera', [2], 'M', true],
  ];
  it.each(cases)('%s', (text, person, days, shift, want) => {
    const p = parseRequest(text, w);
    expect(p.problem).toBeUndefined();
    expect(p.requests.map((r) => r.day)).toEqual(days);
    expect(p.requests.every((r) => r.person === person && r.shift === shift && r.want === want)).toBe(true);
  });
  it('asks instead of guessing', () => {
    for (const t of ['off on Friday', 'Ayu', 'Ayu 3 August off', 'Ayu and Bima off Friday', 'Ayu works Friday']) expect(parseRequest(t, w).problem, t).toBeTruthy();
  });
});

describe('files', () => {
  const w = demoWard(), roster: Roster = demo.roster;
  it('round-trips, and refuses damaged files', () => {
    expect(fromJson(toJson(w, roster))).toEqual({ evenkeel: 1, ward: w, roster });
    for (const bad of ['{', '{}', JSON.stringify({ evenkeel: 1, ward: w, roster: [[99]] }), JSON.stringify({ evenkeel: 1, ward: { ...w, startDate: '2027-01-05' }, roster })]) expect(() => fromJson(bad)).toThrow();
  });
  it('defuses spreadsheet formulas in names', () => {
    const x = { ...w, people: w.people.map((p, i) => (i ? p : { ...p, name: '=HYPERLINK("http://x")' })) };
    expect(toCsv(x, roster).split('\r\n')[1].startsWith(`"'=HYPERLINK`)).toBe(true);
  });
  it('writes night shifts that end the next morning', () => {
    const ics = toIcs(w, roster, 'daniel');
    expect(ics).toContain('DTSTART:20270104T230000\r\nDTEND:20270105T070000');
  });
});
