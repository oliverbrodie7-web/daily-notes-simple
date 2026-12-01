import { describe, expect, it } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { InTodayTouchPoints } from "./InTodayTouchPoints";
import type { InTodayChip, InTodaySections } from "../lib/inToday";

function chip(id: string, over: Partial<InTodayChip> = {}): InTodayChip {
  return {
    id,
    studentName: `Student ${id}`,
    label: `S ${id}`,
    time: "4:30 pm",
    lastTouchDate: null,
    lastLabel: null,
    ...over,
  };
}

function html(sections: InTodaySections | null, inTodayCount = 12) {
  return renderToStaticMarkup(
    createElement(InTodayTouchPoints, {
      sections,
      weekday: "Monday",
      inTodayCount,
      onPick: () => {},
    }),
  );
}

function chipCount(markup: string): number {
  return markup.split('class="in-today-chip"').length - 1;
}

describe("the In today box", () => {
  it("Each section shows ten chips and a Show all toggle only when it has more than ten", () => {
    const eleven = Array.from({ length: 11 }, (_, i) => chip(String(i)));
    const over = html({ never: eleven, stale: [] });
    expect(chipCount(over)).toBe(10);
    expect(over).toContain("Show all 11");

    const ten = Array.from({ length: 10 }, (_, i) => chip(String(i)));
    const exactly = html({ never: ten, stale: [] });
    expect(chipCount(exactly)).toBe(10);
    expect(exactly).not.toContain("Show all");
  });

  it("An empty section is not shown, and both empty shows All caught up for today", () => {
    const oneStale = html({
      never: [],
      stale: [chip("a", { lastTouchDate: "2026-10-14", lastLabel: "14 Oct" })],
    });
    // The never panel is not rendered, the stale one is.
    expect(oneStale).not.toContain("had a touch point at all");
    expect(oneStale).toContain("had a touch point for a while");

    const bothEmpty = html({ never: [], stale: [] });
    expect(bothEmpty).toContain("All caught up for today.");
  });

  it("While loading, the box shows a loading line, not 0 of N in", () => {
    const loading = html(null);
    expect(loading).toContain("Checking who is in today");
    expect(loading).not.toContain("0 of");
    expect(loading).not.toContain(" in</p>");
  });

  it("a stale chip shows its last pill, a never chip does not", () => {
    const markup = html({
      never: [chip("n")],
      stale: [chip("s", { lastTouchDate: "2026-10-14", lastLabel: "14 Oct" })],
    });
    expect(markup).toContain("last 14 Oct");
    // Only the stale chip carries a last pill.
    expect(markup.split("in-today-chip-last").length - 1).toBe(1);
  });

  it("the header count is the two sections added together, over everyone in today", () => {
    const markup = html({ never: [chip("a"), chip("b")], stale: [chip("c")] }, 52);
    expect(markup).toContain("3 of 52 in");
  });
});
