// Goals. Five kinds are measured from the log and never updated by hand:
// every number is computed from sessions. The sixth, "custom", is a goal in
// the athlete's own words; only they know when it's done, so they mark it.
// Pure functions only (no Supabase, no React); `today` is injectable.
import { isoDate, parseDateOnly, weekStart, type SessionRow } from "./stats";
import { CATEGORY_LABEL, classifyText, type Category } from "./taxonomy";
import type { Milestone } from "./journey";

export type GoalKind = "consistency" | "leak" | "weapon" | "focus" | "event" | "custom";
export type GoalStatus = "active" | "achieved" | "missed" | "ended";

export const MEASURED_KINDS: GoalKind[] = ["consistency", "leak", "weapon", "focus", "event"];
export const GOAL_KINDS: GoalKind[] = [...MEASURED_KINDS, "custom"];
export const CUSTOM_GOAL_MAX = 140;
export const MAX_ACTIVE_GOALS = 3;

export const GOAL_KIND_LABEL: Record<GoalKind, string> = {
  consistency: "Train consistently",
  leak: "Fix a leak",
  weapon: "Build a weapon",
  focus: "Focus block",
  event: "Competition",
  custom: "In your own words",
};

export type GoalRow = {
  id: string;
  kind: GoalKind;
  submission: string | null; // leak, weapon
  category: Category | null; // focus
  label: string | null; // event: the competition's name · custom: the goal itself
  // consistency: sessions per week · leak: max catches · weapon: finishes ·
  // focus: sessions that drilled the category · event: unused
  target_count: number;
  per_sessions: number | null; // leak: "…per N sessions"
  baseline: number | null; // leak: catches per session before the goal began
  starts_on: string;
  due_on: string | null; // null for consistency (a standing habit)
  status: GoalStatus;
  ended_on: string | null;
  result: string | null;
  created_at: string;
};

export type GoalProgress = {
  title: string;
  state: "on_track" | "behind" | "waiting" | "achieved" | "missed";
  fraction: number; // 0..1, for the bar
  headline: string; // "7 of 10"
  pace: string; // one sentence on where they stand
  // Set when the log has settled the goal; the caller persists it.
  resolved: "achieved" | "missed" | null;
  resolvedOn: string | null; // the day it was settled, for the timeline
  result: string | null;
};

const DAY = 86_400_000;
const norm = (s: string) => s.trim().toLowerCase();
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const plural = (n: number, one: string, many = one + "s") => (n === 1 ? one : many);
const fmt1 = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

