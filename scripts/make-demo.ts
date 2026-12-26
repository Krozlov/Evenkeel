/** Solves the demo ward once and stores the roster, so the app opens on a finished one. npx tsx scripts/make-demo.ts */
import { writeFileSync } from 'node:fs';
import { check } from '../src/core/check.ts';
import { compile } from '../src/core/compile.ts';
import { demoWard } from '../src/core/demo.ts';
import { Optimiser } from '../src/core/search.ts';

const ward = demoWard();
// Each pass starts from the last one's roster with a new seed.
let opt = new Optimiser(compile(ward), 11);
opt.run(0); opt.improveBound(5000); opt.run(25000);
for (const seed of [12, 13, 14]) {
  const next = new Optimiser(compile(ward), seed, opt.bestRoster());
  next.run(0); next.improveBound(5000); next.run(20000);
  if (next.bestCost <= opt.bestCost) opt = next;
}
opt.improveBound(8000);
const v = check(ward, opt.bestRoster());
if (!v.valid) throw new Error(v.violations[0].text);
writeFileSync(new URL('../src/core/demo-roster.json', import.meta.url), JSON.stringify({ cost: Math.round(opt.bestCost * 10) / 10, floor: Math.floor(opt.lowerBound * 10) / 10, roster: opt.bestRoster() }));
console.log(opt.bestCost, opt.lowerBound, v.gaps.filter((g) => g.have < g.need), v.refused.map((r) => ward.requests[r.index]));
