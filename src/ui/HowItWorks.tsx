import bench from '../../bench/results.json';

export function HowItWorks() {
  const rows = bench.results, hit = rows.filter((r) => r.cost === r.best).length, near = rows.filter((r) => r.gap <= 3).length;
  const mid = [...rows].sort((a, b) => a.gap - b.gap)[Math.floor(rows.length / 2)].gap;
  return (
    <main className="page how">
      <h2 className="big">A roster shapes people's sleep and family life. They should be able to ask why.</h2>
      <p className="wide">Most scheduling tools hand down an answer. Evenkeel can also defend it. Ask for a change and you get either a plan that works, or a short list of facts that together make it impossible.</p>
      <div className="cols">
        <section><h2>Building</h2><p>The rules for one person's days, such as rest between shifts, longest run and days off after nights, are compiled into a small state machine. A dynamic program then finds that person's cheapest legal pattern exactly. The search takes a few people off the roster at a time and puts them back this way, so personal rules hold at every step.</p></section>
        <section><h2>Knowing how good it is</h2><p>Put a price on every place that needs filling, and the problem splits into one exact calculation per person. By Lagrangian duality their total can never exceed the cost of the best legal roster. That gives a floor, so you can see how much room is left. The same prices guide the search.</p></section>
        <section><h2>Proving a no</h2><p>Each fact, such as a leave day or a rest rule, is given to a logic solver behind its own switch. When the switches cannot all be on, it reports which ones clash. Facts are then removed one by one until every one left is essential. Simple shortages of people are caught first, by a minimum cut.</p></section>
        <section><h2>Repairing gently</h2><p>After a sick call, the past is locked and every change to someone's plans has a price: more for a lost day off, and more at short notice. The same search then finds cover, and you choose between leaving people alone and filling every place.</p></section>
      </div>
      <h2>Measured against the standard test set</h2>
      <p className="wide">These are the Curtois and Qu nurse rostering instances, whose best known scores are published and proven optimal. With {bench.seconds} seconds and one thread each, Evenkeel matched the optimum on {hit} of {rows.length}, came within 3% on {near}, and had a median gap of {mid.toFixed(1)}%. Every roster was checked by separate code. The largest ones need more time than this.</p>
      <div className="scroll"><table className="bench">
        <thead><tr><th className="name" scope="col">Instance</th><th scope="col">People</th><th scope="col">Days</th><th scope="col">Shifts</th><th scope="col">Best known</th><th scope="col">Evenkeel</th><th scope="col">Gap</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.instance}><th className="name" scope="row">{r.instance}</th><td>{r.staff}</td><td>{r.days}</td><td>{r.shifts}</td><td>{r.best.toLocaleString('en-GB')}</td><td>{r.cost.toLocaleString('en-GB')}</td><td>{r.gap === 0 ? 'Optimal' : `${r.gap.toFixed(1)}%`}</td></tr>)}</tbody>
      </table></div>
      <h2>What it does not do</h2>
      <p className="wide">It knows only the rules you give it. It does not check employment law, and the risk figures are group averages from published studies. A person should read every roster before it goes out.</p>
    </main>
  );
}
