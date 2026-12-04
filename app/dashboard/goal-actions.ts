"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { buildGoalInput, leakBaseline, suggestGoal, type GoalSuggestion } from "@/lib/goals";
import { isoDate, type SessionRow } from "@/lib/stats";

export type GoalActionResult = { ok: true } | { error: string };

function friendly(message: string): string {
  if (message.includes("too_many_goals")) return "Three goals at a time. End one to add another.";
  return "Couldn't save that goal.";
}

async function recentSessions(supabase: ReturnType<typeof createClient>, userId: string): Promise<SessionRow[]> {
  const since = new Date(Date.now() - 90 * 86_400_000);
  const { data } = await supabase
    .from("sessions")
    .select("id, trained_on, duration_min, rounds, subs_hit, subs_caught_in, partners, feel, gym, drilled, note, created_at")
    .eq("user_id", userId)
    .gte("trained_on", isoDate(since));
  return (data ?? []) as SessionRow[];
}

async function insertGoal(raw: Record<string, unknown>): Promise<GoalActionResult> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const built = buildGoalInput(raw);
  if (!built.ok) return { error: built.error };
  const baseline =
    built.goal.kind === "leak" && built.goal.submission
      ? leakBaseline(await recentSessions(supabase, user.id), built.goal.submission)
      : null;

  const { error } = await supabase.from("goals").insert({ user_id: user.id, ...built.goal, baseline });
  if (error) return { error: friendly(error.message) };
  revalidatePath("/dashboard");
  revalidatePath("/log");
  return { ok: true };
}

/** The "Add a goal" form on the dashboard. */
export async function createGoal(formData: FormData): Promise<GoalActionResult> {
  return insertGoal(Object.fromEntries(formData.entries()));
}

/** "Make this a goal" on an insight: starting numbers come from the log. */
export async function createGoalFromInsight(formData: FormData): Promise<void> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;
  const kind = String(formData.get("kind") ?? "");
  if (kind !== "leak" && kind !== "weapon" && kind !== "consistency") return;
  const suggestion: GoalSuggestion = { kind, submission: String(formData.get("submission") ?? "") || undefined };
  await insertGoal(suggestGoal(suggestion, await recentSessions(supabase, user.id)));
}

/** Change a goal's numbers or date. What it is about stays fixed. */
export async function updateGoal(formData: FormData): Promise<GoalActionResult> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  const id = String(formData.get("id") ?? "");
  const { data: existing } = await supabase
    .from("goals")
    .select("id, kind, submission, category, status")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!existing || existing.status !== "active") return { error: "That goal is no longer active." };

  const built = buildGoalInput({
    ...Object.fromEntries(formData.entries()),
    kind: existing.kind,
    submission: existing.submission,
    category: existing.category,
  });
  if (!built.ok) return { error: built.error };
  const { target_count, per_sessions, due_on, label } = built.goal;
  const { error } = await supabase
    .from("goals")
    .update({ target_count, per_sessions, due_on, label })
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) return { error: friendly(error.message) };
  revalidatePath("/dashboard");
  revalidatePath("/log");
  return { ok: true };
}

/** "Mark done" on a goal in the athlete's own words — only they can say. */
export async function completeGoal(id: string): Promise<GoalActionResult> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  const { error } = await supabase
    .from("goals")
    .update({ status: "achieved", ended_on: isoDate(new Date()), result: "Marked done" })
    .eq("id", id)
    .eq("user_id", user.id)
    .eq("kind", "custom")
    .eq("status", "active");
  if (error) return { error: friendly(error.message) };
  revalidatePath("/dashboard");
  revalidatePath("/log");
  return { ok: true };
}

/** Stop tracking a goal but keep it on the journey timeline. */
export async function endGoal(id: string): Promise<GoalActionResult> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  const { error } = await supabase
    .from("goals")
    .update({ status: "ended", ended_on: isoDate(new Date()) })
    .eq("id", id)
    .eq("user_id", user.id)
    .eq("status", "active");
  if (error) return { error: friendly(error.message) };
  revalidatePath("/dashboard");
  revalidatePath("/log");
  return { ok: true };
}

/** Remove a goal entirely, as if it was never set. */
export async function deleteGoal(id: string): Promise<GoalActionResult> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  const { error } = await supabase.from("goals").delete().eq("id", id).eq("user_id", user.id);
  if (error) return { error: friendly(error.message) };
  revalidatePath("/dashboard");
  revalidatePath("/log");
  return { ok: true };
}
