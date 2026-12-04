import { createClient } from "@/lib/supabase/server";
import { AppShell } from "@/components/AppShell";
import { submissionSuggestions } from "@/lib/submissions";
import type { SessionRow } from "@/lib/stats";
import { LogForm } from "./LogForm";
import { fetchGoals } from "@/lib/goal-store";
import { goalTitle } from "@/lib/goals";

export default async function LogPage({
  searchParams,
}: {
  searchParams: { edit?: string; d?: string; min?: string };
}) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: profile } = await supabase
    .from("profiles")
    .select(
      "id, display_name, first_name, last_name, belt, stripes, avatar_url, home_gym_name, home_gym_place_id",
    )
    .eq("id", user!.id)
    .single();

  // Past sessions feed the autocomplete: gym prefill, previously-used
  // submission names, and previously-logged partners.
  const [{ data: pastSessions }, { count: sessionCount }] = await Promise.all([
    supabase
      .from("sessions")
      .select("gym, gym_place_id, subs_hit, subs_caught_in, partners, attire")
      .eq("user_id", user!.id)
      .order("trained_on", { ascending: false })
      .limit(200),
    supabase
      .from("sessions")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user!.id),
  ]);

  const past = pastSessions ?? [];

  // Default the gym to your last logged gym, else your home gym.
  const lastWithGym = past.find((s) => s.gym);
  const defaultGym = lastWithGym?.gym ?? profile?.home_gym_name ?? null;
  const defaultGymPlaceId =
    lastWithGym?.gym_place_id ?? profile?.home_gym_place_id ?? null;
  // Gi/no-gi sticks to whatever you logged last; first-timers pick.
  const defaultAttire =
    (past.find((s) => s.attire)?.attire as "gi" | "nogi" | undefined) ?? null;
  const pastSubs = past.flatMap((s) => [
    ...(s.subs_hit ?? []),
    ...(s.subs_caught_in ?? []),
  ]);
  const subSuggestions = submissionSuggestions(pastSubs);

  // Partner suggestions: people you've logged before + people you follow
  // (accepted follows only — pending requests aren't training partners yet).
  const { data: followRows } = await supabase
    .from("follows")
    .select("followee_id")
    .eq("follower_id", user!.id)
    .eq("status", "accepted");
  const followedIds = (followRows ?? []).map((r) => r.followee_id as string);
  const { data: followedProfiles } = followedIds.length
    ? await supabase
        .from("profiles")
        .select("display_name")
        .in("id", followedIds)
    : { data: [] as { display_name: string }[] };

  const partnerSeen = new Map<string, string>();
  for (const name of [
    ...past.flatMap((s) => s.partners ?? []),
    ...(followedProfiles ?? []).map((p) => p.display_name),
  ]) {
    const key = name.trim().toLowerCase();
    if (key && !partnerSeen.has(key)) partnerSeen.set(key, name.trim());
  }
  const partnerSuggestions = Array.from(partnerSeen.values()).sort((a, b) =>
    a.localeCompare(b),
  );

  // Edit mode: ?edit=<session id>. RLS means this only resolves for own rows.
  let editSession: SessionRow | null = null;
  if (searchParams.edit) {
    const { data } = await supabase
      .from("sessions")
      .select(
        "id, trained_on, duration_min, rounds, subs_hit, subs_caught_in, partners, feel, gym, gym_place_id, drilled, note, media_urls, session_type, comp_result, attire, created_at",
      )
      .eq("id", searchParams.edit)
      .eq("user_id", user!.id)
      .maybeSingle();
    editSession = (data as SessionRow | null) ?? null;
  }

  const entryNo = (sessionCount ?? 0) + 1;
  const focus = (await fetchGoals(supabase, user!.id))
    .filter((g) => g.status === "active")
    .map((g) => goalTitle(g));

  return (
    <AppShell profile={profile} active="log">
      <div className="max-w-[640px]">
        <div className="rise border-b border-ink pb-6">
          <p className="text-[11px] uppercase tracking-dojo text-ink-mute">
            {editSession
              ? "Amendment to the record"
              : `New entry — Nº ${entryNo}`}
          </p>
          <h1 className="mt-2 text-[30px] sm:text-[34px] leading-[1.1] font-medium tracking-tightish">
            {editSession ? "Fix the record." : "For the record."}
          </h1>
        </div>

        <div className="mt-10">
        <LogForm
          key={editSession?.id ?? "new"}
          uid={user!.id}
          prefillDate={/^\d{4}-\d{2}-\d{2}$/.test(searchParams.d ?? "") ? searchParams.d! : undefined}
          prefillMinutes={
            searchParams.min && Number(searchParams.min) > 0
              ? Number(searchParams.min)
              : undefined
          }
          defaultGym={defaultGym}
          defaultGymPlaceId={defaultGymPlaceId}
          defaultAttire={defaultAttire}
          subSuggestions={subSuggestions}
          partnerSuggestions={partnerSuggestions}
          editSession={editSession}
          entryNo={entryNo}
          focus={focus}
        />
        </div>
      </div>
    </AppShell>
  );
}
