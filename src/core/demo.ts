import type { Person, Request, Shift, Ward } from './model.ts';

/** A fictional 28-day medical ward: 22 nurses, three shifts, two scarce skills. */
export function demoWard(): Ward {
  const shifts: Shift[] = [
    { id: 'M', name: 'Morning', start: 7 * 60, minutes: 480, notBefore: [] },
    { id: 'A', name: 'Afternoon', start: 15 * 60, minutes: 480, notBefore: ['M'] },
    { id: 'N', name: 'Night', start: 23 * 60, minutes: 480, night: true, notBefore: ['M', 'A'] },
  ];
  const full = { minMinutes: 18 * 480, maxMinutes: 20 * 480, maxRun: 5, minRun: 2, minOff: 2, maxWeekends: 3 };
  const part = { minMinutes: 11 * 480, maxMinutes: 13 * 480, maxRun: 4, minRun: 2, minOff: 2, maxWeekends: 2 };
  const P = (id: string, name: string, skills: string, kind: typeof full, before: string, carried: [number, number], maxOf: Record<string, number> = {}): Person => ({
    id, name, skills: skills ? skills.split(' ') : [], maxOf, ...kind,
    before: [...before].map((c) => (c === '-' ? null : c)), carried: { nights: carried[0], weekends: carried[1] },
  });
  const people = [
    P('ayu', 'Ayu Lestari', 'charge ventilator', full, '-MMAA', [1, 0]),
    P('bima', 'Bima Santoso', 'charge', full, 'AA---', [-1, 0]),
    P('citra', 'Citra Dewi', 'ventilator', full, 'NNN--', [2, 1]),
    P('daniel', 'Daniel Okafor', 'charge ventilator', full, '--MMM', [0, 0]),
    P('eka', 'Eka Putri', '', full, 'MMM--', [0, -1]),
    P('farah', 'Farah Aziz', 'charge', full, '---NN', [0, 1]),
    P('grace', 'Grace Tan', 'ventilator', full, 'MM--A', [0, 0], { N: 0 }),
    P('hadi', 'Hadi Wijaya', '', full, '--AAA', [1, 0]),
    P('indra', 'Indra Gunawan', 'charge ventilator', full, 'A--MM', [0, 0]),
    P('joan', 'Joan Reyes', '', full, 'NN---', [1, 1]),
    P('kiran', 'Kiran Patel', '', full, 'MMMM-', [0, 0]),
    P('lina', 'Lina Halim', '', full, '--NNN', [0, -1]),
    P('maya', 'Maya Sari', '', full, 'AAA--', [-1, 0]),
    P('nadia', 'Nadia Rahman', '', full, '---MM', [0, 0]),
    P('omar', 'Omar Haddad', '', part, '-AA--', [0, 0]),
    P('putu', 'Putu Ariani', '', part, 'MM---', [0, 0], { N: 0 }),
    P('rosa', 'Rosa Lim', 'charge', part, '--MM-', [0, 1], { N: 0 }),
    P('sari', 'Sari Hartono', '', part, '---AA', [1, 0]),
    P('tom', 'Tom Becker', '', part, 'NN---', [0, 0]),
    P('umi', 'Umi Kartika', 'ventilator', part, '-----', [0, 0], { N: 0 }),
    P('vera', 'Vera Novak', '', part, 'AA---', [-1, 0]),
    P('wira', 'Wira Pratama', '', part, '--MM-', [0, 0]),
  ];
  const cover: Ward['cover'] = [];
  for (let day = 0; day < 28; day++) {
    const we = day % 7 >= 5;
    for (const [shift, need] of [['M', we ? 4 : 5], ['A', 4], ['N', 3]] as const) {
      cover.push({ day, shift, need, under: 100, over: 8 });
      cover.push({ day, shift, skill: 'charge', need: 1, under: 150, over: 0 });
      cover.push({ day, shift, skill: 'ventilator', need: 1, under: 150, over: 0 });
    }
  }
  const off = (person: string, days: number[], weight: number, note: string): Request[] => days.map((day) => ({ person, day, shift: null, want: false, weight, note }));
  const not = (person: string, days: number[], shift: string, weight: number, note: string): Request[] => days.map((day) => ({ person, day, shift, want: false, weight, note }));
  const want = (person: string, days: number[], shift: string, weight: number, note: string): Request[] => days.map((day) => ({ person, day, shift, want: true, weight, note }));
  return {
    name: 'Ward 5, Medical', startDate: '2027-01-04', days: 28, shifts, people, cover,
    leave: [
      ...[7, 8, 9, 10, 11].map((day) => ({ person: 'grace', day, kind: 'leave' as const })),
      ...[14, 15, 16, 17, 18].map((day) => ({ person: 'joan', day, kind: 'leave' as const })),
      ...[21, 22, 23, 24, 25].map((day) => ({ person: 'hadi', day, kind: 'leave' as const })),
      ...[10, 11, 12, 13].map((day) => ({ person: 'citra', day, kind: 'leave' as const })),
      { person: 'umi', day: 12, kind: 'off' as const },
      ...[12, 13].map((day) => ({ person: 'daniel', day, kind: 'leave' as const })),
    ],
    requests: [
      ...off('ayu', [12], 20, "Daughter's birthday"),
      ...off('bima', [5, 6], 12, 'Family visiting'),
      ...not('citra', [0, 1, 2], 'N', 15, 'Just finished a run of nights'),
      ...off('daniel', [19], 10, 'Moving house'),
      ...off('eka', [19, 20], 15, "Sister's wedding"),
      ...not('farah', [4, 11, 18, 25], 'A', 8, 'Friday prayers and family dinner'),
      ...want('grace', [14, 15], 'M', 6, 'Mentoring a new starter'),
      ...off('indra', [24], 10, 'Dentist'),
      ...not('joan', [1, 8, 22], 'A', 8, 'Evening class'),
      ...off('kiran', [15], 12, 'School play'),
      ...off('lina', [26, 27], 10, 'Weekend away'),
      ...want('maya', [2, 3], 'M', 6, 'Nursery hours'),
      ...not('maya', [9, 10, 16, 17], 'N', 8, 'No childcare overnight'),
      ...off('nadia', [6], 10, 'Marathon'),
      ...off('omar', [3], 15, 'Exam'),
      ...off('putu', [16], 20, 'Temple ceremony'),
      ...want('sari', [8, 9], 'A', 6, 'Matches partner’s shifts'),
      ...off('tom', [13], 10, 'Birthday'),
      ...off('umi', [10, 17], 8, 'Physiotherapy'),
      ...off('vera', [20], 12, 'Concert'),
      ...off('wira', [2], 10, 'Driving test'),
    ],
    policy: { maxNightRun: 4, offAfterNights: 2, fairness: 1, fatigue: 1 },
  };
}
