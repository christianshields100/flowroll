// Short-horizon progress: this week against last, leaks as rates, whether
// drilling shows up in live rolling, and the receipt shown after a session
// is filed. Pure functions over the log; `today` is injectable.
import { currentStreak, isoDate, parseDateOnly, weekStart, type SessionRow } from "./stats";
import { goalReceiptLines, type GoalRow } from "./goals";

const norm = (s: string) => s.trim().toLowerCase();
const plural = (n: number, one: string, many = one + "s") => (n === 1 ? one : many);

function addDays(iso: string, n: number): string {
  const d = parseDateOnly(iso);
  return isoDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
}

export function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]);
}

// ---------------------------------------------------------------------------
// This week vs the same point last week
// ---------------------------------------------------------------------------

export type WeekFigure = {
  key: "sessions" | "mat_min" | "rounds" | "subs_hit" | "subs_caught_in" | "feel";
  label: string;
  now: number | null;
  prev: number | null;
  // For "caught", fewer is better.
  betterWhen: "up" | "down";
};

/** Monday → today, against Monday → the same weekday last week. */
export function weekCompare(sessions: SessionRow[], today: Date = new Date()): WeekFigure[] {
  const start = isoDate(weekStart(today));
  const end = isoDate(today);
  const prevStart = addDays(start, -7);
  const prevEnd = addDays(end, -7);
  const now = sessions.filter((s) => s.trained_on >= start && s.trained_on <= end);
  const prev = sessions.filter((s) => s.trained_on >= prevStart && s.trained_on <= prevEnd);
  const sum = (a: SessionRow[], f: (s: SessionRow) => number) => a.reduce((n, s) => n + f(s), 0);
  const feel = (a: SessionRow[]) => (a.length ? sum(a, (s) => s.feel) / a.length : null);
  return [
    { key: "sessions", label: "Sessions", now: now.length, prev: prev.length, betterWhen: "up" },
    { key: "mat_min", label: "Mat time", now: sum(now, (s) => s.duration_min), prev: sum(prev, (s) => s.duration_min), betterWhen: "up" },
    { key: "rounds", label: "Rounds", now: sum(now, (s) => s.rounds), prev: sum(prev, (s) => s.rounds), betterWhen: "up" },
    { key: "subs_hit", label: "Finished", now: sum(now, (s) => s.subs_hit?.length ?? 0), prev: sum(prev, (s) => s.subs_hit?.length ?? 0), betterWhen: "up" },
    { key: "subs_caught_in", label: "Caught", now: sum(now, (s) => s.subs_caught_in?.length ?? 0), prev: sum(prev, (s) => s.subs_caught_in?.length ?? 0), betterWhen: "down" },
    { key: "feel", label: "Feel", now: feel(now), prev: feel(prev), betterWhen: "up" },
  ];
}

// ---------------------------------------------------------------------------
// Leaks as a rate, not a lifetime total
// ---------------------------------------------------------------------------

export type LeakRate = {
  name: string;
  caughtNow: number;
  sessionsNow: number;
  rateNow: number | null; // catches per session, last 4 weeks
  caughtPrev: number;
  sessionsPrev: number;
  ratePrev: number | null; // the 4 weeks before
  direction: "better" | "worse" | "flat" | "new";
};

const MIN_SESSIONS_FOR_RATE = 3;

export function leakRates(sessions: SessionRow[], today: Date = new Date(), limit = 3): LeakRate[] {
  const end = isoDate(today);
  const mid = addDays(end, -28);
  const start = addDays(end, -56);
  const now = sessions.filter((s) => s.trained_on > mid && s.trained_on <= end);
  const prev = sessions.filter((s) => s.trained_on > start && s.trained_on <= mid);
  const tally = (a: SessionRow[]) => {
    const t: Record<string, number> = {};
    a.forEach((s) => (s.subs_caught_in ?? []).forEach((x) => {
      const k = norm(x);
      if (k) t[k] = (t[k] ?? 0) + 1;
    }));
    return t;
  };
  const tn = tally(now);
  const tp = tally(prev);
  const names = Array.from(new Set([...Object.keys(tn), ...Object.keys(tp)]));
  return names
    .map((name): LeakRate => {
      const caughtNow = tn[name] ?? 0;
      const caughtPrev = tp[name] ?? 0;
      const rateNow = now.length >= MIN_SESSIONS_FOR_RATE ? caughtNow / now.length : null;
      const ratePrev = prev.length >= MIN_SESSIONS_FOR_RATE ? caughtPrev / prev.length : null;
      let direction: LeakRate["direction"] = "flat";
      if (rateNow != null && ratePrev != null) {
        if (caughtPrev === 0 && caughtNow > 0) direction = "new";
        else if (rateNow < ratePrev - 0.05) direction = "better";
        else if (rateNow > ratePrev + 0.05) direction = "worse";
      }
      return { name, caughtNow, sessionsNow: now.length, rateNow, caughtPrev, sessionsPrev: prev.length, ratePrev, direction };
    })
    .sort((a, b) => b.caughtNow + b.caughtPrev - (a.caughtNow + a.caughtPrev) || a.name.localeCompare(b.name))
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Does drilling show up in live rolling?
// ---------------------------------------------------------------------------

export type DrillConversion = {
  name: string;
  mode: "attack" | "defense";
  drilled: number; // sessions in the last 8 weeks that drilled it
  now: number; // finishes (attack) or catches (defense), last 8 weeks
  prev: number; // the 8 weeks before
  sessionsNow: number;
  sessionsPrev: number;
  direction: "better" | "worse" | "flat";
};

const ALIASES: Record<string, string[]> = {
  "rear naked choke": ["rnc", "rear naked"],
  rnc: ["rear naked"],
  armbar: ["arm bar"],
  "arm bar": ["armbar"],
  kneebar: ["knee bar"],
  "d'arce": ["darce"],
};
const DEFENSE = /\b(defen[cs]e|defend|escap\w*|counter\w*|surviv\w*|clearing)\b/i;

function mentions(name: string): RegExp {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s-]?");
  const forms = [name, ...(ALIASES[name] ?? [])].map(esc);
  return new RegExp(`\\b(?:${forms.join("|")})s?\\b`, "i");
}

