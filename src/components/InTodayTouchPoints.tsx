import { useState } from "react";
import type { InTodayChip, InTodaySections } from "../lib/inToday";

// The box under the tally strip on Today. It splits the students who come in
// today into two panels: those with no touch point this term at all, and those
// whose last touch point is stale. Tapping a chip fills the Student Name field
// and moves to the note, so a tutor can write about the child in front of them
// without retyping the name. Each panel shows its first ten chips with its own
// Show all toggle, so a busy day does not bury the form.

const INITIAL_SHOWN = 10;

// A small triangle alert, for the "none at all" panel. Inline stroke SVG so it
// takes its colour from the panel; hidden from assistive tech, the heading says
// the same thing.
function AlertIcon() {
  return (
    <svg
      className="in-today-section-icon"
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

// A small clock, for the "for a while" panel.
function ClockIcon() {
  return (
    <svg
      className="in-today-section-icon"
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <polyline points="12 7 12 12 15 14" />
    </svg>
  );
}

type SectionProps = {
  variant: "warning" | "accent";
  heading: string;
  subline: string;
  chips: InTodayChip[];
  // Whether to show the "last 14 Oct" pill, true for the stale section only.
  showLast: boolean;
  onPick: (fullName: string) => void;
};

function Section({ variant, heading, subline, chips, showLast, onPick }: SectionProps) {
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? chips : chips.slice(0, INITIAL_SHOWN);

  return (
    <div className={`in-today-section in-today-section-${variant}`}>
      <div className="in-today-section-head">
        {variant === "warning" ? <AlertIcon /> : <ClockIcon />}
        <h3 className="in-today-section-title">{heading}</h3>
        <span className="in-today-section-count">{chips.length}</span>
      </div>
      <p className="in-today-section-sub">{subline}</p>
      <div className="in-today-chips">
        {shown.map((chip) => (
          <button
            key={chip.id}
            type="button"
            className="in-today-chip"
            onClick={() => onPick(chip.studentName)}
          >
            <span className="in-today-chip-name">{chip.label}</span>
            {chip.time ? <span className="in-today-chip-time">{chip.time}</span> : null}
            {showLast && chip.lastLabel ? (
              <span className="in-today-chip-last">last {chip.lastLabel}</span>
            ) : null}
          </button>
        ))}
      </div>
      {chips.length > INITIAL_SHOWN ? (
        <button
          type="button"
          className="in-today-more"
          aria-expanded={showAll}
          onClick={() => setShowAll((open) => !open)}
        >
          {showAll ? "Show fewer" : `Show all ${chips.length}`}
        </button>
      ) : null}
    </div>
  );
}

type InTodayTouchPointsProps = {
  // The two sections, or null while the touch point data is still loading.
  sections: InTodaySections | null;
  // Today's weekday long name, for the muted summary line.
  weekday: string;
  // Every active student in today, needing a touch point or not, for the count.
  inTodayCount: number;
  onPick: (fullName: string) => void;
};

export function InTodayTouchPoints({
  sections,
  weekday,
  inTodayCount,
  onPick,
}: InTodayTouchPointsProps) {
  if (sections === null) {
    // Still loading: a neutral line rather than "0 of N in" or an all caught up
    // message that the data has not actually confirmed yet.
    return (
      <section
        className="in-today"
        aria-label="Students who are in today and still need a touch point"
      >
        <div className="in-today-head">
          <p className="in-today-title">In today, needs a touch point</p>
        </div>
        <p className="in-today-loading">Checking who is in today...</p>
      </section>
    );
  }

  const { never, stale } = sections;
  const needsCount = never.length + stale.length;
  const counts = `${needsCount} of ${inTodayCount} in`;
  const summary = weekday ? `${weekday} · ${counts}` : counts;

  return (
    <section
      className="in-today"
      aria-label="Students who are in today and still need a touch point"
    >
      <div className="in-today-head">
        <p className="in-today-title">In today, needs a touch point</p>
        <p className="in-today-summary">{summary}</p>
      </div>
      {needsCount === 0 ? (
        <p className="in-today-clear">All caught up for today.</p>
      ) : (
        <div className="in-today-sections">
          {never.length > 0 ? (
            <Section
              variant="warning"
              heading="Haven't had a touch point at all"
              subline="No touch point email this term. A to Z."
              chips={never}
              showLast={false}
              onPick={onPick}
            />
          ) : null}
          {stale.length > 0 ? (
            <Section
              variant="accent"
              heading="Haven't had a touch point for a while"
              subline="Last one more than 20 days ago. Oldest first."
              chips={stale}
              showLast
              onPick={onPick}
            />
          ) : null}
        </div>
      )}
    </section>
  );
}
