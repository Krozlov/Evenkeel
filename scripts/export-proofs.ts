/** Writes every "no" for the example ward to a file, for scripts/crosscheck.py. npx tsx scripts/export-proofs.ts out.json */
import { writeFileSync } from 'node:fs';
import { promisesOf } from '../src/core/ask.ts';
import demo from '../src/core/demo-roster.json';
import { demoWard } from '../src/core/demo.ts';
import { explain, type Question } from '../src/core/explain.ts';

const ward = demoWard(), roster = demo.roster, all = promisesOf(ward, roster);
const questions: Question[] = [{ type: 'fill', day: 12, shift: 'A', skill: 'ventilator' }];
ward.people.forEach((p, i) => { for (let day = 0; day < 28; day++) if (roster[i][day] >= 0) questions.push({ type: 'off', person: p.id, day }); else if (day % 4 === 0) questions.push({ type: 'on', person: p.id, day, shift: 'N' }); });
const cases = [];
for (const q of questions) {
  const promises = all.filter((r) => !(q.type !== 'fill' && r.person === q.person && r.day === q.day));
  const e = explain(ward, q, { versus: roster, promises, reaches: [0, 1, 2, 3, 5] });
  if (e.verdict === 'impossible' && e.method === 'logic') cases.push({ q, promises, facts: e.facts, minimal: e.minimal, window: e.window });
}
writeFileSync(process.argv[2], JSON.stringify({ ward, roster, cases }));
console.log(`${questions.length} questions, ${cases.length} proofs`);
