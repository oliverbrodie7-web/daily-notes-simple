import { describe, expect, it } from "bun:test";
import {
  attendsOn,
  buildInTodayChips,
  contactTouchByStudent,
  countInToday,
  noteTouchByStudent,
  quickTouchByStudent,
  scheduleTimeForDay,
  TOUCH_POINT_STALE_DAYS,
  type BuildInTodayParams,
  type InTodayRoster,
  type NoteTouchRow,
} from "./inToday";
import { matchTouchPoints, type MatchableStudent, type TouchPointNote } from "./touchPoints";
import { formatSydneyShortDate } from "./dates";

// Today is Friday 21 August 2026. The 20 day window reaches back to 1 August,
// so a touch on or after the 1st is covered and anything before it is stale.
const TODAY = "2026-08-21";

describe("who is in today", () => {
  it("matches a weekday case-insensitively", () => {
    expect(attendsOn(["Monday", "Friday"], "Friday")).toBe(true);
    expect(attendsOn(["friday"], "Friday")).toBe(true);
    expect(attendsOn(["Monday", "Thursday"], "Friday")).toBe(false);
  });

  it("reads no days as not in, rather than in every day", () => {
    expect(attendsOn(null, "Friday")).toBe(false);
    expect(attendsOn([], "Friday")).toBe(false);
    expect(attendsOn(undefined, "Friday")).toBe(false);
    expect(attendsOn(["Friday"], "")).toBe(false);
  });

  it("counts the active students in today", () => {
    const roster: InTodayRoster[] = [
      { id: 1, student_name: "A", attendance_days: ["Friday"] },
      { id: 2, student_name: "B", attendance_days: ["Monday"] },
      { id: 3, student_name: "C", attendance_days: ["Thursday", "Friday"] },
    ];
    expect(countInToday(roster, "Friday")).toBe(2);
  });
});

describe("today's time from the schedule", () => {
  it("reads the time for today's day", () => {
    expect(scheduleTimeForDay("Monday 16:30, Friday 17:30", "Friday")).toBe("5:30 pm");
    expect(scheduleTimeForDay("Monday 16:30, Friday 17:30", "Monday")).toBe("4:30 pm");
  });

  it("takes the earliest when the day appears more than once", () => {
    expect(scheduleTimeForDay("Friday 17:30, Friday 16:00", "Friday")).toBe("4:00 pm");
  });

  it("formats morning, noon and midnight sensibly", () => {
    expect(scheduleTimeForDay("Friday 9:30", "Friday")).toBe("9:30 am");
    expect(scheduleTimeForDay("Friday 12:00", "Friday")).toBe("12:00 pm");
    expect(scheduleTimeForDay("Friday 00:15", "Friday")).toBe("12:15 am");
  });

  it("gives null when the day is absent or nothing parses", () => {
    expect(scheduleTimeForDay("Monday 16:30", "Friday")).toBeNull();
    expect(scheduleTimeForDay("Friday evening", "Friday")).toBeNull();
    expect(scheduleTimeForDay("", "Friday")).toBeNull();
    expect(scheduleTimeForDay(null, "Friday")).toBeNull();
    expect(scheduleTimeForDay("Friday 25:00", "Friday")).toBeNull();
  });
});

const STUDENTS: MatchableStudent[] = [{ id: "max", student_name: "Max Hill" }];

function note(over: Partial<NoteTouchRow>): NoteTouchRow {
  return {
    student_id: "max",
    student_name: "Max Hill",
    note_date: null,
    draft_created: true,
    created_at: null,
    ...over,
  };
}

describe("the daily note touch track", () => {
  it("A matched note saved today but not yet drafted counts as a touch point today", () => {
    const map = noteTouchByStudent(
      [note({ student_id: "max", draft_created: false, note_date: TODAY })],
      STUDENTS,
      TODAY,
    );
    expect(map.get("max")).toBe(TODAY);
  });

  it("An unmatched note saved today does not count", () => {
    const map = noteTouchByStudent(
      [
        note({
          student_id: null,
          student_name: "Nobody Here",
          draft_created: false,
          note_date: TODAY,
        }),
      ],
      STUDENTS,
      TODAY,
    );
    expect(map.has("max")).toBe(false);
    expect(map.size).toBe(0);
  });

  it("an undrafted note from an earlier day does not count", () => {
    const map = noteTouchByStudent(
      [note({ draft_created: false, note_date: "2026-08-10" })],
      STUDENTS,
      TODAY,
    );
    expect(map.has("max")).toBe(false);
  });

  it("a drafted matched note counts, dated by its note_date", () => {
    const map = noteTouchByStudent(
      [note({ draft_created: true, note_date: "2026-07-05" })],
      STUDENTS,
      TODAY,
    );
    expect(map.get("max")).toBe("2026-07-05");
  });

  it("A counted note with no note_date falls back to its created_at Sydney date", () => {
    // 11:00 pm UTC on 10 Aug is 9:00 am Sydney on 11 Aug (AEST, UTC+10).
    const map = noteTouchByStudent(
      [note({ draft_created: true, note_date: null, created_at: "2026-08-10T23:00:00Z" })],
      STUDENTS,
      TODAY,
    );
    expect(map.get("max")).toBe("2026-08-11");
  });
});

