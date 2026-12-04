import { describe, expect, it } from "vitest";
import {
  buildGoalInput,
  evaluateGoal,
  goalMilestones,
  goalReceiptLines,
  goalTitle,
  leakBaseline,
  suggestGoal,
  type GoalRow,
} from "./goals";
import { drillConversion, leakRates, ordinal, sessionReceipt, weekCompare } from "./progress";
import type { SessionRow } from "./stats";

// A Thursday. The week runs Mon 2026-11-30 → Sun 2026-12-06.
const TODAY = new Date(2026, 11, 3, 12);

let seq = 0;
function session(trained_on: string, over: Partial<SessionRow> = {}): SessionRow {
  seq++;
  return {
    id: `s${seq}`,
    trained_on,
    duration_min: 60,
    rounds: 5,
    subs_hit: [],
    subs_caught_in: [],
    partners: [],
    feel: 3,
    gym: "Clockwork",
    drilled: null,
    note: null,
    created_at: `${trained_on}T20:00:${String(seq % 60).padStart(2, "0")}Z`,
    ...over,
  };
}

function goal(over: Partial<GoalRow>): GoalRow {
  return {
    id: "g1",
    kind: "consistency",
    submission: null,
    category: null,
    label: null,
    target_count: 3,
    per_sessions: null,
    baseline: null,
    starts_on: "2026-11-02",
    due_on: null,
    status: "active",
    ended_on: null,
    result: null,
    created_at: "2026-11-02T10:00:00Z",
    ...over,
  };
}

describe("consistency goals", () => {
  const g = goal({ kind: "consistency", target_count: 3 });

  it("counts this week and says what's left by Sunday", () => {
    const p = evaluateGoal(g, [session("2026-11-30"), session("2026-12-02")], TODAY);
    expect(p.headline).toBe("2 of 3 this week");
    expect(p.state).toBe("on_track");
    expect(p.pace).toMatch(/^1 more by Sunday\./);
    expect(p.resolved).toBeNull();
  });

  it("is behind when the week can no longer be hit", () => {
    const sunday = new Date(2026, 11, 6, 12);
    const p = evaluateGoal(g, [session("2026-11-30")], sunday);
    expect(p.state).toBe("behind");
    expect(p.pace).toMatch(/2 to go with 1 day left/);
  });

  it("reports the streak and recent weeks hit", () => {
    const log = [
      ...["2026-11-02", "2026-11-04", "2026-11-06"].map((d) => session(d)), // hit
      session("2026-11-10"), // missed (1)
      ...["2026-11-16", "2026-11-18", "2026-11-20"].map((d) => session(d)), // hit
      ...["2026-11-23", "2026-11-25", "2026-11-27"].map((d) => session(d)), // hit
      ...["2026-11-30", "2026-12-01", "2026-12-03"].map((d) => session(d)), // this week, hit
    ];
    const p = evaluateGoal(g, log, TODAY);
    expect(p.fraction).toBe(1);
    expect(p.pace).toMatch(/Done for this week, 3 weeks running\. Hit in 3 of the last 4 weeks\./);
  });

  it("reads naturally past the target", () => {
    const log = ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03"].map((d) => session(d));
    const p = evaluateGoal(g, log, TODAY);
    expect(p.headline).toBe("4 this week, past your 3");
    expect(goalReceiptLines([g], log, log[3], TODAY)).toEqual(["Weekly goal met: 4 this week, past your 3."]);
  });

  it("counts sessions from earlier in the week the goal was set", () => {
    const setThursday = goal({ starts_on: "2026-12-03" });
    const p = evaluateGoal(setThursday, [session("2026-11-30"), session("2026-12-01"), session("2026-11-27")], TODAY);
    expect(p.headline).toBe("2 of 3 this week");
  });

  it("does not hold a partial starting week against the athlete", () => {
    const midweek = goal({ starts_on: "2026-11-26" }); // a Thursday
    const p = evaluateGoal(midweek, [session("2026-11-27")], TODAY);
    expect(p.pace).not.toMatch(/of the last/);
  });
});

