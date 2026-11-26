import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "bun:test";

// The nightly collation time shown to the user. The job that collates runs in
// an external Apps Script, not in this repo, so there is no schedule or
// constant here to keep in step: these are only the user facing sentences that
// name the time. When the nightly time changed from 7:30 pm to 11:30 pm, every
// one of those sentences had to move with it.

const COMPONENTS = new URL("../components/", import.meta.url);

function componentSource(file: string): string {
  return readFileSync(new URL(file, COMPONENTS), "utf8");
}

function allComponentSources(): string[] {
  return readdirSync(COMPONENTS)
    .filter((name) => name.endsWith(".tsx"))
    .map((name) => componentSource(name));
}

describe("the nightly collation time", () => {
  it("The collation notice reads 11:30 pm tonight", () => {
    expect(componentSource("TodayScreen.tsx")).toContain("11:30 pm tonight:");
  });

  it("No user facing text in src still says the notes collate at 7:30 pm", () => {
    for (const source of allComponentSources()) {
      expect(source).not.toContain("7:30 pm");
    }
  });
});
