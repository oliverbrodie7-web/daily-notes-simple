// The "In today, needs a touch point" box on the Today screen.
//
// Nothing here reads the network. It takes the active roster, the weekday it is
// in Sydney, and the term's touch point tracks already loaded, and splits the
// students who come in today into two groups: those with no touch point this
// term at all, and those whose last touch point is older than the stale window.
// Students reached inside the window are in neither.
//
// A touch point counts from four sources (see noteTouchByStudent,
// quickTouchByStudent and contactTouchByStudent): a drafted, matched daily
// note; a quick email; a contact_log row with method exactly
// "Touch Point Email"; and a matched note saved today that is not yet drafted.
// matchTouchPoints itself is left untouched so the Dashboard is unaffected.

import { sydneyDateIso, formatSydneyShortDate } from "./dates";
import { shortStudentName } from "./focus";
import { matchNote, type MatchableStudent } from "./touchPoints";

// How many days without a touch point before a student who is in today is
// nudged again. A contact inside this window counts as covered.
export const TOUCH_POINT_STALE_DAYS = 20;

// The one contact_log method that counts as a touch point here. Every other
// method (FULL P2, SMS only, Low Risk Parent, and the rest) does not.
export const TOUCH_POINT_EMAIL_METHOD = "Touch Point Email";

export type InTodayRoster = {
  id: number | string;
  student_name: string;
  // The day names the student comes in, like ["Monday", "Thursday"]. Missing
  // or empty means the roster does not say, which reads as not in today rather
  // than in every day.
  attendance_days?: string[] | null;
  // A free text schedule like "Monday 16:30, Thursday 17:30", used only to show
  // today's time on the chip.
  attendance_schedule?: string | null;
};

// One chip: a student who is in today and still needs a touch point.
export type InTodayChip = {
  id: string;
  // The full name, for filling the Student Name field when the chip is tapped.
  studentName: string;
  // The short "James S" form shown on the chip face.
  label: string;
  // Today's lesson time like "4:30 pm", or null when none can be read.
  time: string | null;
  // The last touch point date (YYYY-MM-DD), or null when never or unknown.
  lastTouchDate: string | null;
  // The "last" pill text like "14 Oct" for the stale section, or null.
  lastLabel: string | null;
};

// The two sections the box renders. "never" is sorted A to Z; "stale" is oldest
// first, ties A to Z, with unknown-date touches placed last.
export type InTodaySections = {
  never: InTodayChip[];
  stale: InTodayChip[];
};

// A daily note row as the touch point tracks read it. A structural subset of
// the term notes the screen already loads.
export type NoteTouchRow = {
  student_id?: string | null;
  student_name: string | null;
  note_date: string | null;
  draft_created: boolean | null;
  created_at?: string | null;
};

// Trim and lowercase, so case and spacing can never decide a day comparison.
function tidyDay(day: string | null | undefined): string {
  return (day ?? "").trim().toLowerCase();
}

// Whether the student's attendance days include the given weekday, compared
// case-insensitively. No days recorded reads as not in today.
export function attendsOn(days: string[] | null | undefined, weekday: string): boolean {
  const wanted = tidyDay(weekday);
  if (!wanted || !Array.isArray(days)) return false;
  return days.some((day) => tidyDay(day) === wanted);
}

// How many active students come in on the given weekday, for the header count.
export function countInToday(students: InTodayRoster[], weekday: string): number {
  return students.filter((student) => attendsOn(student.attendance_days, weekday)).length;
}

