"""Second opinion on the proof engine, from Google OR-Tools CP-SAT.

    pip install ortools
    npx tsx scripts/export-proofs.ts proofs.json
    python scripts/crosscheck.py proofs.json

For every "no" on the example ward this rebuilds the listed facts as a separate model and checks that
  1. together they are infeasible, and
  2. taking away any single one makes them feasible.
It shares no code with the TypeScript solver.
"""
import json
import sys
from ortools.sat.python import cp_model

data = json.load(open(sys.argv[1], encoding="utf-8"))
ward, roster = data["ward"], data["roster"]
SHIFTS = ward["shifts"]
S = {s["id"]: i for i, s in enumerate(SHIFTS)}
PEOPLE = {p["id"]: p for p in ward["people"]}
ORDER = [p["id"] for p in ward["people"]]
D = ward["days"]
POLICY = ward["policy"]


def feasible(case, facts):
    a, b = case["window"]
    m = cp_model.CpModel()
    x = {(p, d, s): m.new_bool_var("") for p in PEOPLE for d in range(a, b + 1) for s in range(len(SHIFTS))}
    for p in PEOPLE:
        for d in range(a, b + 1):
            m.add(sum(x[p, d, s] for s in range(len(SHIFTS))) <= 1)
    use_past = {f["person"] for f in facts if f["kind"] == "before"}

    def on(p, d, s):
        """Variable, known value, or None when the day is not modelled."""
        if a <= d <= b:
            return x[p, d, s]
        past = PEOPLE[p].get("before") or []
        if a == 0 and d < 0 and p in use_past and len(past) + d >= 0:
            return int(past[len(past) + d] == SHIFTS[s]["id"])
        return None

    def busy(p, d):
        v = [on(p, d, s) for s in range(len(SHIFTS))]
        return None if v[0] is None else sum(v)

    def night(p, d):
        v = [on(p, d, s) for s in range(len(SHIFTS)) if SHIFTS[s].get("night")]
        return None if v[0] is None else sum(v)

    def soft(p, d):
        return any(l["person"] == p and l["day"] == d and l["kind"] != "off" for l in ward["leave"])

    def missing(v):
        return any(i is None for i in v)

    span = range(a - 8, b + 1)
    for f in facts:
        k, p, d = f["kind"], f.get("person"), f.get("day")
        me = PEOPLE.get(p)
        if k == "question":
            q = case["q"]
            if q["type"] == "on":
                m.add(x[p, d, S[q["shift"]]] == 1)
            else:
                m.add(busy(p, d) == 0)
        elif k == "leave":
            m.add(busy(p, d) == 0)
        elif k == "promise":
            m.add((x[p, d, S[f["shift"]]] if f.get("shift") else busy(p, d)) == 0)
        elif k == "never":
            for e in range(a, b + 1):
                m.add(x[p, e, S[f["shift"]]] == 0)
        elif k == "cover":
            who = [y for y in PEOPLE if not f.get("skill") or f["skill"] in PEOPLE[y]["skills"]]
            line = next(c for c in ward["cover"] if c["day"] == d and c["shift"] == f["shift"] and c.get("skill") == f.get("skill"))
            have = sum(roster[ORDER.index(y)][d] == S[f["shift"]] for y in who)
            q = case["q"]
            asked = q["type"] == "fill" and (q["day"], q["shift"], q.get("skill")) == (d, f["shift"], f.get("skill"))
            m.add(sum(x[y, d, S[f["shift"]]] for y in who) >= (line["need"] if asked else min(line["need"], have)))
        elif k == "rest":
            for e in span:
                for s, sh in enumerate(SHIFTS):
                    for t in sh["notBefore"]:
                        u, v = on(p, e, s), on(p, e + 1, S[t])
                        if u is not None and v is not None and e + 1 >= a:
                            m.add(u + v <= 1)
        elif k in ("maxRun", "nightRun"):
            n, fn = (me["maxRun"], busy) if k == "maxRun" else (POLICY["maxNightRun"], night)
            for e in span:
                v = [fn(p, e + i) for i in range(n + 1)]
                if not missing(v) and e + n >= a:
                    m.add(sum(v) <= n)
        elif k in ("minOff", "offAfterNights"):
            n = me["minOff"] if k == "minOff" else POLICY["offAfterNights"]
            for g in range(1, n):
                for e in span:
                    u, v, mid = (busy if k == "minOff" else night)(p, e), busy(p, e + g + 1), [busy(p, e + 1 + i) for i in range(g)]
                    if missing([u, v, *mid]) or e + g + 1 < a or any(soft(p, e + 1 + i) for i in range(g)):
                        continue
                    m.add(u + v - sum(mid) <= 1)
        elif k == "minRun":
            for g in range(1, me["minRun"]):
                for e in span:
                    u, v, mid = busy(p, e), busy(p, e + g + 1), [busy(p, e + 1 + i) for i in range(g)]
                    if missing([u, v, *mid]) or e + g + 1 < a or soft(p, e) or soft(p, e + g + 1):
                        continue
                    m.add(sum(mid) - u - v <= g - 1)
        elif k == "weekends":
            w = []
            for sat in range(5, D, 7):
                days = [e for e in (sat, sat + 1) if a <= e <= b]
                if days:
                    v = m.new_bool_var("")
                    for e in days:
                        m.add(busy(p, e) <= v)
                    w.append(v)
            m.add(sum(w) <= me["maxWeekends"])
        elif k in ("maxHours", "minHours"):
            total = sum(x[p, e, s] * SHIFTS[s]["minutes"] for e in range(a, b + 1) for s in range(len(SHIFTS)))
            if k == "maxHours":
                m.add(total <= me["maxMinutes"])
            else:
                raise ValueError("minHours needs the full window")
        elif k == "before":
            pass
        else:
            raise ValueError(k)
    solver = cp_model.CpSolver()
    solver.parameters.num_workers = 1
    solver.parameters.max_time_in_seconds = 30
    r = solver.solve(m)
    assert r in (cp_model.OPTIMAL, cp_model.FEASIBLE, cp_model.INFEASIBLE)
    return r != cp_model.INFEASIBLE


bad = removed = 0
kinds = {}
for c in data["cases"]:
    if feasible(c, c["facts"]):
        bad += 1
        print("NOT A PROOF", c["q"], [f["text"] for f in c["facts"]])
    for i, f in enumerate(c["facts"]):
        kinds[f["kind"]] = kinds.get(f["kind"], 0) + 1
        if c["minimal"]:
            removed += 1
            if not feasible(c, c["facts"][:i] + c["facts"][i + 1:]):
                bad += 1
                print("NOT NEEDED", c["q"], f["text"])
print(f"{len(data['cases'])} proofs confirmed infeasible, {removed} single removals confirmed feasible, {bad} disagreements")
print("facts used:", kinds)
sys.exit(bad > 0)
