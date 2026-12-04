import type { DrillConversion, LeakRate } from "@/lib/progress";
import { createGoalFromInsight } from "./goal-actions";

const per10 = (rate: number | null) => (rate == null ? "—" : (rate * 10).toFixed(1).replace(/\.0$/, ""));

// Leaks shown as a rate (catches per 10 sessions, last 4 weeks against the
// 4 before) so movement is visible where a lifetime total hides it.
export function LeakRates({
  leaks,
  offerGoals,
  activeGoalKeys,
}: {
  leaks: LeakRate[];
  offerGoals: boolean;
  activeGoalKeys: string[];
}) {
  if (!leaks.length) {
    return <p className="mt-4 text-sm italic text-ink-mute">Nothing has caught you in the last 8 weeks.</p>;
  }
  const mark = { better: "▼", worse: "▲", flat: "—", new: "●" } as const;
  const word = { better: "less often", worse: "more often", flat: "holding", new: "new" } as const;
  const thin = leaks.some((l) => l.rateNow == null || l.ratePrev == null);
  return (
    <ul className="mt-4">
      {thin && (
        <li className="pb-2 text-[12px] italic text-ink-mute">
          Fewer than three sessions in one of the windows, so these are counts. Rates appear with more training.
        </li>
      )}
      {leaks.map((l) => (
        <li key={l.name} className="border-t border-paper-line py-2.5 flex items-baseline justify-between gap-3">
          <span className="min-w-0">
            <span className="text-sm text-ink">{l.name}</span>
            {offerGoals && !activeGoalKeys.includes(`leak:${l.name}`) && (
              <form action={createGoalFromInsight} className="inline">
                <input type="hidden" name="kind" value="leak" />
                <input type="hidden" name="submission" value={l.name} />
                <button type="submit" className="ml-2 text-[11px] text-ink-mute hover:text-accent transition-colors">
                  make this a goal →
                </button>
              </form>
            )}
          </span>
          {l.rateNow == null || l.ratePrev == null ? (
            <span className="text-[13px] num text-ink-dim whitespace-nowrap">
              {l.caughtNow} in {l.sessionsNow} {l.sessionsNow === 1 ? "session" : "sessions"}{" "}
              <span className="text-ink-mute">
                · {l.caughtPrev} in {l.sessionsPrev} before
              </span>
            </span>
          ) : (
            <span className="text-[13px] num text-ink-dim whitespace-nowrap">
              {per10(l.rateNow)} <span className="text-ink-mute">per 10 · was {per10(l.ratePrev)}</span>{" "}
              <span className={l.direction === "better" ? "text-accent" : "text-ink-mute"}>
                {mark[l.direction]} {word[l.direction]}
              </span>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

// What you drilled, and whether it showed up in live rolling.
export function DrillToLive({ items }: { items: DrillConversion[] }) {
  if (!items.length) {
    return (
      <p className="mt-4 text-sm italic text-ink-mute">
        Drill a submission (or its defense) twice in 8 weeks and it shows up here, next to what happened live.
      </p>
    );
  }
  return (
    <ul className="mt-4">
      {items.map((d) => {
        const what = d.mode === "attack" ? (d.now === 1 ? "finish" : "finishes") : d.now === 1 ? "catch" : "catches";
        return (
          <li key={`${d.mode}-${d.name}`} className="border-t border-paper-line py-2.5">
            <p className="text-sm text-ink">
              {d.name}
              {d.mode === "defense" ? " defense" : ""}{" "}
              <span className="text-ink-mute">· drilled in {d.drilled} sessions</span>
            </p>
            <p className="mt-0.5 text-[13px] num text-ink-dim">
              {d.now} {what} live in 8 weeks
              <span className="text-ink-mute"> · {d.prev} in the 8 before</span>{" "}
              {d.direction !== "flat" && (
                <span className={d.direction === "better" ? "text-accent" : "text-ink-mute"}>
                  {d.direction === "better" ? "▲ it's showing up" : "▼ not yet"}
                </span>
              )}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
