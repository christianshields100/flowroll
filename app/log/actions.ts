"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isSessionMediaRef, MAX_MEDIA_PER_SESSION, toMediaPath } from "@/lib/media";
import { fetchGoals, settleGoals } from "@/lib/goal-store";
import { sessionReceipt } from "@/lib/progress";
import type { SessionRow } from "@/lib/stats";

export type LogActionState =
  | { status: "idle" }
  // receipt: what this session changed (totals, firsts, goals), shown once.
  | { status: "ok"; sessionId: string; receipt: string[] }
  | { status: "error"; message: string };

// Split a free-text "submission" input ("triangle, kimura, rnc") into trimmed array.
function parseSubs(raw: FormDataEntryValue | null): string[] {
  if (typeof raw !== "string") return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

// Validate + extract the shared session fields from form data.
function parseSessionFields(formData: FormData):
  | { ok: true; fields: Record<string, unknown> }
  | { ok: false; message: string } {
  const trained_on = formData.get("trained_on");
  const duration_min = Number(formData.get("duration_min"));
  const rounds = Number(formData.get("rounds"));
  const feel = Number(formData.get("feel"));
  const gym = (formData.get("gym") ?? "").toString().trim() || null;
  const gym_place_id =
    (formData.get("gym_place_id") ?? "").toString().trim() || null;
  const drilled = (formData.get("drilled") ?? "").toString().trim() || null;
  const note = (formData.get("note") ?? "").toString().trim() || null;
  const subs_hit = parseSubs(formData.get("subs_hit"));
  const subs_caught_in = parseSubs(formData.get("subs_caught_in"));
  const partners = parseSubs(formData.get("partners"));
  // Newline-joined object paths from MediaUploader; only our own bucket's
  // path shape counts (legacy public URLs normalize to paths).
  const media_urls = (formData.get("media_urls") ?? "")
    .toString()
    .split("\n")
    .map((s) => s.trim())
    .filter((u) => u && isSessionMediaRef(u))
    .map((u) => toMediaPath(u)!)
    .slice(0, MAX_MEDIA_PER_SESSION);

  if (!trained_on || typeof trained_on !== "string") {
    return { ok: false, message: "Pick a date." };
  }
  if (!Number.isFinite(duration_min) || duration_min <= 0) {
    return { ok: false, message: "Duration must be a positive number." };
  }
  if (!Number.isFinite(rounds) || rounds < 0) {
    return { ok: false, message: "Rounds must be 0 or more." };
  }
  if (!Number.isFinite(feel) || feel < 1 || feel > 5) {
    return { ok: false, message: "Pick a feel rating (1–5)." };
  }

  const SESSION_TYPES = ["training", "open_mat", "competition", "private"];
  const typeRaw = (formData.get("session_type") ?? "training").toString();
  const session_type = SESSION_TYPES.includes(typeRaw) ? typeRaw : "training";
  const attireRaw = (formData.get("attire") ?? "").toString();
  const attire = attireRaw === "gi" || attireRaw === "nogi" ? attireRaw : null;
  const comp_result =
    session_type === "competition"
      ? (formData.get("comp_result") ?? "").toString().trim().slice(0, 120) || null
      : null;

  return {
    ok: true,
    fields: {
      trained_on,
      duration_min,
      session_type,
      comp_result,
      attire,
      rounds,
      feel,
      gym,
      gym_place_id,
      drilled,
      note,
      subs_hit,
      subs_caught_in,
      partners,
      media_urls,
    },
  };
}

export async function logSession(
  _prev: LogActionState,
  formData: FormData,
): Promise<LogActionState> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { status: "error", message: "Not signed in." };
  }

  const parsed = parseSessionFields(formData);
  if (!parsed.ok) {
    return { status: "error", message: parsed.message };
  }

  const { data, error } = await supabase
    .from("sessions")
    .insert({ user_id: user.id, ...parsed.fields })
    .select("id")
    .single();

  if (error) {
    return { status: "error", message: error.message };
  }

  // The receipt: read the whole log back and say what this entry changed.
  // Never let it block the save — a failed read just means no receipt.
  let receipt: string[] = [];
  try {
    const [{ data: all }, goals] = await Promise.all([
      supabase
        .from("sessions")
        .select(
          "id, trained_on, duration_min, rounds, subs_hit, subs_caught_in, partners, feel, gym, drilled, note, session_type, comp_result, attire, created_at",
        )
        .eq("user_id", user.id),
      fetchGoals(supabase, user.id),
    ]);
    const rows = (all ?? []) as SessionRow[];
    const logged = rows.find((s) => s.id === data.id);
    if (logged) {
      receipt = sessionReceipt(rows, logged, goals);
      await settleGoals(supabase, user.id, goals, rows);
    }
  } catch {
    receipt = [];
  }

  revalidatePath("/dashboard");
  revalidatePath("/feed");
  return { status: "ok", sessionId: data.id, receipt };
}

export async function updateSession(
  _prev: LogActionState,
  formData: FormData,
): Promise<LogActionState> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { status: "error", message: "Not signed in." };
  }

  const sessionId = (formData.get("session_id") ?? "").toString();
  if (!sessionId) {
    return { status: "error", message: "Missing session id." };
  }

  const parsed = parseSessionFields(formData);
  if (!parsed.ok) {
    return { status: "error", message: parsed.message };
  }

  // RLS only permits updating your own rows; the eq() is belt and suspenders.
  const { error } = await supabase
    .from("sessions")
    .update(parsed.fields)
    .eq("id", sessionId)
    .eq("user_id", user.id)
    .select("id")
    .single();

  if (error) {
    return { status: "error", message: error.message };
  }

  revalidatePath("/dashboard");
  revalidatePath("/feed");
  // Server-side redirect — more reliable than a client router.push from an
  // effect, which can be cancelled by concurrent refreshes.
  redirect("/dashboard");
}

export async function deleteSession(sessionId: string): Promise<void> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !sessionId) return;

  // Remove the session's storage objects too — deleting only the row would
  // orphan the files (compliance item 5).
  const { data: row } = await supabase
    .from("sessions")
    .select("media_urls")
    .eq("id", sessionId)
    .eq("user_id", user.id)
    .maybeSingle();
  const paths = ((row?.media_urls as string[]) ?? [])
    .map(toMediaPath)
    .filter((p): p is string => p !== null);
  if (paths.length) {
    await supabase.storage.from("session-media").remove(paths);
  }

  await supabase
    .from("sessions")
    .delete()
    .eq("id", sessionId)
    .eq("user_id", user.id);

  revalidatePath("/dashboard");
  revalidatePath("/feed");
  revalidatePath(`/u/${user.id}`);
}