describe("count goals (weapon, focus)", () => {
  const g = goal({ kind: "weapon", submission: "triangle", target_count: 10, starts_on: "2026-11-05", due_on: "2026-12-31" });

  it("counts finishes only inside the goal's window", () => {
    const log = [
      session("2026-11-01", { subs_hit: ["triangle"] }), // before the goal
      session("2026-11-10", { subs_hit: ["Triangle", "triangle", "armbar"] }),
      session("2026-11-20", { subs_hit: ["triangle "] }),
    ];
    const p = evaluateGoal(g, log, TODAY);
    expect(p.headline).toBe("3 of 10");
    expect(p.state).toBe("behind"); // half the window gone, 3 of 10
    expect(p.pace).toMatch(/^7 more in 4 weeks\. About 2 behind pace\./);
  });

  it("resolves as achieved the moment the target is reached", () => {
    const log = Array.from({ length: 5 }, (_, i) => session(`2026-11-${10 + i}`, { subs_hit: ["triangle", "triangle"] }));
    const p = evaluateGoal(g, log, TODAY);
    expect(p.resolved).toBe("achieved");
    expect(p.result).toBe("10 triangle finishes");
  });

  it("resolves as missed once the date passes", () => {
    const p = evaluateGoal(g, [session("2026-11-10", { subs_hit: ["triangle"] })], new Date(2027, 0, 2));
    expect(p.resolved).toBe("missed");
    expect(p.result).toBe("1 of 10");
  });

  it("focus goals count sessions whose drilling matches the category", () => {
    const f = goal({ kind: "focus", category: "passing", target_count: 4, starts_on: "2026-11-05", due_on: "2026-12-17" });
    const log = [
      session("2026-11-10", { drilled: "Knee cut pass with the cross-face" }),
      session("2026-11-12", { drilled: "Triangle setups from closed guard" }),
      session("2026-11-17", { drilled: "Toreando and leg drag" }),
    ];
    expect(evaluateGoal(f, log, TODAY).headline).toBe("2 of 4");
    expect(goalTitle(f)).toBe("Drill guard passing 4 times");
  });
});

describe("leak goals", () => {
  const g = goal({ kind: "leak", submission: "heel hook", target_count: 1, per_sessions: 4, baseline: 0.75, starts_on: "2026-11-05", due_on: "2026-12-31" });

  it("waits for enough sessions before judging a rate", () => {
    const p = evaluateGoal(g, [session("2026-11-10", { subs_caught_in: ["heel hook"] })], TODAY);
    expect(p.state).toBe("waiting");
    expect(p.pace).toMatch(/3 more sessions/);
  });

  it("is on track at or under the target rate, and shows progress from the baseline", () => {
    const log = [
      session("2026-11-10", { subs_caught_in: ["heel hook"] }),
      session("2026-11-12"), session("2026-11-17"), session("2026-11-19"),
    ];
    const p = evaluateGoal(g, log, TODAY);
    expect(p.state).toBe("on_track");
    expect(p.headline).toBe("1 per 4 sessions");
    expect(p.fraction).toBe(1); // 0.75 → 0.25 is the whole distance
    expect(p.pace).toMatch(/Before: 3 per 4\./);
    expect(p.resolved).toBeNull(); // has to hold until the date
  });

  it("is behind above the target rate", () => {
    const log = Array.from({ length: 4 }, (_, i) => session(`2026-11-${10 + i}`, { subs_caught_in: i < 2 ? ["heel hook"] : [] }));
    const p = evaluateGoal(g, log, TODAY);
    expect(p.state).toBe("behind");
    expect(p.headline).toBe("2 per 4 sessions");
  });

  it("settles on the due date", () => {
    const clean = Array.from({ length: 6 }, (_, i) => session(`2026-11-${10 + i}`));
    expect(evaluateGoal(g, clean, new Date(2027, 0, 2)).resolved).toBe("achieved");
    expect(evaluateGoal(g, clean.slice(0, 2), new Date(2027, 0, 2)).result).toBe("only 2 sessions logged");
  });
});

describe("event goals", () => {
  const g = goal({ kind: "event", label: "Grappling Industries NYC", target_count: 0, starts_on: "2026-11-05", due_on: "2026-12-12" });

  it("counts down and projects sessions before the day", () => {
    const log = ["2026-11-10", "2026-11-17", "2026-11-24", "2026-12-01"].map((d) => session(d));
    const p = evaluateGoal(g, log, TODAY);
    expect(p.headline).toBe("9 days out");
    expect(p.pace).toMatch(/^4 sessions since you set this\. At your current pace, about 1 more/);
  });

  it("is met by a competition session on the day, and missed a week after without one", () => {
    const comp = session("2026-12-12", { session_type: "competition", comp_result: "Gold — blue adult" });
    expect(evaluateGoal(g, [comp], new Date(2026, 11, 13)).result).toBe("Gold — blue adult");
    expect(evaluateGoal(g, [], new Date(2026, 11, 15)).state).toBe("waiting");
    expect(evaluateGoal(g, [], new Date(2026, 11, 20)).resolved).toBe("missed");
  });
});

