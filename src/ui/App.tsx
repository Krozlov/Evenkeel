import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { promisesOf, type Answer } from '../core/ask.ts';
import type { Option } from '../core/adjust.ts';
import { check } from '../core/check.ts';
import { demoWard } from '../core/demo.ts';
import demo from '../core/demo-roster.json';
import type { Question } from '../core/explain.ts';
import { dayMonth, dayName, fromJson, toCsv, toIcs, toJson } from '../core/export.ts';
import { measure } from '../core/measure.ts';
import { OFF, type Roster, type Ward } from '../core/model.ts';
import { askEngine, build, repairEngine, Stopped, stopAll, type BuildProgress } from './engine.ts';
import { Fairness } from './Fairness.tsx';
import { Grid, type Cell } from './Grid.tsx';
import { HowItWorks } from './HowItWorks.tsx';
import { Panel, type View } from './Panel.tsx';
import { Setup } from './Setup.tsx';

export interface Doc { ward: Ward; roster: Roster; score: { cost: number; floor: number } | null }
const KEY = 'evenkeel.v1';

const fresh = (): Doc => ({ ward: demoWard(), roster: demo.roster, score: { cost: demo.cost, floor: demo.floor } });
function load(): Doc {
  try { const t = localStorage.getItem(KEY); if (t) return { ...fromJson(t), score: null }; } catch { /* start again from the demo */ }
  return fresh();
}

const TABS = { roster: 'Roster', fairness: 'Fairness', setup: 'People and rules', how: 'How it works' } as const;
type Tab = keyof typeof TABS;
const tabOf = (): Tab => { const h = location.hash.slice(1); return h in TABS ? (h as Tab) : 'roster'; };

