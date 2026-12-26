import { adjust, type Adjusted } from './adjust.ts';
import { explain, FAR, findWay, grants, NEAR, type Explanation, type Question } from './explain.ts';
import type { Request, Roster, Ward } from './model.ts';

export interface Answer {
  /**
   * yes       it can be done with every rule kept and cover no worse, and `plan` shows how.
   * no        proven: `why` holds the facts that rule it out. `plan` shows the least bad way to do it anyway.
   * already   the roster already does this.
   * unsure    no way was found, but no proof either.
   */
  verdict: 'yes' | 'no' | 'already' | 'unsure';
  why?: Explanation;
  plan?: Adjusted;
  /** Extra cover penalty the plan costs. */
  shortfall: number;
  ms: number;
}

/**
 * Answers a question about a published roster. A search for a way to do it and a proof that there is none are run
 * in turn, cheapest first, because each is quick exactly where the other is slow.
 */
export function ask(ward: Ward, roster: Roster, q: Question, o: { from: number; dayName: (d: number) => string; searchMs?: number; proofMs?: number }): Answer {
  const t0 = performance.now();
  const ms = () => performance.now() - t0;
  if (grants(ward, roster, q)) return { verdict: 'already', shortfall: 0, ms: ms() };
  // Days off and shifts people asked to avoid, and were given. Nobody else's promise is broken to grant this one.
  const promises = promisesOf(ward, roster).filter((r) => !(q.type !== 'fill' && r.person === q.person && r.day === q.day));
  const proofMs = o.proofMs ?? 6000;
  let why = explain(ward, q, { versus: roster, promises, dayName: o.dayName, reaches: NEAR, budgetMs: proofMs / 2 });
  const base = { from: o.from, force: q, gentleness: 0.6, promises, ms: o.searchMs ?? 1000 };
  const loss = (a: Adjusted) => under(a) - under({ ...a, verdict: a.before });
  const holds = (a: Adjusted) => a.verdict.valid && grants(ward, a.roster, q) && promises.every((r) => grants(ward, a.roster, { type: 'off', person: r.person, day: r.day, shift: r.shift ?? undefined }));
  if (why.verdict !== 'impossible') {
    const hint = findWay(ward, roster, q, o.from, proofMs / 2, promises);
    if (hint) {
      const plan = adjust(ward, roster, { ...base, hint });
      if (holds(plan) && loss(plan) <= 0) return { verdict: 'yes', plan, shortfall: 0, ms: ms() };
    }
  }
  const plan = adjust(ward, roster, base);
  const kept = holds(plan), shortfall = loss(plan);
  if (kept && shortfall <= 0 && why.verdict !== 'impossible') return { verdict: 'yes', plan, shortfall: 0, ms: ms() };
  if (why.verdict !== 'impossible') why = explain(ward, q, { versus: roster, promises, dayName: o.dayName, reaches: [...FAR, ward.days], budgetMs: proofMs });
  return { verdict: why.verdict === 'impossible' ? 'no' : 'unsure', why, plan: kept ? plan : undefined, shortfall, ms: ms() };
}

/** Granted requests of some weight. */
export function promisesOf(ward: Ward, roster: Roster): Request[] {
  return ward.requests.filter((r) => !r.want && r.weight >= 10 && grants(ward, roster, { type: 'off', person: r.person, day: r.day, shift: r.shift ?? undefined }));
}

/** Penalty from places left empty, ignoring any from too many people. */
function under(a: Adjusted): number {
  return a.verdict.gaps.reduce((t, g) => t + (g.have < g.need ? g.cost : 0), 0);
}
