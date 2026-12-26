# Evenkeel

**A shift roster that explains itself.**

Hospitals, factories, hotels and call centres run on rosters that decide when people sleep and which birthdays they miss. When someone asks for a day off and hears "no", they rarely learn why. Often the manager does not know either.

Evenkeel builds the roster, repairs it after a sick call, and answers "why not?" with a proof:

> **Can Grace have Sat 16 Jan off?** No. It cannot happen while all of these are true:
> Ayu was promised that day (daughter's birthday) · Umi is guaranteed off · Daniel is on leave · Citra is on leave · Morning needs a ventilator nurse · Afternoon needs a ventilator nurse
>
> *Change any one of them and this obstacle is gone.*

![Asking why a day off is not possible](docs/why-not.png)

It runs entirely in the browser. There is no server, no account, and staff data never leaves the page.

## Try it

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
npm install
npm run dev        # open the address it prints
```

`npm run build` makes one self-contained file, `dist/index.html`. Open it by double-clicking, or host it anywhere.

Things to try on the example ward:
1. Press **Why?** beside the gap on Sat 16 January.
2. Type `Bima minta libur Sabtu depan, acara keluarga` or `Kiran can't do nights 14-16 Jan`, then ask if it can be done.
3. Pick any shift, choose **Find cover**, and compare the plans.

## How it works

| Part | Idea | File |
|---|---|---|
| **Rules** | Each person's rules about the order of days compile into one finite automaton. | `src/core/compile.ts` |
| **Building** | Large neighbourhood search with simulated annealing. Every step places a person with an *exact* dynamic program over their automaton, hours, weekends and night count, so personal rules always hold. | `src/core/search.ts` |
| **Knowing how good it is** | Lagrangian relaxation of the cover constraints splits the problem into one dynamic program per person. This gives a proven floor on the score, and prices that steer the search. | `src/core/search.ts` |
| **Proving a no** | A CDCL SAT solver written from scratch. Each fact has its own switch; the clashing set is shrunk until every fact in it is necessary. Head-count shortages, which defeat clause learning, are caught by a minimum cut. | `src/core/sat.ts`, `explain.ts` |
| **Finding a yes** | The same solver looks for a way that changes only nearby days, then gives people their own weeks back one by one. | `src/core/explain.ts` |
| **Repair** | The past is locked, and each change to someone's plans costs more for lost days off and short notice. | `src/core/adjust.ts` |
| **Wellbeing** | Nights and weekends are shared by contracted hours, with last period's debts carried over. Tiring patterns are priced from published accident-risk data. | `src/core/risk.ts` |

A useful trick: explanations start from a window of one day and widen. Leaving days out can only make a request *easier*, so "impossible" in a small window is a proof for the whole month. On the example ward, 24 of the 29 proofs found this way needed only a single day.

## Results

[Curtois and Qu](http://www.schedulingbenchmarks.org/) nurse rostering instances 1 to 19. One thread, 60 seconds each, one run with seed 1.

**Matched the proven optimum on 5 of 19. Within 3% on 11. Median gap 1.8%. All 19 rosters valid.**

| Instance | People | Days | Shift types | Best known | Evenkeel | Gap |
|---|---|---|---|---|---|---|
| 1 | 8 | 14 | 1 | 607 | 607 | **optimal** |
| 2 | 14 | 14 | 2 | 828 | 828 | **optimal** |
| 3 | 20 | 14 | 3 | 1,001 | 1,001 | **optimal** |
| 4 | 10 | 28 | 2 | 1,716 | 1,716 | **optimal** |
| 5 | 16 | 28 | 2 | 1,143 | 1,143 | **optimal** |
| 6 | 18 | 28 | 3 | 1,950 | 1,960 | 0.51% |
| 7 | 20 | 28 | 3 | 1,056 | 1,067 | 1.04% |
| 8 | 30 | 28 | 4 | 1,300 | 1,346 | 3.54% |
| 9 | 36 | 28 | 4 | 439 | 450 | 2.51% |
| 10 | 40 | 28 | 5 | 4,631 | 4,654 | 0.5% |
| 11 | 50 | 28 | 6 | 3,443 | 3,444 | 0.03% |
| 12 | 60 | 28 | 10 | 4,040 | 4,114 | 1.83% |
| 13 | 120 | 28 | 18 | 1,348 | 3,065 | 127.37% |
| 14 | 32 | 42 | 4 | 1,278 | 1,370 | 7.2% |
| 15 | 45 | 42 | 6 | 3,828 | 4,481 | 17.06% |
| 16 | 20 | 56 | 3 | 3,225 | 3,424 | 6.17% |
| 17 | 32 | 56 | 4 | 5,746 | 6,083 | 5.86% |
| 18 | 22 | 84 | 3 | 4,459 | 4,982 | 11.73% |
| 19 | 40 | 84 | 5 | 3,149 | 3,645 | 15.75% |

Read these fairly:
- Search settings were tuned on instances 5 to 12, so those are not blind results.
- Large instances are weak at this time limit, number 13 above all. Instances 20 to 24, which cover six months to a year, were not run.
- Specialised solvers with more time do better.

Repeat it with `npm run bench -- 60 1 19 1`.

## How it is checked

- **An independent referee** (`src/core/check.ts`) shares no code with the optimiser and recounts every rule and penalty.
- **Brute force:** on small random wards, the tests try every possible roster and require the same optimum from the optimiser and the same yes or no from the proof engine.
- **The SAT solver** is compared with truth tables on 3,000 random formulas, cores included.
- **A second opinion from Google OR-Tools:** `scripts/crosscheck.py` rebuilds each proof as a separate model. On the example ward it confirmed all 29 proofs, and that all 126 single facts are necessary.

```bash
npm test
```

## Limits

- It knows only the rules it is given. It does not know employment law in any country.
- Risk figures are group averages from pooled studies (Folkard and Tucker, 2003; Folkard and Lombardi, 2004). They compare rosters and say nothing certain about one person.
- When neither a plan nor a proof is found in time, it says so.
- The example ward is fictional, and this has not been used on a real one. A person should read every roster before it goes out.

## Related work

Nurse rostering has a long research history, and tools such as OR-Tools and Timefold solve it well. Evenkeel's focus is the explanation: short, minimal, in plain words, and private to the browser.

Benchmark data: T. Curtois and R. Qu (2014), *Computational results on new staff scheduling benchmark instances*. The files in `bench/instances` belong to their authors.

MIT licence. The font is Schibsted Grotesk (SIL Open Font Licence).