export function App() {
  const [doc, setDoc] = useState<Doc>(load);
  const [past, setPast] = useState<Doc[]>([]);
  const [tab, setTab] = useState<Tab>(tabOf);
  const [cell, setCell] = useState<Cell | null>(null);
  const [view, setView] = useState<View>({ kind: 'home' });
  const [from, setFrom] = useState(0);
  const [seconds, setSeconds] = useState(15);
  const [progress, setProgress] = useState<BuildProgress | null>(null);
  const [notice, setNotice] = useState('');
  const [stale, setStale] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLElement>(null);
  const { ward, roster } = doc;

  useEffect(() => { try { localStorage.setItem(KEY, toJson(ward, roster)); } catch { /* private window: works without saving */ } }, [ward, roster]);
  useEffect(() => { const f = () => setTab(tabOf()); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);

  const commit = useCallback((next: Partial<Doc>) => {
    setDoc((d) => { setPast((p) => [...p.slice(-40), d]); return { ...d, score: null, ...next }; });
  }, []);
  const undo = () => setPast((p) => { if (p.length) { setDoc(p[p.length - 1]); setView({ kind: 'home' }); setStale(false); } return p.slice(0, -1); });

  const verdict = useMemo(() => check(ward, roster), [ward, roster]);
  const stats = useMemo(() => measure(ward, roster), [ward, roster]);
  const promises = useMemo(() => promisesOf(ward, roster), [ward, roster]);
  const empty = verdict.gaps.filter((g) => g.have < g.need);
  // Lines without a skill count bodies on shift. Skill lines are checks on who those people are, so they are counted apart.
  const tally = (skill: boolean) => {
    const need = ward.cover.filter((c) => !!c.skill === skill).reduce((t, c) => t + c.need, 0);
    return { need, met: need - empty.filter((g) => !!g.skill === skill).reduce((t, g) => t + g.need - g.have, 0) };
  };
  const bodies = tally(false), skilled = tally(true), missing = bodies.need - bodies.met + skilled.need - skilled.met;

  const preview: Option | Answer['plan'] | null = view.kind === 'answer' ? (view.answer.verdict === 'yes' || view.peek ? view.answer.plan ?? null : null) : view.kind === 'repair' ? view.options[view.pick] ?? null : null;

  const failed = (e: unknown) => { if (!(e instanceof Stopped)) setNotice(e instanceof Error ? e.message : String(e)); setView({ kind: 'home' }); };
  const show = () => { if (matchMedia('(max-width: 1000px)').matches) requestAnimationFrame(() => panel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })); };

  const ask = async (question: Question) => {
    stopAll(); setNotice('');
    setView({ kind: 'thinking', text: 'Looking for a way, and for a proof that there is none' }); show();
    try { setView({ kind: 'answer', question, answer: await askEngine(ward, roster, question, from) }); } catch (e) { failed(e); }
  };
  const sick = async (person: string, days: number[]) => {
    stopAll(); setNotice('');
    setView({ kind: 'thinking', text: 'Working out who could cover' }); show();
    try { setView({ kind: 'repair', person, days, pick: 0, options: await repairEngine(ward, roster, { from: days[0], absent: { person, days }, promises, ms: 4500 }) }); } catch (e) { failed(e); }
  };
  const rebuild = async () => {
    stopAll(); setNotice(''); setCell(null); setView({ kind: 'home' });
    setProgress({ cost: NaN, floor: NaN, share: 0 });
    try {
      const r = await build(ward, roster, seconds, setProgress);
      commit({ roster: r.roster, score: { cost: r.cost, floor: Math.max(r.floor, !stale && doc.score ? doc.score.floor : -Infinity) } });
      setStale(false);
      setNotice(r.stuck.length ? `No legal pattern exists for ${r.stuck.join(', ')}. Check their contract and leave.` : `Done. ${r.tried.toLocaleString('en-GB')} rearrangements tried.`);
    } catch (e) { failed(e); } finally { setProgress(null); }
  };
  const go = (t: Tab) => { history.replaceState(null, '', `#${t}`); setTab(t); };
  const edit = (w: Ward, r: Roster = roster) => { commit({ ward: w, roster: r }); setStale(true); setView({ kind: 'home' }); setCell(null); };

  const open = async (f: File | undefined) => {
    if (!f) return;
    try { const s = fromJson(await f.text()); commit({ ward: s.ward, roster: s.roster }); setStale(false); setCell(null); setView({ kind: 'home' }); setFrom(0); setNotice(`Opened ${f.name}.`); }
    catch (e) { setNotice((e as Error).message); }
  };

  return (
    <>
      <header>
        <div className="bar">
          <b className="brand"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 21h26M9 12h14" /></svg>Evenkeel</b>
          <nav aria-label="Views">{(Object.keys(TABS) as Tab[]).map((t) => <button key={t} aria-current={t === tab ? 'page' : undefined} onClick={() => go(t)}>{TABS[t]}</button>)}</nav>
        </div>
        {tab !== 'how' && (
          <div className="lead">
            <div>
              <p className="where">{ward.name}, {dayMonth(ward, 0)} to {dayMonth(ward, ward.days - 1)}</p>
              <h1>{headline(verdict.violations.length, missing)}</h1>
              <p className="sum">
                {bodies.met} of {bodies.need} shifts staffed, {skilled.need > 0 && <>{skilled.met} of {skilled.need} skill needs met, </>}{ward.requests.length - verdict.refused.length} of {ward.requests.length} requests granted.
                {doc.score && doc.score.floor > 0 && <> Score {Math.round(doc.score.cost)}, lower is better. <span title="Proven by Lagrangian duality: see How it works">No legal roster can score below {Math.floor(doc.score.floor)}.</span></>}
              </p>
            </div>
            <div className="do">
              {progress ? (
                <div className="running" role="status">
                  <div className="track"><i style={{ width: `${Math.min(100, progress.share * 100)}%` }} /></div>
                  <span>{Number.isFinite(progress.cost) ? `Best score so far ${Math.round(progress.cost)}` : 'Starting'}</span>
                  <button onClick={stopAll}>Stop</button>
                </div>
              ) : (
                <>
                  <button className="main" onClick={rebuild}>{stale ? 'Rebuild with changes' : 'Improve this roster'}</button>
                  <label className="inline">for <select value={seconds} onChange={(e) => setSeconds(+e.target.value)}><option value={5}>5 s</option><option value={15}>15 s</option><option value={60}>1 min</option><option value={300}>5 min</option></select></label>
                </>
              )}
              <button onClick={undo} disabled={!past.length}>Undo</button>
              <Export ward={ward} roster={roster} onOpen={() => file.current?.click()} onReset={() => { commit(fresh()); setStale(false); setView({ kind: 'home' }); setCell(null); setFrom(0); }} say={setNotice} />
              <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ''; }} />
            </div>
          </div>
        )}
        {notice && <p className="notice" role="status">{notice} <button onClick={() => setNotice('')}>Dismiss</button></p>}
      </header>

      {tab === 'roster' && (
        <main className="work">
          <Grid ward={preview?.ward ?? ward} roster={preview?.roster ?? roster} before={preview ? roster : undefined} verdict={preview?.verdict ?? verdict} cell={cell} from={from} about={view.kind === 'answer' && view.question.type !== 'fill' ? `${view.question.person}|${view.question.day}` : undefined}
            onCell={(c) => { setCell(c); if (view.kind !== 'thinking') setView({ kind: 'cell' }); }} />
          <Panel ref={panel} ward={ward} roster={roster} stats={stats} verdict={verdict} promises={promises} view={view} cell={cell} from={from}
            setFrom={setFrom} setView={setView} ask={ask} sick={sick}
            stop={() => { stopAll(); setView({ kind: cell ? 'cell' : 'home' }); }}
            apply={(o) => { commit({ ward: o.ward, roster: o.roster }); setView({ kind: 'home' }); setCell(null); setNotice(`${o.changes.length} change${o.changes.length === 1 ? '' : 's'} made. Undo puts them back.`); }}
            assign={(c, s) => { const r = roster.map((x) => x.slice()); r[c.person][c.day] = s; commit({ roster: r }); }}
            request={(rs) => { commit({ ward: { ...ward, requests: [...ward.requests, ...rs] } }); setStale(true); }} />
        </main>
      )}
      {tab === 'fairness' && <Fairness ward={ward} stats={stats} />}
      {tab === 'setup' && <Setup ward={ward} roster={roster} edit={edit} />}
      {tab === 'how' && <HowItWorks />}
      <footer>
        <p>Everything runs in this page. No names, rosters or requests are sent anywhere. {ward.name === demoWard().name && 'The ward and people shown are fictional.'}</p>
      </footer>
    </>
  );
}

