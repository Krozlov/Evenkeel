import { forwardRef, useEffect, useState } from 'react';
import type { Adjusted, Option } from '../core/adjust.ts';
import type { Answer } from '../core/ask.ts';
import type { Verdict } from '../core/check.ts';
import type { Question } from '../core/explain.ts';
import { dayName } from '../core/export.ts';
import type { PersonStats } from '../core/measure.ts';
import { OFF, type Request, type Roster, type Ward } from '../core/model.ts';
import { parseRequest, type Parsed } from '../core/parse.ts';
import type { Cell } from './Grid.tsx';

export type View =
  | { kind: 'home' } | { kind: 'cell' } | { kind: 'thinking'; text: string }
  | { kind: 'answer'; question: Question; answer: Answer; peek?: boolean }
  | { kind: 'repair'; person: string; days: number[]; options: Option[]; pick: number };

interface Props {
  ward: Ward; roster: Roster; stats: PersonStats[]; verdict: Verdict; promises: Request[]; view: View; cell: Cell | null; from: number;
  setFrom: (d: number) => void; setView: (v: View) => void; ask: (q: Question) => void; sick: (person: string, days: number[]) => void;
  stop: () => void; apply: (o: Adjusted) => void; assign: (c: Cell, s: number) => void; request: (r: Request[]) => void;
}

const nameOf = (w: Ward, id: string) => w.people.find((p) => p.id === id)!.name;
const first = (n: string) => n.split(' ')[0];
const shiftOf = (w: Ward, id: string) => w.shifts.find((s) => s.id === id)!.name;
const count = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

export function questionText(w: Ward, q: Question): string {
  const d = dayName(w, q.day);
  if (q.type === 'fill') return `Can ${shiftOf(w, q.shift)} on ${d} be filled${q.skill ? ` with ${q.skill} skills` : ''}?`;
  if (q.type === 'on') return `Can ${first(nameOf(w, q.person))} work ${shiftOf(w, q.shift)} on ${d}?`;
  return q.shift ? `Can ${first(nameOf(w, q.person))} avoid ${shiftOf(w, q.shift)} on ${d}?` : `Can ${first(nameOf(w, q.person))} have ${d} off?`;
}

export const Panel = forwardRef<HTMLElement, Props>(function Panel(p, ref) {
  const { view } = p;
  return (
    <aside ref={ref} aria-label="Questions and changes" aria-live="polite">
      {view.kind === 'home' && <Home {...p} />}
      {view.kind === 'cell' && p.cell && <CellView key={`${p.cell.person}-${p.cell.day}`} {...p} cell={p.cell} />}
      {view.kind === 'thinking' && <div className="thinking"><h2>{view.text}</h2><div className="track wait"><i /></div><button onClick={p.stop}>Stop</button></div>}
      {view.kind === 'answer' && <AnswerView {...p} view={view} />}
      {view.kind === 'repair' && <RepairView {...p} view={view} />}
    </aside>
  );
});

