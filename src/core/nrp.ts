import { NO_POLICY, type Ward } from './model.ts';

/** Reads the Curtois & Qu (2014) nurse rostering benchmark format. */
export function parseNrp(text: string, name: string): Ward {
  const sections = new Map<string, string[]>();
  let current: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('SECTION_')) sections.set(line.slice(8), (current = []));
    else current.push(line);
  }
  const rows = (s: string) => (sections.get(s) ?? []).map((l) => l.split(','));
  const ward: Ward = {
    name,
    startDate: '2024-01-01',
    days: Number(rows('HORIZON')[0][0]),
    shifts: rows('SHIFTS').map(([id, minutes, not]) => ({
      id, name: id, start: 0, minutes: Number(minutes), notBefore: not ? not.split('|').filter(Boolean) : [],
    })),
    people: rows('STAFF').map((r) => ({
      id: r[0], name: r[0], skills: [],
      maxOf: Object.fromEntries(r[1].split('|').map((x) => x.split('=')).map(([k, v]) => [k, Number(v)])),
      maxMinutes: +r[2], minMinutes: +r[3], maxRun: +r[4], minRun: +r[5], minOff: +r[6], maxWeekends: +r[7],
    })),
    leave: rows('DAYS_OFF').flatMap(([person, ...days]) => days.map((d) => ({ person, day: +d, kind: 'off' as const }))),
    requests: [
      ...rows('SHIFT_ON_REQUESTS').map(([person, d, shift, w]) => ({ person, day: +d, shift, want: true, weight: +w })),
      ...rows('SHIFT_OFF_REQUESTS').map(([person, d, shift, w]) => ({ person, day: +d, shift, want: false, weight: +w })),
    ],
    cover: rows('COVER').map(([d, shift, need, under, over]) => ({ day: +d, shift, need: +need, under: +under, over: +over })),
    policy: NO_POLICY,
  };
  return ward;
}

/** Best known penalties for instances 1-24, all proven optimal except 24. Source: schedulingbenchmarks.org */
export const BEST_KNOWN = [
  607, 828, 1001, 1716, 1143, 1950, 1056, 1300, 439, 4631, 3443, 4040, 1348, 1278, 3828, 3225, 5746, 4459, 3149,
  4769, 21133, 30241, 17285, 40439,
];
