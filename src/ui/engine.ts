import type { Adjustment, Option } from '../core/adjust.ts';
import type { Answer } from '../core/ask.ts';
import type { Question } from '../core/explain.ts';
import type { Roster, Ward } from '../core/model.ts';
import type { Job } from './worker.ts';
import SolverWorker from './worker.ts?worker&inline';

export interface Build { roster: Roster; cost: number; floor: number; tried: number; stuck: string[] }
export interface BuildProgress { cost: number; floor: number; share: number }

let live: { worker: Worker; stop: () => void }[] = [];
export class Stopped extends Error {}

function run<T>(job: Job, onProgress?: (p: BuildProgress) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = new SolverWorker();
    const end = () => { worker.terminate(); live = live.filter((l) => l.worker !== worker); };
    live.push({ worker, stop: () => { end(); reject(new Stopped('Stopped')); } });
    worker.onmessage = (e) => {
      const { kind, data } = e.data;
      if (kind === 'progress') onProgress?.(data);
      else { end(); if (kind === 'done') resolve(data); else reject(new Error(data)); }
    };
    worker.onerror = (e) => { end(); reject(new Error(e.message || 'The solver could not start.')); };
    worker.postMessage({ id: 1, job });
  });
}

/** Several searches, one per spare core. One starts from the current roster, so the result is never worse than it; the rest start afresh. The best roster wins, and so does the highest floor. */
export async function build(ward: Ward, current: Roster, seconds: number, onProgress: (p: BuildProgress) => void): Promise<Build> {
  const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
  const seen: BuildProgress[] = [];
  const base = Date.now() % 100000;
  const all = await Promise.all(Array.from({ length: n }, (_, i) => run<Build>({ type: 'build', ward, seconds, seed: base + i, start: i === 0 ? current : undefined, prove: i === 0 }, (p) => {
    seen[i] = p;
    const got = seen.filter(Boolean);
    onProgress({ cost: Math.min(...got.map((x) => x.cost)), floor: Math.max(...got.map((x) => x.floor)), share: Math.min(...got.map((x) => x.share)) });
  })));
  const best = all.reduce((a, b) => (b.cost < a.cost ? b : a));
  return { ...best, floor: Math.max(...all.map((x) => x.floor)), tried: all.reduce((t, x) => t + x.tried, 0) };
}
export const askEngine = (ward: Ward, roster: Roster, question: Question, from: number) => run<Answer>({ type: 'ask', ward, roster, question, from });
export const repairEngine = (ward: Ward, roster: Roster, job: Omit<Adjustment, 'gentleness'>) => run<Option[]>({ type: 'repair', ward, roster, job });
export const stopAll = () => live.slice().forEach((l) => l.stop());