function Home({ ward, roster, verdict, ask, request, from, setFrom }: Props) {
  const [text, setText] = useState('');
  const [got, setGot] = useState<Parsed | null>(null);
  const gaps = verdict.gaps.filter((g) => g.have < g.need);
  return (
    <>
      <h2>What has someone asked for?</h2>
      <form onSubmit={(e) => { e.preventDefault(); setGot(parseRequest(text, ward, from)); }}>
        <label htmlFor="say" className="hint">Type it as they said it, in English or Indonesian.</label>
        <div className="row"><input id="say" value={text} onChange={(e) => { setText(e.target.value); setGot(null); }} placeholder="Grace needs 16 Jan off, wedding" /><button className="main" disabled={!text.trim()}>Read</button></div>
      </form>
      {got?.problem && <p className="warn">{got.problem}</p>}
      {got && !got.problem && (
        <div className="read">
          <ul>{got.requests.map((r) => <li key={r.day}>{nameOf(ward, r.person)} {r.want ? 'would like' : 'wants'} {r.shift === null ? `${dayName(ward, r.day)} off` : r.want ? `${shiftOf(ward, r.shift)} on ${dayName(ward, r.day)}` : `no ${shiftOf(ward, r.shift)} on ${dayName(ward, r.day)}`}{r.note ? ` (${r.note})` : ''}</li>)}</ul>
          <div className="row">
            <button className="main" onClick={() => { const r = got.requests[0]; ask(r.want ? { type: 'on', person: r.person, day: r.day, shift: r.shift! } : { type: 'off', person: r.person, day: r.day, shift: r.shift ?? undefined }); }}>{got.requests.length > 1 ? 'Can the first one be done?' : 'Can it be done?'}</button>
            <button onClick={() => { request(got.requests); setText(''); setGot(null); }}>Add for the next build</button>
          </div>
        </div>
      )}

      <h2>Worth a look</h2>
      {!gaps.length && !verdict.refused.length && !verdict.violations.length && <p>Nothing outstanding. Pick any cell in the roster to ask about it, change it or report someone sick.</p>}
      <ul className="look">
        {verdict.violations.slice(0, 8).map((v, i) => <li key={`v${i}`} className="bad"><span>{v.text}{v.day >= 0 ? `, ${dayName(ward, v.day)}` : ''}</span></li>)}
        {gaps.slice(0, 8).map((g) => <li key={`${g.day}${g.shift}${g.skill}`} className="bad"><span>{shiftOf(ward, g.shift)} on {dayName(ward, g.day)} is short of {count(g.need - g.have, g.skill ? `${g.skill} nurse` : 'person', g.skill ? `${g.skill} nurses` : 'people')}</span><button onClick={() => ask({ type: 'fill', day: g.day, shift: g.shift, skill: g.skill })}>Why?</button></li>)}
        {verdict.refused.slice(0, 10).map(({ index }) => {
          const r = ward.requests[index];
          return <li key={index}><span>{nameOf(ward, r.person)} did not get {r.shift === null ? `${dayName(ward, r.day)} off` : r.want ? `${shiftOf(ward, r.shift)} on ${dayName(ward, r.day)}` : `their wish to avoid ${shiftOf(ward, r.shift)} on ${dayName(ward, r.day)}`}{r.note ? ` (${r.note})` : ''}</span><button onClick={() => ask(r.want ? { type: 'on', person: r.person, day: r.day, shift: r.shift! } : { type: 'off', person: r.person, day: r.day, shift: r.shift ?? undefined })}>Why?</button></li>;
        })}
      </ul>
      <label className="lock">Keep everything before
        <select value={from} onChange={(e) => setFrom(+e.target.value)}>{Array.from({ length: roster[0]?.length ?? 0 }, (_, d) => <option key={d} value={d}>{d ? dayName(ward, d) : 'nothing, it is all open'}</option>)}</select>
      </label>
    </>
  );
}

function CellView({ ward, roster, stats, cell, ask, sick, assign, setView, from }: Props & { cell: Cell }) {
  const [days, setDays] = useState(1);
  const person = ward.people[cell.person], s = roster[cell.person][cell.day], st = stats[cell.person];
  const reqs = ward.requests.filter((r) => r.person === person.id && r.day === cell.day);
  const away = ward.leave.find((l) => l.person === person.id && l.day === cell.day);
  const locked = cell.day < from;
  return (
    <>
      <button className="back" onClick={() => setView({ kind: 'home' })}>Back</button>
      <h2>{person.name}, {dayName(ward, cell.day)}</h2>
      <p>{s !== OFF ? `Working ${ward.shifts[s].name}.` : away ? (away.kind === 'sick' ? 'Off sick.' : away.kind === 'leave' ? 'On leave.' : 'Guaranteed day off.') : 'Day off.'} {reqs.map((r) => `Asked ${r.shift === null ? 'for the day off' : `${r.want ? 'for' : 'to avoid'} ${shiftOf(ward, r.shift)}`}${r.note ? ` (${r.note})` : ''}.`).join(' ')}</p>
      <p className="hint">{person.skills.length ? `${person.skills.join(', ')}. ` : ''}{st.hours} h this period, {count(st.nights, 'night')}, {count(st.weekends, 'weekend')}.</p>
      {locked ? <p className="warn">This day is kept as it is. Change "Keep everything before" to open it.</p> : (
        <>
          <h3>Ask</h3>
          <div className="stack">
            {s !== OFF && <button onClick={() => ask({ type: 'off', person: person.id, day: cell.day })}>Can they have the day off?</button>}
            {ward.shifts.map((x, i) => i !== s && <button key={x.id} onClick={() => ask({ type: 'on', person: person.id, day: cell.day, shift: x.id })}>Can they work {x.name}?</button>)}
          </div>
          <h3>Off sick</h3>
          <div className="row">
            <label className="inline">for <select value={days} onChange={(e) => setDays(+e.target.value)}>{[1, 2, 3, 4, 5, 7].map((n) => <option key={n} value={n}>{count(n, 'day')}</option>)}</select></label>
            <button className="main" onClick={() => sick(person.id, Array.from({ length: days }, (_, i) => cell.day + i).filter((d) => d < ward.days))}>Find cover</button>
          </div>
          <h3>Set by hand</h3>
          <div className="row">{[OFF, ...ward.shifts.keys()].map((i) => <button key={i} aria-pressed={i === s} onClick={() => assign(cell, i)}>{i === OFF ? 'Off' : ward.shifts[i].name}</button>)}</div>
        </>
      )}
    </>
  );
}

