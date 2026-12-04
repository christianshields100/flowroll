// POST /api/recap — Coach's weekly recap for the dashboard.
// Generated once per (user, week) and cached in weekly_recaps; regenerated
// only when a session has been logged since the recap was written.
import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@/lib/supabase/server";
import { fetchGoals } from "@/lib/goal-store";
import { evaluateGoal, goalSummaryLine } from "@/lib/goals";
import {
  isoDate,
  submissionScorecard,
  weekStart,
  type SessionRow,
} from "@/lib/stats";

export const runtime = "nodejs";

const MODEL = "claude-haiku-4-5";

function formatSession(s: SessionRow): string {
  const parts = [
    `${s.trained_on}: ${s.duration_min}min, ${s.rounds} rounds, feel ${s.feel}/5`,
  ];
  if (s.attire) parts.push(s.attire === "gi" ? "gi" : "no-gi");
  if (s.drilled) parts.push(`drilled: ${s.drilled}`);
  if (s.subs_hit?.length) parts.push(`subs hit: ${s.subs_hit.join(", ")}`);
  if (s.subs_caught_in?.length)
    parts.push(`caught in: ${s.subs_caught_in.join(", ")}`);
  if (s.partners?.length) parts.push(`partners: ${s.partners.join(", ")}`);
  if (s.note) parts.push(`note: ${s.note}`);
  return "- " + parts.join(" | ");
}

export async function POST() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return Response.json({ error: "Not signed in." }, { status: 401 });
  }

  const now = new Date();
  const thisWeekStart = weekStart(now);
  const weekKey = isoDate(thisWeekStart);
  const lastWeekStart = new Date(
    thisWeekStart.getFullYear(),
    thisWeekStart.getMonth(),
    thisWeekStart.getDate() - 7,
  );

  // Both weeks of sessions in one query (covers comparison context too).
  const { data: sessionsData } = await supabase
    .from("sessions")
    .select(
      "id, trained_on, duration_min, rounds, subs_hit, subs_caught_in, partners, feel, gym, drilled, note, attire, created_at",
    )
    .eq("user_id", user.id)
    .gte("trained_on", isoDate(lastWeekStart))
    .order("trained_on", { ascending: false });

  const rows = (sessionsData ?? []) as SessionRow[];
  const thisWeek = rows.filter((s) => s.trained_on >= weekKey);
  const lastWeek = rows.filter((s) => s.trained_on < weekKey);

  if (thisWeek.length === 0) {
    return Response.json({ content: null });
  }

  // Serve the cached recap unless a session landed after it was written.
  const { data: cached } = await supabase
    .from("weekly_recaps")
    .select("content, created_at")
    .eq("user_id", user.id)
    .eq("week_start", weekKey)
    .maybeSingle();

  const newestSession = thisWeek.reduce(
    (max, s) => (s.created_at > max ? s.created_at : max),
    "",
  );
  if (cached && cached.created_at > newestSession) {
    return Response.json({ content: cached.content });
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    return Response.json(
      { error: "Recap is not configured: ANTHROPIC_API_KEY is missing." },
      { status: 500 },
    );
  }

  // Goal check-in: score each active goal from the sessions since it began.
  let goalLines: string[] = [];
  const activeGoals = (await fetchGoals(supabase, user.id)).filter((g) => g.status === "active");
  if (activeGoals.length) {
    const since = activeGoals.reduce((m, g) => (g.starts_on < m ? g.starts_on : m), activeGoals[0].starts_on);
    const { data: goalSessions } = await supabase
      .from("sessions")
      .select(
        "id, trained_on, duration_min, rounds, subs_hit, subs_caught_in, partners, feel, gym, drilled, note, attire, session_type, comp_result, created_at",
      )
      .eq("user_id", user.id)
      .gte("trained_on", since < isoDate(lastWeekStart) ? since : isoDate(lastWeekStart));
    const scored = (goalSessions ?? []) as SessionRow[];
    goalLines = activeGoals.map((g) => `- ${goalSummaryLine(g, evaluateGoal(g, scored, now))}`);
  }

  const prompt = [
    `You are Coach, the assistant inside the FlowRoll BJJ training log. Write this athlete's week-so-far recap for their dashboard.`,
    ``,
    `This week's sessions (week of ${weekKey}):`,
    thisWeek.map(formatSession).join("\n"),
    ``,
    lastWeek.length
      ? `Last week, for comparison:\n${lastWeek.map(formatSession).join("\n")}`
      : `Last week: no sessions logged.`,
    ``,
    submissionScorecard(thisWeek)
      ? `This week's submission scorecard (finished/caught, net): ${submissionScorecard(thisWeek)}`
      : ``,
    ``,
    goalLines.length
      ? `Their active goals and where each stands (computed from the log):\n${goalLines.join("\n")}`
      : ``,
    ``,
    `Write 2-4 sentences, plain text only (no markdown, no greeting). Conversational, specific, second person. Mention concrete numbers or submissions or note themes where they stand out — volume vs last week, repeated catches, what they drilled.${goalLines.length ? " Say plainly where they stand on their goals this week, using the numbers given." : ""} End with one short pointed suggestion${goalLines.length ? " that serves a goal" : ""}.`,
  ].join("\n");

  const anthropic = new Anthropic();
  const message = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 1024,
    messages: [{ role: "user", content: prompt }],
  });

  const content = message.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();

  if (content) {
    await supabase.from("weekly_recaps").upsert({
      user_id: user.id,
      week_start: weekKey,
      content,
      created_at: new Date().toISOString(),
    });
    // In-app "your week is ready" notification (never email).
    await supabase.rpc("notify_recap");
  }

  return Response.json({ content: content || null });
}
