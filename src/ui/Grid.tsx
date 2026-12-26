import { memo, useMemo } from 'react';
import type { Verdict } from '../core/check.ts';
import { dayName, dayMonth, weekday } from '../core/export.ts';
import { isWeekend, OFF, type Roster, type Ward } from '../core/model.ts';
import { bandOf } from '../core/risk.ts';

export interface Cell { person: number; day: number }
interface Props { ward: Ward; roster: Roster; before?: Roster; verdict: Verdict; cell: Cell | null; from: number; about?: string; onCell: (c: Cell) => void }

export const Grid = memo(function Grid({ ward, roster, before, verdict, cell, from, about, onCell }: Props) {
  const D = ward.days;
  const marks = useMemo(() => {
    const m = new Map<string, { away?: string; ask?: string; refused?: boolean; bad?: string }>();
    const at = (p: string, d: number) => { const k = `${p}|${d}`; let v = m.get(k); if (!v) m.set(k, (v = {})); return v; };
    for (const l of ward.leave) at(l.person, l.day).away = l.kind;
    const refused = new Set(verdict.refused.map((r) => r.index));
    ward.requests.forEach((r, i) => { const v = at(r.person, r.day); v.ask = r.note ?? 'Request'; v.refused ||= refused.has(i); });
    for (const x of verdict.violations) if (x.day >= 0) at(x.person, x.day).bad = x.text;
    return m;
  }, [ward, verdict]);
  const lines = useMemo(() => {
    const keys = new Map<string, { label: string; shift: string; skill?: string }>();
    for (const c of ward.cover) keys.set(`${c.shift}|${c.skill ?? ''}`, { label: `${ward.shifts.find((s) => s.id === c.shift)!.name}${c.skill ? `, ${c.skill}` : ''}`, shift: c.shift, skill: c.skill });
    const need = new Map(ward.cover.map((c) => [`${c.shift}|${c.skill ?? ''}|${c.day}`, c.need]));
    return [...keys.entries()].sort((a, b) => (a[1].skill ?? '').localeCompare(b[1].skill ?? '')).map(([k, v]) => {
      const s = ward.shifts.findIndex((x) => x.id === v.shift);
      const who = ward.people.flatMap((p, i) => (!v.skill || p.skills.includes(v.skill) ? [i] : []));
      return { ...v, k, days: Array.from({ length: D }, (_, d) => ({ have: who.filter((i) => roster[i][d] === s).length, need: need.get(`${k}|${d}`) ?? 0 })) };
    });
  }, [ward, roster, D]);

  const move = (e: React.KeyboardEvent, p: number, d: number) => {
    const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    if (!step) return;
    e.preventDefault();
    const t = e.currentTarget.closest('table')!.querySelector<HTMLElement>(`[data-c="${p + step[0]}-${d + step[1]}"]`);
    t?.focus();
  };

  return (
    <section className="grid" aria-label="Roster">
      <div className="scroll" tabIndex={-1}>
        <table>
          <thead>
            <tr>
              <th className="name" scope="col">{before ? 'Proposed' : 'Name'}</th>
              {Array.from({ length: D }, (_, d) => (
                <th key={d} scope="col" className={cls(isWeekend(d) && 'we', d < from && 'past', d === cell?.day && 'on')} title={dayName(ward, d)}>
                  <span>{weekday(ward, d).slice(0, 2)}</span>{dayMonth(ward, d).split(' ')[0]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ward.people.map((p, i) => (
              <tr key={p.id} className={cell?.person === i ? 'on' : undefined}>
                <th className="name" scope="row">{p.name}</th>
                {roster[i].map((s, d) => {
                  const m = marks.get(`${p.id}|${d}`), changed = before && before[i][d] !== s;
                  const sh = s === OFF ? null : ward.shifts[s];
                  const text = sh ? sh.name : m?.away === 'sick' ? 'Sick' : m?.away === 'leave' ? 'Leave' : 'Off';
                  const label = `${p.name}, ${dayName(ward, d)}: ${text}${changed ? `, was ${before![i][d] === OFF ? 'off' : ward.shifts[before![i][d]].name}` : ''}${m?.ask ? `. Asked: ${m.ask}${m.refused ? ' (not granted)' : ''}` : ''}${m?.bad ? `. ${m.bad}` : ''}`;
                  const here = cell?.person === i && cell.day === d;
                  return (
                    <td key={d} className={cls(isWeekend(d) && 'we', d < from && 'past')}>
                      <button data-c={`${i}-${d}`} tabIndex={here || (!cell && i === 0 && d === 0) ? 0 : -1} aria-label={label} title={label} aria-pressed={here}
                        className={cls('c', sh ? bandOf(sh.start, sh.night) : m?.away ? 'away' : 'off', changed && 'changed', about === `${p.id}|${d}` && 'about', m?.bad && !before && 'bad')}
                        onClick={() => onCell({ person: i, day: d })} onKeyDown={(e) => move(e, i, d)}>
                        {sh ? sh.id : m?.away === 'sick' ? 'S' : m?.away === 'leave' ? 'L' : m?.away ? '–' : ''}
                        {m?.ask && <i className={m.refused ? 'no' : 'yes'} />}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          <tfoot>
            {lines.map((l) => (
              <tr key={l.k}>
                <th className="name" scope="row">{l.label}</th>
                {l.days.map((x, d) => <td key={d} className={cls(isWeekend(d) && 'we', x.have < x.need && 'short', x.have > x.need && !l.skill && 'extra')} title={`${l.label}, ${dayName(ward, d)}: ${x.have} of ${x.need}`}>{x.need || x.have ? x.have : ''}</td>)}
              </tr>
            ))}
          </tfoot>
        </table>
      </div>
      <p className="key">
        {ward.shifts.map((s) => <span key={s.id}><b className={cls('c', bandOf(s.start, s.night))}>{s.id}</b>{s.name}</span>)}
        <span><b className="c away">L</b>Leave</span>
        <span><b className="c off"><i className="yes" /></b>Request granted</span>
        <span><b className="c off"><i className="no" /></b>Not granted</span>
        <span>Rows at the foot count people per shift. Red is short.</span>
      </p>
    </section>
  );
});

export const cls = (...a: (string | false | undefined | null)[]) => a.filter(Boolean).join(' ') || undefined;