function Changes({ ward, plan }: { ward: Ward; plan: Adjusted }) {
  const by = new Map<string, Adjusted['changes']>();
  for (const c of plan.changes) by.set(c.person, [...(by.get(c.person) ?? []), c]);
  const word = (s: number) => (s === OFF ? 'off' : ward.shifts[s].name);
  return (
    <ul className="changes">{[...by].map(([id, list]) => (
      <li key={id}><b>{nameOf(ward, id)}</b>{list.map((c) => <span key={c.day}>{dayName(ward, c.day)}: {word(c.from)} to {word(c.to)}</span>)}</li>
    ))}</ul>
  );
}

function effect(a: Adjusted): string {
  const n = (v: Verdict) => v.gaps.reduce((t, g) => t + Math.max(0, g.need - g.have), 0);
  const left = n(a.verdict);
  return left ? `${count(left, 'gap')} left in the whole roster` : 'no gaps left';
}

function AnswerView({ ward, view, apply, setView, cell }: Props & { view: Extract<View, { kind: 'answer' }> }) {
  const { answer, question } = view, plan = answer.plan;
  const people = plan ? new Set(plan.changes.map((c) => c.person)).size : 0;
  const facts = answer.why?.facts ?? [], premise = facts.filter((f) => f.kind === 'question'), rest = facts.filter((f) => f.kind !== 'question');
  const [letter, setLetter] = useState(false);
  return (
    <>
      <button className="back" onClick={() => setView({ kind: cell ? 'cell' : 'home' })}>Back</button>
      <p className="hint">{questionText(ward, question)}</p>
      {answer.verdict === 'already' && <h2>It already is that way</h2>}
      {answer.verdict === 'yes' && plan && (
        <>
          <h2 className="yes">Yes, with {count(plan.changes.length, 'change')} for {count(people, 'person', 'people')}</h2>
          <p>Every rule holds, cover is no worse and nobody loses a day they were promised. {plan.changes.length > 25 && 'That is a lot of upheaval for one request, so it may not be worth it.'}</p>
          <button className="main" onClick={() => apply(plan)}>Make these changes</button>
          <Changes ward={ward} plan={plan} />
        </>
      )}
      {answer.verdict === 'no' && (
        <>
          <h2 className="no">No, and here is the proof</h2>
          <p>{premise.length ? 'It cannot happen while all of these are true:' : 'These cannot all be true at once:'}</p>
          <ul className="facts">{rest.map((f, i) => <li key={i} className={f.kind}>{f.text}</li>)}</ul>
          <p className="hint">{answer.why!.method === 'counting' ? 'The numbers alone rule it out.' : answer.why!.minimal ? 'Every line matters: change any one of them and this particular obstacle is gone.' : 'Time ran out before each line was checked, so some may not matter.'}</p>
          {question.type !== 'fill' && <button onClick={() => setLetter(!letter)} aria-expanded={letter}>Write to {first(nameOf(ward, question.person))}</button>}
          {letter && question.type !== 'fill' && <Letter ward={ward} question={question} facts={rest} />}
        </>
      )}
      {answer.verdict === 'unsure' && <><h2>No way found, but no proof either</h2><p>The search did not find a way to do this without leaving a shift short, breaking a rule or taking back a promised day. It ran out of time before it could prove there is none.</p></>}
      {(answer.verdict === 'no' || answer.verdict === 'unsure') && plan && answer.shortfall > 0 && (
        <details className="anyway" open={!!view.peek} onToggle={(e) => { const open = e.currentTarget.open; if (open !== !!view.peek) setView({ ...view, peek: open }); }}><summary>What if you did it anyway?</summary>
          <p>The least harmful way takes {count(plan.changes.length, 'change')}, and there would be {effect(plan)}. The grid shows it.</p>
          <button onClick={() => apply(plan)}>Do it anyway</button>
          <Changes ward={ward} plan={plan} />
        </details>
      )}
      <p className="hint">Answered in {(answer.ms / 1000).toFixed(1)} s.</p>
    </>
  );
}