/** Submissions drilled at least twice in 8 weeks, and what happened live. */
export function drillConversion(sessions: SessionRow[], today: Date = new Date(), limit = 4): DrillConversion[] {
  const end = isoDate(today);
  const mid = addDays(end, -56);
  const start = addDays(end, -112);
  const now = sessions.filter((s) => s.trained_on > mid && s.trained_on <= end);
  const prev = sessions.filter((s) => s.trained_on > start && s.trained_on <= mid);
  const names = Array.from(
    new Set(sessions.flatMap((s) => [...(s.subs_hit ?? []), ...(s.subs_caught_in ?? [])]).map(norm).filter(Boolean)),
  );
  const out: DrillConversion[] = [];
  names.forEach((name) => {
    const re = mentions(name);
    const drilledIn = now.filter((s) => s.drilled && re.test(s.drilled));
    if (drilledIn.length < 2) return;
    const defense = drilledIn.filter((s) => DEFENSE.test(s.drilled ?? "")).length * 2 > drilledIn.length;
    const count = (a: SessionRow[]) =>
      a.reduce((n, s) => n + (defense ? s.subs_caught_in ?? [] : s.subs_hit ?? []).filter((x) => norm(x) === name).length, 0);
    const cn = count(now);
    const cp = count(prev);
    const rn = now.length ? cn / now.length : 0;
    const rp = prev.length ? cp / prev.length : 0;
    let direction: DrillConversion["direction"] = "flat";
    if (prev.length >= 3) {
      const up = rn > rp + 0.05;
      const down = rn < rp - 0.05;
      direction = defense ? (down ? "better" : up ? "worse" : "flat") : up ? "better" : down ? "worse" : "flat";
    }
    out.push({ name, mode: defense ? "defense" : "attack", drilled: drilledIn.length, now: cn, prev: cp, sessionsNow: now.length, sessionsPrev: prev.length, direction });
  });
  return out.sort((a, b) => b.drilled - a.drilled || a.name.localeCompare(b.name)).slice(0, limit);
}

// ---------------------------------------------------------------------------
// The receipt: what the session you just filed changed
// ---------------------------------------------------------------------------

const SESSION_MARKS = [10, 25, 50, 100, 250, 500, 1000];

export function sessionReceipt(
  sessions: SessionRow[], // the whole log, including the new session
  logged: SessionRow,
  goals: GoalRow[] = [],
  today: Date = new Date(),
): string[] {
  const out: string[] = [];
  const total = sessions.length;
  const wk = isoDate(weekStart(parseDateOnly(logged.trained_on)));
  const inWeek = sessions.filter((s) => isoDate(weekStart(parseDateOnly(s.trained_on))) === wk).length;
  const current = wk === isoDate(weekStart(today));
  out.push(
    SESSION_MARKS.includes(total)
      ? `Session number ${total}. A milestone.`
      : total === 1
        ? "First session on the record."
        : `Session ${total} on the record — your ${ordinal(inWeek)} ${current ? "this week" : "that week"}.`,
  );

  // Finishes: firsts and running totals.
  const hitNames = Array.from(new Set((logged.subs_hit ?? []).map(norm).filter(Boolean)));
  hitNames.slice(0, 3).forEach((name) => {
    const all = sessions.reduce((n, s) => n + (s.subs_hit ?? []).filter((x) => norm(x) === name).length, 0);
    const here = (logged.subs_hit ?? []).filter((x) => norm(x) === name).length;
    out.push(
      all === here
        ? `First ${name} ${plural(here, "finish", "finishes")} on record.`
        : `${name.charAt(0).toUpperCase() + name.slice(1)} finish #${all}${here > 1 ? ` (${here} today)` : ""}.`,
    );
  });

  // Catches: how often lately — or a clean sheet.
  const caughtNames = Array.from(new Set((logged.subs_caught_in ?? []).map(norm).filter(Boolean)));
  if (caughtNames.length) {
    const from = addDays(logged.trained_on, -28);
    caughtNames.slice(0, 2).forEach((name) => {
      const recent = sessions
        .filter((s) => s.trained_on > from && s.trained_on <= logged.trained_on)
        .reduce((n, s) => n + (s.subs_caught_in ?? []).filter((x) => norm(x) === name).length, 0);
      out.push(
        recent <= 1
          ? `Caught in the ${name} — the only time in 4 weeks.`
          : `Caught in the ${name} — ${ordinal(recent)} time in 4 weeks.`,
      );
    });
  } else if (logged.rounds > 0) {
    const desc = [...sessions]
      .filter((s) => s.trained_on <= logged.trained_on && s.rounds > 0)
      .sort((a, b) => b.trained_on.localeCompare(a.trained_on) || b.created_at.localeCompare(a.created_at));
    let clean = 0;
    for (const s of desc) {
      if ((s.subs_caught_in ?? []).length) break;
      clean++;
    }
    out.push(clean >= 2 ? `No catches — ${clean} clean sessions in a row.` : "No catches logged.");
  }

  const streak = currentStreak(sessions, today);
  if (streak >= 3 && logged.trained_on === isoDate(today)) out.push(`${streak} days in a row.`);

  goalReceiptLines(goals, sessions, logged, today).forEach((l) => out.push(l));
  return out.slice(0, 7);
}
