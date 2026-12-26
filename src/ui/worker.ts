import { repairOptions, type Adjustment } from '../core/adjust.ts';
import { ask } from '../core/ask.ts';
import { compile } from '../core/compile.ts';
import type { Question } from '../core/explain.ts';
import { dayName } from '../core/export.ts';
import type { Roster, Ward } from '../core/model.ts';
import { Optimiser } from '../core/search.ts';

export type Job =
  | { type: 'build'; ward: Ward; seconds: number; seed: number; prove: boolean; start?: Roster }
  | { type: 'ask'; ward: Ward; roster: Roster; question: Question; from: number }
  | { type: 'repair'; ward: Ward; roster: Roster; job: Omit<Adjustment, 'gentleness'> };

self.onmessage = (e: MessageEvent<{ id: number; job: Job }>) => {
  const { id, job } = e.data;
  const send = (kind: 'progress' | 'done' | 'failed', data: unknown) => self.postMessage({ id, kind, data });
  try {
    if (job.type === 'ask') send('done', ask(job.ward, job.roster, job.question, { from: job.from, dayName: (d) => dayName(job.ward, d) }));
    else if (job.type === 'repair') send('done', repairOptions(job.ward, job.roster, job.job));
    else {
      const opt = new Optimiser(compile(job.ward), job.seed, job.start), total = job.seconds * 1000, t0 = performance.now();
      const report = (share: number) => send('progress', { cost: opt.bestCost, floor: opt.lowerBound, share });
      opt.run(0);
      report(0.02);
      const slices = Math.max(10, job.seconds * 4);
      // Prices first: they steer the search. One worker returns to them at the end to raise the floor.
      const pricing = Math.min(total * 0.2, 6000);
      opt.improveBound(pricing);
      const left = total - (performance.now() - t0), search = job.prove ? left * 0.75 : left;
      for (let i = 0; i < slices; i++) {
        opt.run(search / slices, [i / slices, (i + 1) / slices]);
        report((performance.now() - t0) / total);
      }
      if (job.prove) opt.improveBound(left * 0.25);
      send('done', { roster: opt.bestRoster(), cost: opt.bestCost, floor: opt.lowerBound, tried: opt.iterations, stuck: [...opt.stuck].map((p) => job.ward.people[p].name) });
    }
  } catch (err) { send('failed', err instanceof Error ? err.message : String(err)); }
};
