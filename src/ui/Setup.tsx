import { useState } from 'react';
import { dayName } from '../core/export.ts';
import { isWeekend, OFF, type Person, type Roster, type Ward } from '../core/model.ts';

interface Props { ward: Ward; roster: Roster; edit: (w: Ward, r?: Roster) => void }

/** Number box that commits when you leave it or press Enter, so half-typed values never reach the model. */
function Num({ value, min = 0, max, label, onSet, step = 1 }: { value: number; min?: number; max: number; label: string; onSet: (n: number) => void; step?: number }) {
  const [t, setT] = useState<string | null>(null);
  const done = () => { if (t !== null) { const n = Number(t); if (t.trim() && Number.isFinite(n)) { const v = Math.min(max, Math.max(min, step >= 1 ? Math.round(n) : n)); if (v !== value) onSet(v); } setT(null); } };
  return <input type="number" aria-label={label} min={min} max={max} step={step} value={t ?? value} onChange={(e) => setT(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
}

export function Setup({ ward, roster, edit }: Props) {
  const D = ward.days, longest = Math.max(...ward.shifts.map((s) => s.minutes)) / 60;
  const setPerson = (i: number, patch: Partial<Person>) => edit({ ...ward, people: ward.people.map((p, k) => (k === i ? { ...p, ...patch } : p)) });
  const skills = [...new Set([...ward.people.flatMap((p) => p.skills), ...ward.cover.flatMap((c) => c.skill ?? [])])];
  const nights = ward.shifts.filter((s) => s.night);
  const lines = [...new Map(ward.cover.map((c) => [`${c.shift}|${c.skill ?? ''}`, { shift: c.shift, skill: c.skill }])).values()].sort((a, b) => (a.skill ?? '').localeCompare(b.skill ?? ''));
  const needOn = (l: { shift: string; skill?: string }, we: boolean) => ward.cover.find((c) => c.shift === l.shift && c.skill === l.skill && isWeekend(c.day) === we)?.need ?? 0;
  const setNeed = (l: { shift: string; skill?: string }, we: boolean, need: number) => edit({ ...ward, cover: ward.cover.map((c) => (c.shift === l.shift && c.skill === l.skill && isWeekend(c.day) === we ? { ...c, need } : c)) });
  const setPolicy = (k: keyof Ward['policy'], v: number) => edit({ ...ward, policy: { ...ward.policy, [k]: v } });
  const [who, setWho] = useState(ward.people[0].id), [a, setA] = useState(0), [n, setN] = useState(1);

  const add = () => {
    let i = ward.people.length + 1;
    while (ward.people.some((p) => p.id === `new${i}`)) i++;
    edit({ ...ward, people: [...ward.people, { id: `new${i}`, name: `New person ${i}`, skills: [], maxOf: {}, minMinutes: 18 * 480, maxMinutes: 20 * 480, maxRun: 5, minRun: 2, minOff: 2, maxWeekends: 3 }] }, [...roster, Array<number>(D).fill(OFF)]);
  };
  const remove = (i: number) => {
    const id = ward.people[i].id;
    edit({ ...ward, people: ward.people.filter((_, k) => k !== i), leave: ward.leave.filter((l) => l.person !== id), requests: ward.requests.filter((r) => r.person !== id) }, roster.filter((_, k) => k !== i));
  };
  const addLeave = () => {
    const days = Array.from({ length: n }, (_, i) => a + i).filter((d) => d < D && !ward.leave.some((l) => l.person === who && l.day === d));
    const p = ward.people.findIndex((x) => x.id === who);
    edit({ ...ward, leave: [...ward.leave, ...days.map((day) => ({ person: who, day, kind: 'leave' as const }))] }, roster.map((r, i) => (i === p ? r.map((s, d) => (days.includes(d) ? OFF : s)) : r)));
  };
  const blocks: { person: string; from: number; to: number; kind: string }[] = [];
  for (const l of [...ward.leave].sort((x, y) => x.person.localeCompare(y.person) || x.day - y.day)) {
    const last = blocks[blocks.length - 1];
    if (last && last.person === l.person && last.to === l.day - 1 && last.kind === l.kind) last.to = l.day; else blocks.push({ person: l.person, from: l.day, to: l.day, kind: l.kind });
  }
  const name = (id: string) => ward.people.find((p) => p.id === id)!.name;

  return (
    <main className="page">
      <p className="wide">Changes here are checked against the current roster straight away. Build again when you are ready.</p>
      <h2>People</h2>
      <div className="scroll">
        <table className="people">
          <thead><tr><th scope="col" className="name">Name</th>{skills.map((s) => <th key={s} scope="col">{s[0].toUpperCase() + s.slice(1)}</th>)}{nights.length > 0 && <th scope="col">Nights</th>}<th scope="col">Hours, least</th><th scope="col">Hours, most</th><th scope="col">Days in a row</th><th scope="col">Weekends</th><th scope="col"><span className="sr">Remove</span></th></tr></thead>
          <tbody>{ward.people.map((p, i) => (
            <tr key={p.id}>
              <th scope="row" className="name"><input aria-label="Name" key={p.name} defaultValue={p.name} maxLength={60} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== p.name) setPerson(i, { name: v }); else e.target.value = p.name; }} /></th>
              {skills.map((s) => <td key={s}><input type="checkbox" aria-label={`${p.name}: ${s}`} checked={p.skills.includes(s)} onChange={(e) => setPerson(i, { skills: e.target.checked ? [...p.skills, s] : p.skills.filter((x) => x !== s) })} /></td>)}
              {nights.length > 0 && <td><input type="checkbox" aria-label={`${p.name} works nights`} checked={nights.some((x) => p.maxOf[x.id] !== 0)} onChange={(e) => { const m = { ...p.maxOf }; for (const x of nights) if (e.target.checked) delete m[x.id]; else m[x.id] = 0; setPerson(i, { maxOf: m }); }} /></td>}
              <td><Num label={`${p.name}: least hours`} value={p.minMinutes / 60} max={p.maxMinutes / 60} onSet={(v) => setPerson(i, { minMinutes: v * 60 })} /></td>
              <td><Num label={`${p.name}: most hours`} value={p.maxMinutes / 60} min={p.minMinutes / 60} max={D * longest} onSet={(v) => setPerson(i, { maxMinutes: v * 60 })} /></td>
              <td><Num label={`${p.name}: most days in a row`} value={p.maxRun} min={Math.max(1, p.minRun)} max={14} onSet={(v) => setPerson(i, { maxRun: v })} /></td>
              <td><Num label={`${p.name}: most weekends`} value={p.maxWeekends} max={Math.ceil(D / 7)} onSet={(v) => setPerson(i, { maxWeekends: v })} /></td>
              <td>{ward.people.length > 1 && <button aria-label={`Remove ${p.name}`} onClick={() => remove(i)}>Remove</button>}</td>
            </tr>))}
          </tbody>
        </table>
      </div>
      <button onClick={add}>Add a person</button>

      <div className="cols">
        <section>
          <h2>People needed</h2>
          <table><thead><tr><th scope="col" className="name">Shift</th><th scope="col">Weekdays</th><th scope="col">Weekends</th></tr></thead>
            <tbody>{lines.map((l) => { const label = `${ward.shifts.find((s) => s.id === l.shift)!.name}${l.skill ? `, ${l.skill}` : ''}`; return (
              <tr key={label}><th scope="row" className="name">{label}</th><td><Num label={`${label}, weekdays`} value={needOn(l, false)} max={99} onSet={(v) => setNeed(l, false, v)} /></td><td><Num label={`${label}, weekends`} value={needOn(l, true)} max={99} onSet={(v) => setNeed(l, true, v)} /></td></tr>); })}</tbody></table>
        </section>
        <section>
          <h2>Rules for everyone</h2>
          <div className="rules">
            <label>Most nights in a row <Num label="Most nights in a row" value={ward.policy.maxNightRun} min={1} max={14} onSet={(v) => setPolicy('maxNightRun', v)} /></label>
            <label>Days off after nights <Num label="Days off after nights" value={ward.policy.offAfterNights} max={7} onSet={(v) => setPolicy('offAfterNights', v)} /></label>
            <label>Weight on sharing nights and weekends evenly <Num label="Fairness weight" value={ward.policy.fairness} max={10} step={0.5} onSet={(v) => setPolicy('fairness', v)} /></label>
            <label>Weight on avoiding tiring patterns <Num label="Fatigue weight" value={ward.policy.fatigue} max={10} step={0.5} onSet={(v) => setPolicy('fatigue', v)} /></label>
          </div>
        </section>
        <section>
          <h2>Leave</h2>
          <div className="row">
            <select aria-label="Person on leave" value={who} onChange={(e) => setWho(e.target.value)}>{ward.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            <select aria-label="First day of leave" value={a} onChange={(e) => setA(+e.target.value)}>{Array.from({ length: D }, (_, d) => <option key={d} value={d}>{dayName(ward, d)}</option>)}</select>
            <label className="inline">days <Num label="Days of leave" value={n} min={1} max={D} onSet={setN} /></label>
            <button onClick={addLeave}>Add leave</button>
          </div>
          <ul className="look">{blocks.map((b) => <li key={`${b.person}${b.from}`}><span>{name(b.person)}, {dayName(ward, b.from)}{b.to > b.from ? ` to ${dayName(ward, b.to)}` : ''}{b.kind === 'sick' ? ' (sick)' : b.kind === 'off' ? ' (guaranteed off)' : ''}</span><button onClick={() => edit({ ...ward, leave: ward.leave.filter((l) => !(l.person === b.person && l.day >= b.from && l.day <= b.to)) })}>Remove</button></li>)}</ul>
        </section>
        <section>
          <h2>Requests</h2>
          <ul className="look long">{ward.requests.map((r, i) => <li key={i}><span>{name(r.person)}, {r.shift === null ? `${dayName(ward, r.day)} off` : `${r.want ? 'wants' : 'no'} ${ward.shifts.find((s) => s.id === r.shift)!.name} on ${dayName(ward, r.day)}`}{r.note ? ` (${r.note})` : ''}</span><button onClick={() => edit({ ...ward, requests: ward.requests.filter((_, k) => k !== i) })}>Remove</button></li>)}</ul>
        </section>
      </div>
    </main>
  );
}
