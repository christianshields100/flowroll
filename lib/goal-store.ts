import "server-only";
import { createClient } from "@/lib/supabase/server";
import { evaluateGoal, type GoalRow } from "@/lib/goals";
import type { SessionRow } from "@/lib/stats";

type SupabaseServer = ReturnType<typeof createClient>;

export const GOAL_COLS =
  "id, kind, submission, category, label, target_count, per_sessions, baseline, starts_on, due_on, status, ended_on, result, created_at";

/** The athlete's goals, newest first. Empty if the query fails. */
export async function fetchGoals(supabase: SupabaseServer, userId: string): Promise<GoalRow[]> {
  const { data } = await supabase
    .from("goals")
    .select(GOAL_COLS)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(100);
  return ((data ?? []) as (Omit<GoalRow, "baseline"> & { baseline: number | string | null })[]).map((g) => ({
    ...g,
    baseline: g.baseline == null ? null : Number(g.baseline),
  }));
}

/**
 * Persist any active goal the log has settled (met, or its date has passed)
 * and return the list with those rows updated. Progress itself is never
 * stored — only the outcome, once, so it can sit on the timeline.
 */
export async function settleGoals(
  supabase: SupabaseServer,
  userId: string,
  goals: GoalRow[],
  sessions: SessionRow[],
  today: Date = new Date(),
): Promise<GoalRow[]> {
  const out: GoalRow[] = [];
  for (const g of goals) {
    if (g.status !== "active") {
      out.push(g);
      continue;
    }
    const p = evaluateGoal(g, sessions, today);
    if (!p.resolved) {
      out.push(g);
      continue;
    }
    const patch = { status: p.resolved, ended_on: p.resolvedOn, result: p.result };
    const { error } = await supabase.from("goals").update(patch).eq("id", g.id).eq("user_id", userId);
    out.push(error ? g : { ...g, ...patch });
  }
  return out;
}