function headline(broken: number, missing: number) {
  if (broken) return `${broken} rule${broken === 1 ? ' is' : 's are'} broken`;
  return missing ? `Every rule kept, ${missing} gap${missing === 1 ? '' : 's'} left` : 'Every rule kept, no gaps';
}

function Export({ ward, roster, onOpen, onReset, say }: { ward: Ward; roster: Roster; onOpen: () => void; onReset: () => void; say: (s: string) => void }) {
  const [person, setPerson] = useState(ward.people[0].id);
  const box = useRef<HTMLDetailsElement>(null);
  const framed = window.self !== window.top;
  const who = ward.people.find((p) => p.id === person) ?? ward.people[0];
  // Some hosts block downloads from a framed page, so there the same content is copied instead.
  const give = async (name: string, type: string, text: string) => {
    box.current?.removeAttribute('open');
    if (framed) {
      try { await navigator.clipboard.writeText(text); say(`Copied. Paste it into a file called ${name}.`); } catch { say('This page is not allowed to use the clipboard.'); }
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const verb = framed ? 'Copy' : 'Download';
  return (
    <details className="menu" ref={box}>
      <summary>File</summary>
      <div>
        <button onClick={() => give('roster.csv', 'text/csv', '\ufeff' + toCsv(ward, roster))}>{verb} spreadsheet (.csv)</button>
        <button onClick={() => give('roster.json', 'application/json', toJson(ward, roster))}>{verb} full copy (.json)</button>
        <label>Calendar for<select value={who.id} onChange={(e) => setPerson(e.target.value)}>{ward.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <button onClick={() => give(`${who.id}.ics`, 'text/calendar', toIcs(ward, roster, who.id))}>{verb} calendar (.ics)</button>
        <hr />
        <button onClick={() => { box.current?.removeAttribute('open'); onOpen(); }}>Open a full copy</button>
        <button onClick={() => { box.current?.removeAttribute('open'); onReset(); }}>Reset to the example ward</button>
      </div>
    </details>
  );
}

export const shiftName = (ward: Ward, s: number) => (s === OFF ? 'Off' : ward.shifts[s].name);
export { dayName };