function Letter({ ward, question, facts }: { ward: Ward; question: Exclude<Question, { type: 'fill' }>; facts: { text: string; kind: string; person?: string }[] }) {
  const name = first(nameOf(ward, question.person));
  const asked = question.type === 'on' ? `to work ${shiftOf(ward, question.shift)} on ${dayName(ward, question.day)}` : question.shift ? `to avoid ${shiftOf(ward, question.shift)} on ${dayName(ward, question.day)}` : `for ${dayName(ward, question.day)} off`;
  // Colleagues' reasons and leave are their own business: the note names shifts and rules, never other people.
  const cover = facts.filter((f) => f.kind === 'cover').map((f) => f.text), own = facts.filter((f) => f.person === question.person && f.kind !== 'leave').map((f) => f.text);
  const others = new Set(facts.filter((f) => f.person && f.person !== question.person && ['leave', 'promise', 'never'].includes(f.kind)).map((f) => f.person)).size;
  const lines = [...cover, ...(others ? [`${others === 1 ? 'One colleague who' : `${others} colleagues who`} could have covered ${others === 1 ? 'is' : 'are'} not available`] : []), ...own];
  const [text, setText] = useState(`Hi ${name},\n\nYou asked ${asked}. I checked every way of rearranging the roster, and it can't be done this time without leaving a shift short, breaking a rest rule or taking back a day someone was already promised.\n\nThis is what stands in the way:\n${lines.map((l) => `- ${l}`).join('\n')}\n\nIf any of that changes I will look again. If you can swap with someone, or another day would help, tell me and I will check it.\n`);
  const [done, setDone] = useState('');
  useEffect(() => setDone(''), [text]);
  return (
    <div className="letter">
      <textarea aria-label="Message" rows={13} value={text} onChange={(e) => setText(e.target.value)} />
      <button onClick={async () => { try { await navigator.clipboard.writeText(text); setDone('Copied'); } catch { setDone('Select the text and copy it'); } }}>Copy message</button> <span role="status">{done}</span>
      <p className="hint">It leaves out other people's names and reasons. Read it before you send it.</p>
    </div>
  );
}

function RepairView({ ward, view, setView, apply }: Props & { view: Extract<View, { kind: 'repair' }> }) {
  const plan = view.options[view.pick], name = first(nameOf(ward, view.person));
  const others = (o: Option) => o.changes.filter((c) => c.person !== view.person);
  const lost = plan.before.gaps.reduce((t, g) => t + Math.max(0, g.need - g.have), 0);
  return (
    <>
      <button className="back" onClick={() => setView({ kind: 'cell' })}>Back</button>
      <h2>{name} is off sick {view.days.length === 1 ? `on ${dayName(ward, view.days[0])}` : `for ${count(view.days.length, 'day')} from ${dayName(ward, view.days[0])}`}</h2>
      <p>Left alone, the roster would have {count(lost, 'gap')}, counting missing people and missing skills.</p>
      <div className="options" role="radiogroup" aria-label="Ways to cover">{view.options.map((o, i) => (
        <button key={o.label} role="radio" aria-checked={i === view.pick} onClick={() => setView({ ...view, pick: i })}>
          <b>{o.label}</b><span>{o.note}</span>
          <span>{count(others(o).length, 'change')} for {count(new Set(others(o).map((c) => c.person)).size, 'other person', 'other people')}, {effect(o)}</span>
        </button>
      ))}</div>
      {!plan.verdict.valid && <p className="warn">This breaks a rule: {plan.verdict.violations[0].text}.</p>}
      <button className="main" onClick={() => apply(plan)}>Use this plan</button>
      <Changes ward={ward} plan={plan} />
    </>
  );
}
