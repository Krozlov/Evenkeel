/** Benchmark: npm run bench -- [seconds] [first] [last] [seed] */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { check } from '../src/core/check.ts';
import { compile } from '../src/core/compile.ts';
import { BEST_KNOWN, parseNrp } from '../src/core/nrp.ts';
import { Optimiser } from '../src/core/search.ts';

const [seconds = 60, first = 1, last = 19, seed = 1, out = ''] = process.argv.slice(2).map((v, i) => (i < 4 ? Number(v) : v)) as [number, number, number, number, string];
const here = fileURLToPath(new URL('.', import.meta.url));
const results = [];
console.log(`${seconds}s each, one thread, seed ${seed}`);
for (let i = first; i <= last; i++) {
  const ward = parseNrp(readFileSync(`${here}/instances/Instance${i}.txt`, 'utf8'), `Instance ${i}`);
  const opt = new Optimiser(compile(ward), seed);
  const t = performance.now();
  opt.run(0);
  const share = Number(process.env.L ?? 0.3);
  if (ward.days <= 56 && share > 0) opt.improveBound(seconds * 1000 * share);
  opt.run(seconds * 1000 - (performance.now() - t));
  const roster = opt.bestRoster();
  const v = check(ward, roster);
  const cost = v.coverPenalty + v.requestPenalty;
  const best = BEST_KNOWN[i - 1];
  const gap = (100 * (cost - best)) / best;
  const agree = Math.abs(cost - opt.bestCost) < 1e-6;
  results.push({ instance: i, staff: ward.people.length, days: ward.days, shifts: ward.shifts.length, best, cost, gap: +gap.toFixed(2), valid: v.valid, agree, iterations: opt.iterations, seconds: +((performance.now() - t) / 1000).toFixed(1), secondsToBest: +(opt.history.at(-1)!.ms / 1000).toFixed(1), first: opt.history[0].cost });
  console.log(`#${String(i).padStart(2)}  ${String(ward.people.length).padStart(3)}p ${String(ward.days).padStart(3)}d  best ${String(best).padStart(6)}  ours ${String(cost).padStart(6)}  gap ${gap.toFixed(2).padStart(7)}%  ${v.valid ? 'valid' : 'INVALID ' + v.violations[0].text}  ${agree ? '' : `MISMATCH internal ${opt.bestCost}`} floor ${opt.lowerBound.toFixed(1)} ${opt.iterations} it  best at ${(opt.history.at(-1)!.ms / 1000).toFixed(1)}s`);
}
if (out) writeFileSync(out, JSON.stringify({ seconds, seed, results }, null, 1));