describe("goals in your own words", () => {
  const g = goal({ kind: "custom", label: "Get my purple belt", target_count: 0, starts_on: "2026-11-05", due_on: null });

  it("stays open until the athlete marks it, with training since as context", () => {
    const p = evaluateGoal(g, [session("2026-11-01"), session("2026-11-10"), session("2026-12-01")], TODAY);
    expect(p).toMatchObject({ title: "Get my purple belt", state: "on_track", headline: "In progress", resolved: null });
    expect(p.pace).toBe("2 sessions since you set this. Mark it done when you get there.");
  });

  it("counts down to an optional date and never settles itself", () => {
    const dated = { ...g, due_on: "2026-12-17" };
    expect(evaluateGoal(dated, [], TODAY).headline).toBe("2 weeks left");
    const late = evaluateGoal(dated, [], new Date(2027, 0, 5));
    expect(late).toMatchObject({ state: "behind", headline: "Past its date", resolved: null });
  });

  it("needs words, takes an optional date, and trims the text", () => {
    expect(buildGoalInput({ kind: "custom", label: "   " }, TODAY).ok).toBe(false);
    const a = buildGoalInput({ kind: "custom", label: "  Stop getting   stuck in half guard " }, TODAY);
    expect(a.ok && a.goal).toMatchObject({ label: "Stop getting stuck in half guard", due_on: null, target_count: 0 });
    const b = buildGoalInput({ kind: "custom", label: "Compete", due_on: "2027-03-14" }, TODAY);
    expect(b.ok && b.goal.due_on).toBe("2027-03-14");
    expect(buildGoalInput({ kind: "custom", label: "x".repeat(300) }, TODAY)).toMatchObject({ ok: true, goal: { label: "x".repeat(140) } });
  });

  it("keeps its own capitalisation on the timeline and stays out of receipts", () => {
    const done = { ...g, status: "achieved" as const, ended_on: "2026-12-03", result: "Marked done" };
    expect(goalMilestones([done])[0].title).toBe("Goal met: Get my purple belt");
    const logged = session("2026-12-03");
    expect(goalReceiptLines([g], [logged], logged, TODAY)).toEqual([]);
  });
});

describe("creating goals", () => {
  it("validates each kind and fills a default date", () => {
    expect(buildGoalInput({ kind: "nope" }, TODAY).ok).toBe(false);
    expect(buildGoalInput({ kind: "consistency", target_count: "0" }, TODAY).ok).toBe(false);
    expect(buildGoalInput({ kind: "event" }, TODAY).ok).toBe(false);
    expect(buildGoalInput({ kind: "weapon", submission: "triangle", target_count: 5, due_on: "2026-11-01" }, TODAY).ok).toBe(false);

    const c = buildGoalInput({ kind: "consistency", target_count: "3", due_on: "2027-01-01" }, TODAY);
    expect(c.ok && c.goal.due_on).toBeNull(); // a standing habit has no date

    const l = buildGoalInput({ kind: "leak", submission: " Heel Hook ", target_count: "1", per_sessions: "4" }, TODAY);
    expect(l.ok && l.goal).toMatchObject({ submission: "heel hook", target_count: 1, per_sessions: 4, starts_on: "2026-12-03", due_on: "2027-01-28" });

    const f = buildGoalInput({ kind: "focus", category: "sleeping", target_count: 3 }, TODAY);
    expect(f.ok).toBe(false);
  });

  it("suggests starting numbers from the log", () => {
    const log = Array.from({ length: 10 }, (_, i) =>
      session(`2026-11-${String(4 + i * 2).padStart(2, "0")}`, {
        subs_caught_in: i < 6 ? ["heel hook"] : [],
        subs_hit: i < 7 ? ["triangle"] : [],
      }),
    );
    expect(leakBaseline(log, "Heel hook", TODAY)).toBeCloseTo(0.6);
    expect(suggestGoal({ kind: "leak", submission: "heel hook" }, log, TODAY)).toMatchObject({ target_count: 1, per_sessions: 5 });
    // Someone who trains once a week gets a window they can actually fill.
    expect(suggestGoal({ kind: "leak", submission: "heel hook" }, log.slice(0, 3), TODAY)).toMatchObject({ target_count: 1, per_sessions: 4 });
    expect(suggestGoal({ kind: "weapon", submission: "triangle" }, log, TODAY)).toMatchObject({ target_count: 7 });
    expect(suggestGoal({ kind: "consistency" }, log, TODAY)).toMatchObject({ target_count: 2 });
  });
});

