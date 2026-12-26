/**
 * The vocabulary of a roster, in the terms a ward sister or shift supervisor uses.
 * Everything here is plain JSON: it can be saved, diffed and mailed.
 */

export interface Shift {
  id: string;
  name: string;
  /** Minutes after midnight. */
  start: number;
  /** Paid length in minutes. */
  minutes: number;
  night?: boolean;
  /** Shift ids that may not be worked on the following day. */
  notBefore: string[];
}

export interface Person {
  id: string;
  name: string;
  skills: string[];
  /** Highest number of each shift type in the period. A missing entry means no limit, 0 means never. */
  maxOf: Record<string, number>;
  minMinutes: number;
  maxMinutes: number;
  /** Longest and shortest run of working days. */
  maxRun: number;
  minRun: number;
  /** Shortest run of days off. */
  minOff: number;
  maxWeekends: number;
  /** What they worked in the days just before this roster starts, oldest first. null is a day off. */
  before?: (string | null)[];
  /** Nights and weekends worked in earlier rosters, above (+) or below (-) their fair share. */
  carried?: { nights: number; weekends: number };
}

export interface Cover {
  day: number;
  shift: string;
  /** Only people with this skill count towards this line. */
  skill?: string;
  need: number;
  /** Penalty for each person missing. */
  under: number;
  /** Penalty for each person too many. */
  over: number;
}

export interface Request {
  person: string;
  day: number;
  /** null means the whole day. */
  shift: string | null;
  /** true: wants to work it. false: wants not to. */
  want: boolean;
  weight: number;
  note?: string;
}

export interface Leave {
  person: string;
  day: number;
  /**
   * 'off'    a plain guaranteed day off: the usual run-length rules still apply around it.
   * 'leave'  annual leave: hours are credited and run-length rules restart afterwards.
   * 'sick'   as leave, but unplanned.
   */
  kind: 'off' | 'leave' | 'sick';
  /** Minutes that count as worked. By default, one day's share of the contracted minimum. */
  credit?: number;
}

export interface Policy {
  /** Longest run of nights. */
  maxNightRun: number;
  /** Days off needed after a run of nights. */
  offAfterNights: number;
  /** How strongly to share nights and weekends evenly. 0 turns it off. */
  fairness: number;
  /** How strongly to avoid patterns with a raised accident risk. 0 turns it off. */
  fatigue: number;
}

export interface Ward {
  name: string;
  /** ISO date of day 0. Must be a Monday. */
  startDate: string;
  days: number;
  shifts: Shift[];
  people: Person[];
  cover: Cover[];
  requests: Request[];
  leave: Leave[];
  policy: Policy;
}

/** roster[person][day] is a shift index, or OFF. Same order as ward.people and ward.shifts. */
export type Roster = number[][];
export const OFF = -1;

export const NO_POLICY: Policy = { maxNightRun: 99, offAfterNights: 0, fairness: 0, fatigue: 0 };

export const isSaturday = (day: number) => day % 7 === 5;
export const isSunday = (day: number) => day % 7 === 6;
export const isWeekend = (day: number) => day % 7 >= 5;
