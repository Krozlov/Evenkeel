import type { PersonStats } from '../core/measure.ts';
import { dayName } from '../core/export.ts';
import type { Ward } from '../core/model.ts';

export function Fairness({ ward, stats }: { ward: Ward; stats: PersonStats[] }) {
  const topN = Math.max(1, ...stats.map((s) => Math.max(s.nights, s.fairNights ?? 0))), topW = Math.max(1, ...stats.map((s) => Math.max(s.weekends, s.fairWeekends)));
  const off = stats.filter((s) => s.fairNights !== null).map((s) => Math.abs(s.nights - s.fairNights!)), worst = Math.max(0, ...off);
  const peak = stats.reduce((a, b) => (b.peakRisk > a.peakRisk ? b : a));
  const bar = (v: number, fair: number | null, top: number) => (
    <div className="bar2"><div><i style={{ width: `${(100 * v) / top}%` }} />{fair !== null && <u style={{ left: `${Math.max(0, Math.min(100, (100 * fair) / top))}%` }} />}</div><span>{v}</span></div>
  );
  return (
    <main className="page">
      <h2 className="big">{worst < 1 ? 'Nobody is more than one night from their fair share' : `The widest gap from a fair share is ${worst.toFixed(1)} nights`}</h2>
      <p className="wide">A fair share follows contracted hours, and carries over what each person did in earlier rosters: someone who worked extra nights last time is due fewer now. The line on each bar marks it.</p>
      <div className="scroll">
        <table className="fair">
          <thead><tr><th scope="col" className="name">Name</th><th scope="col">Nights</th><th scope="col">Weekends</th><th scope="col">Hours</th><th scope="col">Requests</th><th scope="col">Highest risk day</th></tr></thead>
          <tbody>{stats.map((s) => (
            <tr key={s.id}>
              <th scope="row" className="name">{s.name}</th>
              <td>{s.fairNights === null ? <span className="hint">No nights</span> : bar(s.nights, s.fairNights, topN)}</td>
              <td>{bar(s.weekends, s.fairWeekends, topW)}</td>
              <td>{s.hours} <span className="hint">of {s.minHours} to {s.maxHours}</span></td>
              <td>{s.asked ? `${s.granted} of ${s.asked}` : <span className="hint">None</span>}</td>
              <td>{s.peakDay < 0 ? '' : <>{s.peakRisk.toFixed(2)} <span className="hint">{dayName(ward, s.peakDay)}</span></>}</td>
            </tr>))}
          </tbody>
        </table>
      </div>
      <h2>About the risk figure</h2>
      <p className="wide">It compares the chance of an accident with a first morning shift, which is 1.00. In pooled studies, risk was about 18% higher on afternoons and 30% higher on nights, and by the fourth night in a row it was about 36% higher than on the first (Folkard and Tucker, 2003; Folkard and Lombardi, 2004). The highest here is {peak.peakRisk.toFixed(2)}, for {peak.name}. These are group averages for comparing rosters. They do not predict what will happen to any one person.</p>
    </main>
  );
}