function addDays(iso: string, n: number): string {
  const d = parseDateOnly(iso);
  return isoDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
}
function daysApart(fromIso: string, toIso: string): number {
  return Math.round((parseDateOnly(toIso).getTime() - parseDateOnly(fromIso).getTime()) / DAY);
}
function span(days: number): string {
  if (days <= 0) return "today";
  if (days < 14) return `${days} ${plural(days, "day")}`;
  const w = Math.round(days / 7);
  return `${w} weeks`;
}
function shortDate(iso: string): string {
  return parseDateOnly(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function goalTitle(g: Pick<GoalRow, "kind" | "submission" | "category" | "label" | "target_count" | "per_sessions">): string {
  const t = g.target_count;
  switch (g.kind) {
    case "consistency":
      return `Train ${t} ${plural(t, "time")} a week`;
    case "leak":
      return `Caught in the ${g.submission} at most ${t} ${plural(t, "time")} per ${g.per_sessions ?? 4} sessions`;
    case "weapon":
      return `${t} ${g.submission} ${plural(t, "finish", "finishes")}`;
    case "focus":
      return `Drill ${g.category ? CATEGORY_LABEL[g.category].toLowerCase() : "a focus area"} ${t} ${plural(t, "time")}`;
    case "event":
      return g.label?.trim() || "Competition";
    case "custom":
      return g.label?.trim() || "My goal";
  }
}

/** Stable identity for "is there already a goal about this?" */
export function goalKey(g: Pick<GoalRow, "kind" | "submission" | "category">): string {
  return `${g.kind}:${g.submission ? norm(g.submission) : (g.category ?? "")}`;
}

function goalCount(g: GoalRow, s: SessionRow): number {
  if (g.kind === "weapon") return (s.subs_hit ?? []).filter((x) => norm(x) === g.submission).length;
  if (g.kind === "leak") return (s.subs_caught_in ?? []).filter((x) => norm(x) === g.submission).length;
  if (g.kind === "focus") return g.category && classifyText(s.drilled).includes(g.category) ? 1 : 0;
  return 1;
}

/** Where a goal stands, read straight from the log. */
export function evaluateGoal(g: GoalRow, sessions: SessionRow[], today: Date = new Date()): GoalProgress {
  const title = goalTitle(g);
  const todayIso = isoDate(today);
  const scoped = sessions.filter(
    (s) => s.trained_on >= g.starts_on && (!g.due_on || s.trained_on <= g.due_on),
  );
  const base = {
    title,
    resolved: null as GoalProgress["resolved"],
    resolvedOn: null as string | null,
    result: null as string | null,
  };

  if (g.kind === "consistency") {
    const target = Math.max(1, g.target_count);
    // A weekly habit counts the whole week it was set in, including the
    // sessions already trained before the goal was written down.
    const startKey = isoDate(weekStart(parseDateOnly(g.starts_on)));
    const perWeek: Record<string, number> = {};
    sessions.filter((s) => s.trained_on >= startKey).forEach((s) => {
      const k = isoDate(weekStart(parseDateOnly(s.trained_on)));
      perWeek[k] = (perWeek[k] ?? 0) + 1;
    });
    const thisKey = isoDate(weekStart(today));
    const done = perWeek[thisKey] ?? 0;

    // Completed weeks since the goal began. The starting week may have been
    // joined late, so it only counts when it was hit.
    const weeks: boolean[] = [];
    for (let k = startKey, i = 0; k < thisKey && i < 520; k = addDays(k, 7), i++) {
      const hit = (perWeek[k] ?? 0) >= target;
      if (k === startKey && !hit) continue;
      weeks.push(hit);
    }
    const recent = weeks.slice(-8);
    const hits = recent.filter(Boolean).length;
    let streak = done >= target ? 1 : 0;
    for (let i = weeks.length - 1; i >= 0 && weeks[i]; i--) streak++;

    const daysLeft = 7 - ((today.getDay() + 6) % 7); // today counts
    const remaining = Math.max(0, target - done);
    const history = recent.length ? ` Hit in ${hits} of the last ${recent.length} ${plural(recent.length, "week")}.` : "";
    let pace: string;
    let state: GoalProgress["state"];
    if (remaining === 0) {
      state = "on_track";
      pace = `Done for this week${streak >= 2 ? `, ${streak} weeks running` : ""}.${history}`;
    } else if (remaining <= daysLeft) {
      state = "on_track";
      pace = `${remaining} more by Sunday.${history}`;
    } else {
      state = "behind";
      pace = `${remaining} to go with ${daysLeft} ${plural(daysLeft, "day")} left this week.${history}`;
    }
    return {
      ...base,
      state,
      fraction: clamp01(done / target),
      headline: done > target ? `${done} this week, past your ${target}` : `${done} of ${target} this week`,
      pace,
    };
  }

  if (g.kind === "custom") {
    // Only the athlete can say when this is done. The log still adds context:
    // how much they've trained since writing it down, and the time left.
    const since = sessions.filter((s) => s.trained_on >= g.starts_on && s.trained_on <= todayIso).length;
    const trained = `${since} ${plural(since, "session")} since you set this.`;
    if (!g.due_on) {
      return { ...base, state: "on_track", fraction: 0, headline: "In progress", pace: `${trained} Mark it done when you get there.` };
    }
    if (todayIso > g.due_on) {
      return { ...base, state: "behind", fraction: 1, headline: "Past its date", pace: `${trained} Mark it done, move the date, or end it.` };
    }
    const left = daysApart(todayIso, g.due_on);
    const total = Math.max(1, daysApart(g.starts_on, g.due_on));
    return {
      ...base,
      state: "on_track",
      fraction: clamp01(daysApart(g.starts_on, todayIso) / total),
      headline: left === 0 ? "Due today" : `${span(left)} left`,
      pace: `${trained} Mark it done when you get there.`,
    };
  }

  const due = g.due_on ?? addDays(g.starts_on, 56);

  if (g.kind === "weapon" || g.kind === "focus") {
    const target = Math.max(1, g.target_count);
    const count = scoped.reduce((n, s) => n + goalCount(g, s), 0);
    const noun =
      g.kind === "weapon"
        ? `${g.submission} ${plural(count, "finish", "finishes")}`
        : `${plural(count, "session")} drilling ${g.category ? CATEGORY_LABEL[g.category].toLowerCase() : "it"}`;
    const fraction = clamp01(count / target);
    const headline = `${count} of ${target}`;
    if (count >= target) {
      // The session on which the target was crossed.
      let run = 0;
      let on = todayIso;
      const asc = [...scoped].sort((a, b) => a.trained_on.localeCompare(b.trained_on) || a.created_at.localeCompare(b.created_at));
      for (const s of asc) {
        run += goalCount(g, s);
        if (run >= target) {
          on = s.trained_on;
          break;
        }
      }
      return { ...base, state: "achieved", fraction: 1, headline, pace: "Done.", resolved: "achieved", resolvedOn: on, result: `${count} ${noun}` };
    }
    if (todayIso > due) {
      return { ...base, state: "missed", fraction, headline, pace: `Ended ${shortDate(due)}.`, resolved: "missed", resolvedOn: due, result: `${count} of ${target}` };
    }
    const total = Math.max(1, daysApart(g.starts_on, due));
    const elapsed = Math.max(0, Math.min(total, daysApart(g.starts_on, todayIso)));
    const expected = (target * elapsed) / total;
    const onTrack = count >= Math.floor(expected);
    const left = daysApart(todayIso, due);
    const behindBy = Math.ceil(expected) - count;
    return {
      ...base,
      state: onTrack ? "on_track" : "behind",
      fraction,
      headline,
      pace: `${target - count} more in ${span(left)}.${onTrack ? "" : ` About ${behindBy} behind pace.`}`,
    };
  }

  if (g.kind === "leak") {
    const per = Math.max(1, g.per_sessions ?? 4);
    const target = Math.max(0, g.target_count);
    const targetRate = target / per;
    const n = scoped.length;
    const c = scoped.reduce((m, s) => m + goalCount(g, s), 0);
    const rate = n ? c / n : 0;
    const record = `${c} ${plural(c, "catch", "catches")} in ${n} ${plural(n, "session")}`;
    const fraction =
      n < per
        ? 0
        : g.baseline != null && g.baseline > targetRate
          ? clamp01((g.baseline - rate) / (g.baseline - targetRate))
          : rate <= targetRate
            ? 1
            : clamp01(targetRate / rate);
    if (todayIso > due) {
      const met = n >= per && rate <= targetRate + 1e-9;
      return {
        ...base,
        state: met ? "achieved" : "missed",
        fraction: met ? 1 : fraction,
        headline: record,
        pace: `Ended ${shortDate(due)}.`,
        resolved: met ? "achieved" : "missed",
        resolvedOn: due,
        result: n < per ? `only ${n} ${plural(n, "session")} logged` : record,
      };
    }
    if (n < per) {
      return {
        ...base,
        state: "waiting",
        fraction: 0,
        headline: `${record} so far`,
        pace: `${per - n} more ${plural(per - n, "session")} before there's a rate to judge.`,
      };
    }
    const onTrack = rate <= targetRate + 1e-9;
    const before = g.baseline != null ? ` Before: ${fmt1(g.baseline * per)} per ${per}.` : "";
    return {
      ...base,
      state: onTrack ? "on_track" : "behind",
      fraction,
      headline: `${fmt1(rate * per)} per ${per} sessions`,
      pace: onTrack
        ? `At or under your target of ${target}. Hold it until ${shortDate(due)}.${before}`
        : `Target is ${target} per ${per}: ${record} since ${shortDate(g.starts_on)}.${before}`,
    };
  }

  // event
  const comp = sessions.find(
    (s) => s.session_type === "competition" && s.trained_on >= addDays(due, -1) && s.trained_on <= addDays(due, 1),
  );
  if (comp) {
    return { ...base, state: "achieved", fraction: 1, headline: "Competed", pace: comp.comp_result ?? "Done.", resolved: "achieved", resolvedOn: comp.trained_on, result: comp.comp_result ?? "Competed" };
  }
  if (todayIso > addDays(due, 7)) {
    return { ...base, state: "missed", fraction: 1, headline: "No competition logged", pace: `The day was ${shortDate(due)}.`, resolved: "missed", resolvedOn: due, result: "No competition logged" };
  }
  if (todayIso > due) {
    return { ...base, state: "waiting", fraction: 1, headline: "The day has passed", pace: "Log the competition session to close this out." };
  }
  const left = daysApart(todayIso, due);
  const since = sessions.filter((s) => s.trained_on >= g.starts_on && s.trained_on <= todayIso).length;
  const last28 = sessions.filter((s) => s.trained_on > addDays(todayIso, -28) && s.trained_on <= todayIso).length;
  const projected = Math.round(((last28 / 4) * left) / 7);
  const total = Math.max(1, daysApart(g.starts_on, due));
  return {
    ...base,
    state: "on_track",
    fraction: clamp01(daysApart(g.starts_on, todayIso) / total),
    headline: left === 0 ? "Today" : `${span(left)} out`,
    pace: `${since} ${plural(since, "session")} since you set this. At your current pace, about ${projected} more before the day.`,
  };
}

/** One line for Coach, the recap, and the AI connector. */
export function goalSummaryLine(g: GoalRow, p: GoalProgress): string {
  const due = g.due_on && g.kind !== "event" ? ` by ${g.due_on}` : g.kind === "event" && g.due_on ? ` on ${g.due_on}` : "";
  return `${p.title}${due} — ${p.headline}. ${p.pace} [${p.state.replace("_", " ")}]`;
}

// ---------------------------------------------------------------------------
// Creating goals
// ---------------------------------------------------------------------------

export type GoalInput = {
  kind: GoalKind;
  submission: string | null;
  category: Category | null;
  label: string | null;
  target_count: number;
  per_sessions: number | null;
  starts_on: string;
  due_on: string | null;
};

const DEFAULT_WEEKS: Record<GoalKind, number> = { consistency: 0, leak: 8, weapon: 8, focus: 6, event: 0, custom: 0 };

/** Validate raw form/tool input into an insertable goal, or say why not. */
export function buildGoalInput(
  raw: Record<string, unknown>,
  today: Date = new Date(),
): { ok: true; goal: GoalInput } | { ok: false; error: string } {
  const kind = String(raw.kind ?? "") as GoalKind;
  if (!GOAL_KINDS.includes(kind)) return { ok: false, error: "Pick a kind of goal." };
  const todayIso = isoDate(today);
  const int = (v: unknown) => (v === "" || v == null ? NaN : Math.floor(Number(v)));
  const str = (v: unknown) => (v == null ? "" : String(v).trim());

  let due: string | null = str(raw.due_on) || null;
  if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) return { ok: false, error: "The date must be YYYY-MM-DD." };
  if (kind === "consistency") due = null;
  else if (!due && kind !== "custom") {
    if (kind === "event") return { ok: false, error: "Pick the competition date." };
    due = addDays(todayIso, DEFAULT_WEEKS[kind] * 7);
  }
  if (due && due < todayIso) return { ok: false, error: "The date has to be today or later." };
  if (due && due > addDays(todayIso, 366)) return { ok: false, error: "Keep it within a year." };

  const goal: GoalInput = {
    kind, submission: null, category: null, label: null,
    target_count: 0, per_sessions: null, starts_on: todayIso, due_on: due,
  };
  const target = int(raw.target_count);

  if (kind === "consistency") {
    if (!(target >= 1 && target <= 14)) return { ok: false, error: "Sessions per week must be 1–14." };
    goal.target_count = target;
  } else if (kind === "leak" || kind === "weapon") {
    const sub = norm(str(raw.submission));
    if (!sub || sub.length > 60) return { ok: false, error: "Name the submission." };
    goal.submission = sub;
    if (kind === "weapon") {
      if (!(target >= 1 && target <= 500)) return { ok: false, error: "Finishes must be 1–500." };
      goal.target_count = target;
    } else {
      const per = int(raw.per_sessions);
      if (!(target >= 0 && target <= 20)) return { ok: false, error: "Catches must be 0–20." };
      if (!(per >= 1 && per <= 50)) return { ok: false, error: "“Per sessions” must be 1–50." };
      goal.target_count = target;
      goal.per_sessions = per;
    }
  } else if (kind === "focus") {
    const cat = str(raw.category) as Category;
    if (!(cat in CATEGORY_LABEL)) return { ok: false, error: "Pick a focus area." };
    if (!(target >= 1 && target <= 200)) return { ok: false, error: "Sessions must be 1–200." };
    goal.category = cat;
    goal.target_count = target;
  } else if (kind === "custom") {
    const label = str(raw.label).replace(/\s+/g, " ").slice(0, CUSTOM_GOAL_MAX);
    if (!label) return { ok: false, error: "Write the goal first." };
    goal.label = label;
  } else {
    goal.label = str(raw.label).slice(0, 80) || null;
  }
  return { ok: true, goal };
}

/** Catches per session over the 8 weeks before a leak goal starts. */
export function leakBaseline(sessions: SessionRow[], submission: string, today: Date = new Date()): number | null {
  const to = isoDate(today);
  const from = addDays(to, -56);
  const win = sessions.filter((s) => s.trained_on > from && s.trained_on <= to);
  if (win.length < 4) return null;
  const sub = norm(submission);
  const c = win.reduce((n, s) => n + (s.subs_caught_in ?? []).filter((x) => norm(x) === sub).length, 0);
  return c / win.length;
}

export type GoalSuggestion = { kind: "leak" | "weapon" | "consistency"; submission?: string };

/** Sensible starting numbers when a goal is made from an insight. */
export function suggestGoal(
  s: GoalSuggestion,
  sessions: SessionRow[],
  today: Date = new Date(),
): Record<string, unknown> {
  const to = isoDate(today);
  const last56 = sessions.filter((x) => x.trained_on > addDays(to, -56) && x.trained_on <= to);
  if (s.kind === "leak" && s.submission) {
    // Aim for half the current rate. The "per N sessions" window is sized to
    // how often they train, so the goal can be judged well before its date.
    const base = leakBaseline(sessions, s.submission, today);
    const per = Math.min(10, Math.max(4, Math.round(last56.length / 2)));
    const target = base == null ? 1 : Math.max(1, Math.floor((base * per) / 2));
    return { kind: "leak", submission: s.submission, target_count: target, per_sessions: per };
  }
  if (s.kind === "weapon" && s.submission) {
    const sub = norm(s.submission);
    const hits = last56.reduce((n, x) => n + (x.subs_hit ?? []).filter((h) => norm(h) === sub).length, 0);
    return { kind: "weapon", submission: s.submission, target_count: Math.max(5, hits) };
  }
  const last84 = sessions.filter((x) => x.trained_on > addDays(to, -84) && x.trained_on <= to).length;
  return { kind: "consistency", target_count: Math.min(5, Math.max(2, Math.ceil(last84 / 12))) };
}

// ---------------------------------------------------------------------------
// Goals elsewhere: the journey timeline and the post-log receipt
// ---------------------------------------------------------------------------

export function goalMilestones(goals: GoalRow[]): Milestone[] {
  return goals
    .filter((g) => g.status !== "active" && g.ended_on)
    .map((g) => ({
      date: g.ended_on as string,
      title: `${g.status === "achieved" ? "Goal met" : g.status === "missed" ? "Goal missed" : "Goal ended"}: ${g.kind === "custom" ? goalTitle(g) : goalTitle(g).toLowerCase()}`,
      detail: g.result ?? undefined,
      kind: "goal" as const,
    }));
}

/** What a just-logged session did for each active goal. */
export function goalReceiptLines(
  goals: GoalRow[],
  sessions: SessionRow[], // including the new one
  logged: SessionRow,
  today: Date = new Date(),
): string[] {
  const out: string[] = [];
  goals
    .filter((g) => g.status === "active" && logged.trained_on >= g.starts_on && (!g.due_on || logged.trained_on <= g.due_on || g.kind === "event"))
    .forEach((g) => {
      const p = evaluateGoal(g, sessions, today);
      const n = goalCount(g, logged);
      if (g.kind === "consistency") {
        const thisWeek = isoDate(weekStart(parseDateOnly(logged.trained_on))) === isoDate(weekStart(today));
        if (thisWeek) out.push(p.fraction >= 1 ? `Weekly goal met: ${p.headline}.` : `Weekly goal: ${p.headline}.`);
      } else if (g.kind === "weapon" && n > 0) {
        out.push(p.state === "achieved" ? `Goal met: ${p.title}.` : `${cap(g.submission ?? "")} goal: ${p.headline}.`);
      } else if (g.kind === "focus" && n > 0) {
        out.push(p.state === "achieved" ? `Goal met: ${p.title}.` : `Focus goal: ${p.headline}.`);
      } else if (g.kind === "leak") {
        out.push(
          n > 0
            ? `${cap(g.submission ?? "")} goal: caught today. ${p.headline}.`
            : `${cap(g.submission ?? "")} goal: a clean session. ${p.headline}.`,
        );
      } else if (g.kind === "event" && logged.session_type === "competition" && p.state === "achieved") {
        out.push(`Goal met: ${p.title}.`);
      }
    });
  return out;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