// A 24 hour "16:30" as a 12 hour "4:30 pm", the way the rest of the app shows a
// time. Null for anything that is not a plain hour and minute.
function to12Hour(hhmm: string): string | null {
  const found = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!found) return null;
  const hour = Number(found[1]);
  const minute = found[2]!;
  if (hour > 23 || Number(minute) > 59) return null;
  const marker = hour < 12 ? "am" : "pm";
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:${minute} ${marker}`;
}

// The earliest lesson time recorded for the given weekday in a schedule like
// "Monday 16:30, Thursday 17:30". Null when the day is absent or no time on it
// can be read, so the chip shows no time rather than a wrong one. When the day
// appears more than once the earliest is taken.
export function scheduleTimeForDay(
  schedule: string | null | undefined,
  weekday: string,
): string | null {
  const wanted = tidyDay(weekday);
  if (!wanted || !schedule) return null;
  let best: { minutes: number; label: string } | null = null;
  for (const partRaw of schedule.split(",")) {
    const part = partRaw.trim();
    if (!part) continue;
    // "Monday 16:30": the first token is the day, the last the time.
    const tokens = part.split(/\s+/);
    if (tokens.length < 2) continue;
    if (tidyDay(tokens[0]) !== wanted) continue;
    const raw = tokens[tokens.length - 1] ?? "";
    const found = /^(\d{1,2}):(\d{2})$/.exec(raw);
    if (!found) continue;
    const minutes = Number(found[1]) * 60 + Number(found[2]);
    const label = to12Hour(raw);
    if (!label) continue;
    if (!best || minutes < best.minutes) best = { minutes, label };
  }
  return best?.label ?? null;
}

// A timestamp as its Sydney calendar day (YYYY-MM-DD), or null when it cannot be
// read. Used so a quick email, or a note's created_at, lands on the day it was
// in Sydney rather than the UTC day a raw slice would give.
export function sydneyDateOf(timestamp: string | null | undefined): string | null {
  if (!timestamp) return null;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : sydneyDateIso(date);
}

// The date `days` days before an ISO date, stepped in whole UTC days so no
// timezone can drift the answer, the same way the week helper does it.
function isoMinusDays(iso: string, days: number): string {
  const time = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(time)) return iso;
  return new Date(time - days * 86_400_000).toISOString().slice(0, 10);
}

// Keep the latest known date per id. A null date still records the student (the
// key is present) but never overrides a known date.
function record(map: Map<string, string | null>, id: string, date: string | null): void {
  if (!map.has(id)) {
    map.set(id, date);
    return;
  }
  if (date === null) return;
  const existing = map.get(id) ?? null;
  if (existing === null || date > existing) map.set(id, date);
}

// The daily note touch track, matching the way matchTouchPoints resolves a note
// to a student (by student_id if present, else by name) but WITHOUT changing
// matchTouchPoints. A note counts when it is drafted and matched; its date is
// note_date, or the Sydney date of created_at when note_date is missing, or
// unknown (null value, key present) when neither can be read. A matched note
// saved today (note_date equals today's Sydney date) that is not yet drafted
// also counts, dated today.
export function noteTouchByStudent(
  notes: NoteTouchRow[],
  students: MatchableStudent[],
  todayIso: string,
): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const note of notes) {
    const match = matchNote(note, students);
    if (match.kind !== "matched") continue;
    const id = String(match.student.id);
    if (note.draft_created === true) {
      const date = note.note_date ? note.note_date : sydneyDateOf(note.created_at);
      record(out, id, date);
    } else if (note.note_date === todayIso) {
      record(out, id, todayIso);
    }
  }
  return out;
}

// The quick email touch track: the latest Sydney date per student. A key being
// present means the student has a quick email this term.
export function quickTouchByStudent(
  rows: { student_id?: string | number | null; created_at: string | null }[],
): Map<string, string> {
  const out = new Map<string, string>();
  for (const row of rows) {
    if (row.student_id === null || row.student_id === undefined) continue;
    const date = sydneyDateOf(row.created_at);
    if (!date) continue;
    const id = String(row.student_id);
    const existing = out.get(id);
    if (!existing || date > existing) out.set(id, date);
  }
  return out;
}

// The contact_log touch track: the latest date_contacted per student, counting
// ONLY rows whose method is exactly "Touch Point Email" and whose date is on or
// after the term start. Every other method does not count.
export function contactTouchByStudent(
  rows: {
    student_id?: string | number | null;
    date_contacted: string | null;
    method: string | null;
  }[],
  windowStart: string,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const row of rows) {
    if (row.method !== TOUCH_POINT_EMAIL_METHOD) continue;
    if (row.student_id === null || row.student_id === undefined) continue;
    const date = row.date_contacted;
    if (!date || date < windowStart) continue;
    const id = String(row.student_id);
    const existing = out.get(id);
    if (!existing || date > existing) out.set(id, date);
  }
  return out;
}

export type BuildInTodayParams = {
  students: InTodayRoster[];
  // Today's Sydney weekday long name, like "Monday".
  weekday: string;
  // Today's Sydney date, YYYY-MM-DD, the anchor for the stale window.
  todayIso: string;
  // The three touch tracks, keyed by student id. A key being present means the
  // student has that kind of touch point; the value is its latest date, or null
  // when the touch point's date is unknown.
  noteById: ReadonlyMap<string, string | null>;
  quickById: ReadonlyMap<string, string | null>;
  contactById: ReadonlyMap<string, string | null>;
  staleDays?: number;
};

// A to Z by name.
function compareByName(a: InTodayChip, b: InTodayChip): number {
  return a.studentName.localeCompare(b.studentName);
}

// Oldest first; an unknown date (null) sorts last; ties broken A to Z.
function compareStale(a: InTodayChip, b: InTodayChip): number {
  if (a.lastTouchDate === null && b.lastTouchDate === null) return compareByName(a, b);
  if (a.lastTouchDate === null) return 1;
  if (b.lastTouchDate === null) return -1;
  if (a.lastTouchDate !== b.lastTouchDate) return a.lastTouchDate < b.lastTouchDate ? -1 : 1;
  return compareByName(a, b);
}

export function buildInTodayChips(params: BuildInTodayParams): InTodaySections {
  const { students, weekday, todayIso, noteById, quickById, contactById } = params;
  const staleDays = params.staleDays ?? TOUCH_POINT_STALE_DAYS;
  const cutoff = isoMinusDays(todayIso, staleDays);
  const tracks = [noteById, quickById, contactById];

  const never: InTodayChip[] = [];
  const stale: InTodayChip[] = [];

  for (const student of students) {
    if (!attendsOn(student.attendance_days, weekday)) continue;
    const id = String(student.id);

    let hasTouch = false;
    const dates: string[] = [];
    for (const track of tracks) {
      if (!track.has(id)) continue;
      hasTouch = true;
      const date = track.get(id) ?? null;
      if (date) dates.push(date);
    }

    const base = {
      id,
      studentName: student.student_name,
      label: shortStudentName(student.student_name),
      time: scheduleTimeForDay(student.attendance_schedule, weekday),
    };

    if (!hasTouch) {
      never.push({ ...base, lastTouchDate: null, lastLabel: null });
      continue;
    }

    const lastTouchDate = dates.length ? dates.reduce((a, b) => (a > b ? a : b)) : null;
    if (lastTouchDate === null) {
      // Has a touch point but no readable date: show it in the stale section
      // with no "last" label rather than claim it was never contacted.
      stale.push({ ...base, lastTouchDate: null, lastLabel: null });
    } else if (lastTouchDate < cutoff) {
      stale.push({ ...base, lastTouchDate, lastLabel: formatSydneyShortDate(lastTouchDate) });
    }
    // Otherwise the last touch is inside the window: in neither section.
  }

  never.sort(compareByName);
  stale.sort(compareStale);
  return { never, stale };
}