describe("the quick email touch track", () => {
  it("A quick email created at 11:30 pm Sydney time counts on that Sydney date", () => {
    // 11:30 pm Sydney on 20 Aug (AEST, UTC+10) is 1:30 pm UTC on 20 Aug.
    const map = quickTouchByStudent([{ student_id: "max", created_at: "2026-08-20T13:30:00Z" }]);
    expect(map.get("max")).toBe("2026-08-20");
  });

  it("uses the Sydney day, not the UTC day, across midnight", () => {
    // 9:00 am Sydney on 21 Aug is 11:00 pm UTC on 20 Aug; a raw slice would read 20 Aug.
    const map = quickTouchByStudent([{ student_id: "max", created_at: "2026-08-20T23:00:00Z" }]);
    expect(map.get("max")).toBe("2026-08-21");
  });
});

describe("the contact_log touch track", () => {
  const window = "2026-07-20";

  it("A contact_log Touch Point Email counts as a touch point", () => {
    const map = contactTouchByStudent(
      [{ student_id: "max", date_contacted: "2026-08-10", method: "Touch Point Email" }],
      window,
    );
    expect(map.get("max")).toBe("2026-08-10");
  });

  it("A contact_log FULL P2, SMS only or Low Risk Parent does not count as a touch point", () => {
    const map = contactTouchByStudent(
      [
        { student_id: "a", date_contacted: "2026-08-10", method: "FULL P2" },
        { student_id: "b", date_contacted: "2026-08-10", method: "SMS only" },
        { student_id: "c", date_contacted: "2026-08-10", method: "Low Risk Parent" },
      ],
      window,
    );
    expect(map.size).toBe(0);
  });

  it("ignores Touch Point Email rows from before the term start", () => {
    const map = contactTouchByStudent(
      [{ student_id: "max", date_contacted: "2026-07-01", method: "Touch Point Email" }],
      window,
    );
    expect(map.has("max")).toBe(false);
  });
});