describe("goals elsewhere", () => {
  it("puts finished goals on the timeline, not active ones", () => {
    const items = goalMilestones([
      goal({ id: "a" }),
      goal({ id: "b", kind: "weapon", submission: "triangle", target_count: 10, status: "achieved", ended_on: "2026-11-30", result: "10 triangle finishes" }),
    ]);
    expect(items).toEqual([{ date: "2026-11-30", title: "Goal met: 10 triangle finishes", detail: "10 triangle finishes", kind: "goal" }]);
  });

  it("says what a new session did for each goal", () => {
    const goals = [
      goal({ id: "a", kind: "consistency", target_count: 3 }),
      goal({ id: "b", kind: "weapon", submission: "triangle", target_count: 10, starts_on: "2026-11-05", due_on: "2026-12-31" }),
      goal({ id: "c", kind: "leak", submission: "heel hook", target_count: 1, per_sessions: 4, starts_on: "2026-11-05", due_on: "2026-12-31" }),
    ];
    const logged = session("2026-12-03", { subs_hit: ["triangle"] });
    const log = [session("2026-12-01"), session("2026-11-20", { subs_hit: ["triangle"] }), session("2026-11-24"), logged];
    expect(goalReceiptLines(goals, log, logged, TODAY)).toEqual([
      "Weekly goal: 2 of 3 this week.",
      "Triangle goal: 2 of 10.",
      "Heel hook goal: a clean session. 0 per 4 sessions.",
    ]);
  });
});

describe("short-horizon progress", () => {
  it("compares this week to the same point last week", () => {
    const log = [
      session("2026-11-30", { duration_min: 90, subs_hit: ["triangle"], feel: 4 }),
      session("2026-12-02", { subs_caught_in: ["armbar"], feel: 2 }),
      session("2026-11-24", { duration_min: 45 }), // last week, by Thursday
      session("2026-11-28"), // last week, after Thursday — excluded
    ];
    const f = Object.fromEntries(weekCompare(log, TODAY).map((x) => [x.key, x]));
    expect([f.sessions.now, f.sessions.prev]).toEqual([2, 1]);
    expect([f.mat_min.now, f.mat_min.prev]).toEqual([150, 45]);
    expect(f.feel.now).toBe(3);
    expect(f.subs_caught_in.betterWhen).toBe("down");
  });

  it("turns leaks into per-session rates over two 4-week windows", () => {
    const prev = Array.from({ length: 4 }, (_, i) => session(`2026-10-${12 + i * 5}`, { subs_caught_in: ["heel hook"] }));
    const now = Array.from({ length: 4 }, (_, i) => session(`2026-11-${10 + i * 5}`, { subs_caught_in: i === 0 ? ["heel hook"] : [] }));
    const [top] = leakRates([...prev, ...now], TODAY);
    expect(top).toMatchObject({ name: "heel hook", caughtNow: 1, caughtPrev: 4, rateNow: 0.25, ratePrev: 1, direction: "better" });
  });

  it("links drilling to live results, reading defense work as fewer catches", () => {
    const prev = Array.from({ length: 4 }, (_, i) => session(`2026-09-${10 + i * 4}`, { subs_caught_in: ["heel hook"], subs_hit: i === 0 ? ["triangle"] : [] }));
    const now = [
      session("2026-11-03", { drilled: "Heel hook defense — clearing the knee line", subs_hit: ["triangle"] }),
      session("2026-11-10", { drilled: "Triangle setups from closed guard", subs_hit: ["triangle", "triangle"] }),
      session("2026-11-17", { drilled: "Heel-hook escapes", subs_caught_in: ["heel hook"] }),
      session("2026-11-24", { drilled: "Triangle finishing details", subs_hit: ["triangle"] }),
    ];
    const out = drillConversion([...prev, ...now], TODAY);
    expect(out.find((x) => x.name === "heel hook")).toMatchObject({ mode: "defense", drilled: 2, now: 1, prev: 4, direction: "better" });
    expect(out.find((x) => x.name === "triangle")).toMatchObject({ mode: "attack", drilled: 2, now: 4, prev: 1, direction: "better" });
  });

  it("writes a receipt for the session just filed", () => {
    const logged = session("2026-12-03", { subs_hit: ["triangle", "omoplata"] });
    const log = [
      session("2026-11-20", { subs_hit: ["triangle"], subs_caught_in: ["armbar"] }),
      session("2026-12-01"),
      logged,
    ];
    expect(sessionReceipt(log, logged, [], TODAY)).toEqual([
      "Session 3 on the record — your 2nd this week.",
      "Triangle finish #2.",
      "First omoplata finish on record.",
      "No catches — 2 clean sessions in a row.",
    ]);
    const caught = session("2026-12-03", { subs_caught_in: ["armbar"] });
    expect(sessionReceipt([...log.slice(0, 2), caught], caught, [], TODAY)[1]).toBe("Caught in the armbar — 2nd time in 4 weeks.");
  });

  it("formats ordinals", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 103].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "103rd"]);
  });
});
