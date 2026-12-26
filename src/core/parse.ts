import type { Request, Ward } from './model.ts';

/**
 * Reads a request the way people type them, in English or Indonesian:
 *
 *   "Ayu can't do nights 14-16 Jan, exam"     "Bima minta libur Sabtu depan, acara keluarga"
 *
 * This is a small hand-written grammar, not a language model: nothing leaves the page, and it says what it did not
 * understand instead of guessing. The caller shows the result for confirmation before using it.
 */
export interface Parsed { requests: Request[]; person?: string; problem?: string }

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DAYS_ID = ['senin', 'selasa', 'rabu', 'kamis', 'jumat', 'sabtu', 'minggu'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTHS_ID: Record<string, number> = { mei: 4, agu: 7, agt: 7, okt: 9, des: 11, maret: 2 };
const SHIFT_WORDS: [RegExp, 'morning' | 'afternoon' | 'night'][] = [
  [/\b(nights?|malam)\b/, 'night'],
  [/\b(afternoons?|evenings?|lates?|sore|siang)\b/, 'afternoon'],
  [/\b(mornings?|earl(?:y|ies)|pagi)\b/, 'morning'],
];

const monthOf = (w: string): number | null => {
  const m = MONTHS.indexOf(w.slice(0, 3));
  return m >= 0 ? m : MONTHS_ID[w] ?? MONTHS_ID[w.slice(0, 3)] ?? null;
};

export function parseRequest(text: string, ward: Ward, today = 0): Parsed {
  const lower = text.toLowerCase().replace(/[’‘]/g, "'");
  const words = lower.split(/[^\p{L}\p{N}']+/u);
  const people = ward.people.filter((p) => { const [first] = p.name.toLowerCase().split(' '); return words.some((w) => w === first || w === `${first}'s`); });
  if (!people.length) return { requests: [], problem: 'I could not find a name from this ward. Start with their first name.' };
  if (people.length > 1) {
    const full = people.filter((p) => lower.includes(p.name.toLowerCase()));
    if (full.length !== 1) return { requests: [], problem: `That names more than one person: ${people.map((p) => p.name).join(', ')}. Please enter one at a time.` };
    people.splice(0, people.length, full[0]);
  }
  const person = people[0].id;

  // Split the reason off first, so words in it are not read as dates or shifts.
  const cut = lower.search(/,|;|\bbecause\b|\bkarena\b|\bfor (?:my|his|her|their|a|an|the)\b|\b(?:it's|its)\b| - | – /);
  const head = cut > 0 ? lower.slice(0, cut) : lower;
  const note = cut > 0 ? text.slice(cut).replace(/^(?:[,;\s–-]|because\s|karena\s|it's\s|its\s)+/i, '').trim() || undefined : undefined;

  const days = readDays(head, ward, today) ?? readDays(lower, ward, today);
  if (!days) return { requests: [], person, problem: 'I could not find a date. Try "Friday", "14 Jan" or "14-16 Jan".' };
  const inside = days.filter((d) => d >= 0 && d < ward.days);
  if (!inside.length) return { requests: [], person, problem: 'That date is outside this roster.' };

  let shift: string | null = null;
  for (const [re, band] of SHIFT_WORDS) if (re.test(head)) {
    const s = ward.shifts.find((x) => (band === 'night' ? x.night : !x.night && (band === 'morning' ? x.start < 660 : x.start >= 660)));
    if (s) { shift = s.id; break; }
  }
  const no = /\b(can't|cannot|can not|cant|not|no|off|unavailable|avoid|without|libur|cuti|jangan|nggak|gak|ga|enggak|izin)\b|\btidak\b|\btak\b|\bfree\b/.test(head);
  const yes = /\b(want|wants|like|likes|prefer|prefers|can|could|would|mau|ingin|bisa|minta)\b/.test(head);
  if (!no && !yes && shift === null) return { requests: [], person, problem: 'I could not tell whether that is a day off or a shift they want.' };
  const want = !no;
  if (want && shift === null) return { requests: [], person, problem: 'Which shift would they like: morning, afternoon or night?' };
  const firm = /\b(must|really|please|important|harus|penting|tolong)\b/.test(lower);
  return { person, requests: inside.map((day) => ({ person, day, shift, want, weight: firm ? 20 : 10, note })) };
}

function readDays(s: string, ward: Ward, today: number): number[] | null {
  const start = Date.parse(ward.startDate + 'T00:00:00Z');
  const index = (month: number, date: number): number => {
    const y = new Date(start).getUTCFullYear();
    const all = [y, y + 1].map((yy) => Math.round((Date.UTC(yy, month, date) - start) / 864e5));
    return all.find((d) => d >= 0) ?? all[0];
  };
  const span = (a: number, b: number) => (b >= a && b - a < 40 ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : null);
  const join = String.raw`\s*(?:-|–|to|until|till|sampai|s\/d)\s*`;
  let m: RegExpMatchArray | null;

  if ((m = s.match(new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?(?:\s+(\p{L}+))?${join}(\d{1,2})(?:st|nd|rd|th)?\s+(\p{L}+)`, 'u')))) {
    const m2 = monthOf(m[4]), m1 = m[2] ? monthOf(m[2]) : m2;
    if (m1 !== null && m2 !== null) return span(index(m1, +m[1]), index(m2, +m[3]));
  }
  if ((m = s.match(new RegExp(String.raw`\b(\p{L}+)\s+(\d{1,2})(?:st|nd|rd|th)?${join}(\d{1,2})\b`, 'u'))) && monthOf(m[1]) !== null) return span(index(monthOf(m[1])!, +m[2]), index(monthOf(m[1])!, +m[3]));
  const out: number[] = [];
  for (const x of s.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?(?:\s*(?:,|and|dan|&)\s*(\d{1,2})(?:st|nd|rd|th)?)?\s+(\p{L}+)/gu)) {
    const mo = monthOf(x[3]);
    if (mo !== null) { out.push(index(mo, +x[1])); if (x[2]) out.push(index(mo, +x[2])); }
  }
  if (!out.length) for (const x of s.matchAll(/\b(\p{L}+)\s+(\d{1,2})(?:st|nd|rd|th)?\b/gu)) { const mo = monthOf(x[1]); if (mo !== null) out.push(index(mo, +x[2])); }
  if (!out.length) for (const x of s.matchAll(/\b(\d{1,2})\/(\d{1,2})\b/g)) if (+x[2] >= 1 && +x[2] <= 12) out.push(index(+x[2] - 1, +x[1]));
  if (out.length) return [...new Set(out)].sort((a, b) => a - b);

  if (/\b(tomorrow|besok)\b/.test(s)) return [today + 1];
  if (/\b(today|hari ini)\b/.test(s)) return [today];
  const later = /\bnext\b|\bdepan\b/.test(s) ? 7 : 0;
  const every = /\b(every|each|all|setiap|tiap)\b/.test(s);
  const monday = today - (today % 7);
  const upcoming = (dow: number) => { const d = monday + dow; return later ? d + 7 : d < today ? d + 7 : d; };
  if (/\bweekend|akhir pekan/.test(s)) return every ? Array.from({ length: Math.ceil(ward.days / 7) }, (_, w) => [w * 7 + 5, w * 7 + 6]).flat() : [upcoming(5), upcoming(6)];
  const hit = new Set<number>();
  for (const w of s.split(/[^\p{L}]+/u)) {
    const en = w.length >= 3 && /^(mon|tue|wed|thu|fri|sat|sun)(s|nes|rs|ur|urs)?(day)?s?$/.test(w) ? DAYS.indexOf(w.slice(0, 3)) : -1;
    const id = DAYS_ID.indexOf(w === "jum'at" ? 'jumat' : w);
    const dow = en >= 0 ? en : id;
    // "minggu depan" is "next week", not "next Sunday".
    if (dow < 0 || (w === 'minggu' && [...s.matchAll(/senin|selasa|rabu|kamis|jumat|sabtu/g)].length)) continue;
    if (every) for (let d = dow; d < ward.days; d += 7) hit.add(d);
    else hit.add(upcoming(dow));
  }
  return hit.size ? [...hit].sort((a, b) => a - b) : null;
}