describe("the two sections", () => {
  const roster: InTodayRoster[] = [
    { id: "ava", student_name: "Ava Donnelly", attendance_days: ["Friday"] },
    { id: "bo", student_name: "Bo Ng", attendance_days: ["Friday"] },
    { id: "cara", student_name: "Cara Lee", attendance_days: ["Friday"] },
  ];

  function sections(over: Partial<BuildInTodayParams> = {}) {
    return buildInTodayChips({
      students: roster,
      weekday: "Friday",
      todayIso: TODAY,
      noteById: new Map<string, string | null>(),
      quickById: new Map<string, string | null>(),
      contactById: new Map<string, string | null>(),
      ...over,
    });
  }

  it("A student with no touch point this term is in Haven't had a touch point at all", () => {
    const { never, stale } = sections();
    expect(never.map((c) => c.studentName)).toContain("Ava Donnelly");
    expect(stale.map((c) => c.studentName)).not.toContain("Ava Donnelly");
  });

  it("A student whose last touch point is 21 days old is in Haven't had a touch point for a while", () => {
    // 21 days before 21 Aug is 31 July, older than the 1 Aug cutoff.
    const { never, stale } = sections({ noteById: new Map([["ava", "2026-07-31"]]) });
    expect(stale.map((c) => c.studentName)).toContain("Ava Donnelly");
    expect(never.map((c) => c.studentName)).not.toContain("Ava Donnelly");
    // The pill uses the shared d MMM formatter (for example "14 Oct").
    expect(stale.find((c) => c.id === "ava")?.lastLabel).toBe(formatSydneyShortDate("2026-07-31"));
  });

  it("A student with a touch point 5 days ago is in neither section", () => {
    const { never, stale } = sections({ noteById: new Map([["ava", "2026-08-16"]]) });
    expect(never.map((c) => c.id)).not.toContain("ava");
    expect(stale.map((c) => c.id)).not.toContain("ava");
  });

  it("Section 1 is sorted A to Z", () => {
    const { never } = buildInTodayChips({
      students: [
        { id: 1, student_name: "Zoe West", attendance_days: ["Friday"] },
        { id: 2, student_name: "Amy East", attendance_days: ["Friday"] },
        { id: 3, student_name: "Mia North", attendance_days: ["Friday"] },
      ],
      weekday: "Friday",
      todayIso: TODAY,
      noteById: new Map(),
      quickById: new Map(),
      contactById: new Map(),
    });
    expect(never.map((c) => c.studentName)).toEqual(["Amy East", "Mia North", "Zoe West"]);
  });

  it("Section 2 is sorted oldest first, ties A to Z", () => {
    const { stale } = buildInTodayChips({
      students: [
        { id: "z", student_name: "Zoe West", attendance_days: ["Friday"] },
        { id: "a", student_name: "Amy East", attendance_days: ["Friday"] },
        { id: "m", student_name: "Mia North", attendance_days: ["Friday"] },
      ],
      weekday: "Friday",
      todayIso: TODAY,
      // Amy and Zoe share the oldest date, Mia is newer but still stale.
      noteById: new Map([
        ["z", "2026-07-01"],
        ["a", "2026-07-01"],
        ["m", "2026-07-15"],
      ]),
      quickById: new Map(),
      contactById: new Map(),
    });
    expect(stale.map((c) => c.studentName)).toEqual(["Amy East", "Zoe West", "Mia North"]);
  });

  it("a contact only student is placed by the contact date, and the latest date across tracks wins", () => {
    const { never, stale } = buildInTodayChips({
      students: [
        { id: "c", student_name: "Contact Only", attendance_days: ["Friday"] },
        { id: "mix", student_name: "Mixed Tracks", attendance_days: ["Friday"] },
      ],
      weekday: "Friday",
      todayIso: TODAY,
      noteById: new Map([["mix", "2026-06-01"]]),
      quickById: new Map([["mix", "2026-07-10"]]),
      contactById: new Map([
        ["c", "2026-07-05"],
        ["mix", "2026-07-20"],
      ]),
    });
    expect(never.map((c) => c.id)).toEqual([]);
    // Contact Only at 5 Jul, Mixed at the latest of its three tracks, 20 Jul.
    expect(stale.map((c) => [c.id, c.lastTouchDate])).toEqual([
      ["c", "2026-07-05"],
      ["mix", "2026-07-20"],
    ]);
  });

  it("a touch point with no readable date goes in section 2 with no last label", () => {
    const { never, stale } = buildInTodayChips({
      students: [{ id: "x", student_name: "No Date", attendance_days: ["Friday"] }],
      weekday: "Friday",
      todayIso: TODAY,
      noteById: new Map([["x", null]]), // has a note touch, unknown date
      quickById: new Map(),
      contactById: new Map(),
    });
    expect(never).toEqual([]);
    expect(stale[0]?.id).toBe("x");
    expect(stale[0]?.lastTouchDate).toBeNull();
    expect(stale[0]?.lastLabel).toBeNull();
  });

  it("carries the short label and today's time on each chip", () => {
    const { never } = buildInTodayChips({
      students: [
        {
          id: "x",
          student_name: "Ava Donnelly",
          attendance_days: ["Friday"],
          attendance_schedule: "Monday 16:30, Friday 17:30",
        },
      ],
      weekday: "Friday",
      todayIso: TODAY,
      noteById: new Map(),
      quickById: new Map(),
      contactById: new Map(),
    });
    expect(never[0]).toMatchObject({
      studentName: "Ava Donnelly",
      label: "Ava D",
      time: "5:30 pm",
    });
  });

  it("uses a 20 day window", () => {
    expect(TOUCH_POINT_STALE_DAYS).toBe(20);
  });
});

describe("the Dashboard touch point rule", () => {
  function tpNote(over: Partial<TouchPointNote>): TouchPointNote {
    return {
      student_id: "max",
      student_name: "Max Hill",
      note_date: "2026-08-10",
      note_text: "n",
      tidied_text: null,
      added_by: null,
      draft_created: true,
      ...over,
    };
  }

  it("matchTouchPoints gives the same results as before for the Dashboard", () => {
    // Only drafted, matched notes count; undrafted and unmatched are ignored;
    // contact_log plays no part. This is the unchanged rule the Dashboard uses.
    const summaries = matchTouchPoints(
      [
        tpNote({ note_date: "2026-08-10" }),
        tpNote({ note_date: "2026-08-12" }),
        tpNote({ draft_created: false, note_date: TODAY }), // undrafted: ignored
        tpNote({ student_id: null, student_name: "Nobody" }), // unmatched: ignored
      ],
      STUDENTS,
    );
    expect([...summaries.keys()]).toEqual(["max"]);
    const summary = summaries.get("max");
    expect(summary?.count).toBe(2);
    expect(summary?.latestDate).toBe("2026-08-12");
  });
});
