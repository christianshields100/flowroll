"use client";

import { useRef, useState, useTransition } from "react";
import {
  CUSTOM_GOAL_MAX,
  GOAL_KIND_LABEL,
  MAX_ACTIVE_GOALS,
  MEASURED_KINDS,
  type GoalKind,
  type GoalProgress,
  type GoalRow,
} from "@/lib/goals";
import { CATEGORY_LABEL, type Category } from "@/lib/taxonomy";
import {
  completeGoal,
  createGoal,
  deleteGoal,
  endGoal,
  updateGoal,
  type GoalActionResult,
} from "./goal-actions";

export type GoalView = { goal: GoalRow; progress: GoalProgress };

const STATE_LABEL: Record<GoalProgress["state"], string> = {
  on_track: "On track",
  behind: "Behind",
  waiting: "Too early to say",
  achieved: "Met",
  missed: "Missed",
};

const inputCls =
  "bg-transparent border-0 border-b border-ink px-0 py-1.5 text-[15px] text-ink placeholder:italic placeholder:text-ink-mute focus:outline-none focus:border-b-accent transition-colors";
const numCls = `${inputCls} w-16 text-center num`;
const linkCls = "text-[10px] uppercase tracking-dojo transition-colors disabled:opacity-50";
const chipCls =
  "pressable text-[12px] px-3 py-1 border border-paper-input text-ink-dim hover:border-ink hover:text-ink transition-colors";
const chipOnCls = "pressable text-[12px] px-3 py-1 border border-ink bg-ink text-paper";

type Due = { leak: string; weapon: string; focus: string };

function shortDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// The athlete's goals. Writing one takes a single line: type it, add it.
// Goals in their own words are marked done by them; the five measured kinds
// are scored on the server from the log and need no upkeep.
export function GoalsPanel({
  views,
  subOptions,
  todayIso,
  defaultDue,
}: {
  views: GoalView[];
  subOptions: string[];
  todayIso: string;
  defaultDue: Due;
}) {
  const [measured, setMeasured] = useState<GoalKind | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ id: string; what: "end" | "delete" } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const quickRef = useRef<HTMLFormElement>(null);

  function run(fn: () => Promise<GoalActionResult>, after: () => void) {
    setError(null);
    startTransition(async () => {
      const res = await fn();
      if ("error" in res) setError(res.error);
      else after();
    });
  }

  const full = views.length >= MAX_ACTIVE_GOALS;

  return (
    <div>
      {full ? (
        <p className="text-sm italic text-ink-mute">
          Three goals is the limit, so each one gets real attention. Finish or end one to add another.
        </p>
      ) : (
        <>
          <form
            ref={quickRef}
            className="flex items-end gap-x-4 gap-y-3 flex-wrap"
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              run(() => createGoal(fd), () => quickRef.current?.reset());
            }}
          >
            <input type="hidden" name="kind" value="custom" />
            <input
              name="label"
              required
              maxLength={CUSTOM_GOAL_MAX}
              autoComplete="off"
              placeholder="Write a goal in your own words…"
              aria-label="New goal"
              className={`${inputCls} flex-1 min-w-[15rem] !text-[17px] !py-2`}
            />
            <label className="flex items-end gap-2 text-sm text-ink-mute">
              by
              <input type="date" name="due_on" min={todayIso} aria-label="Target date, optional" className={inputCls} />
            </label>
            <button
              type="submit"
              disabled={pending}
              className="pressable bg-ink text-paper px-6 py-2.5 text-[13px] font-semibold hover:opacity-80 disabled:opacity-50"
            >
              {pending ? "Adding…" : "Add goal"}
            </button>
          </form>

          <div className="mt-4 flex items-center gap-2 flex-wrap">
            <span className="text-[13px] text-ink-mute mr-1">Or have your log keep score:</span>
            {MEASURED_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={measured === k}
                onClick={() => {
                  setError(null);
                  setMeasured(measured === k ? null : k);
                }}
                className={measured === k ? chipOnCls : chipCls}
              >
                {GOAL_KIND_LABEL[k]}
              </button>
            ))}
          </div>

          {measured && (
            <MeasuredForm
              key={measured}
              kind={measured}
              subOptions={subOptions}
              todayIso={todayIso}
              defaultDue={defaultDue}
              pending={pending}
              onCancel={() => setMeasured(null)}
              onSubmit={(fd) => run(() => createGoal(fd), () => setMeasured(null))}
            />
          )}
        </>
      )}

      {error && <p className="mt-3 text-sm text-accent" role="alert">{error}</p>}

      {views.length === 0 ? (
        <p className="mt-5 text-sm text-ink-dim leading-relaxed max-w-2xl">
          Nothing set yet. Up to three at a time. Write anything — “compete in March”, “stop getting
          stuck in half guard” — or pick one the log can measure for you.
        </p>
      ) : (
        <ul className="mt-6">
          {views.map(({ goal: g, progress: p }) => {
            const own = g.kind === "custom";
            return (
              <li key={g.id} className={`border-t border-ink py-4 ${pending ? "opacity-60" : ""}`}>
                <div className="flex items-baseline justify-between gap-4 flex-wrap">
                  <p className="text-[17px] font-medium tracking-tightish text-ink">
                    {p.title}
                    {g.due_on && (
                      <span className="text-[15px] font-normal text-ink-mute">
                        {" "}
                        · {g.kind === "event" ? "on" : "by"} {shortDate(g.due_on)}
                      </span>
                    )}
                  </p>
                  <span className="flex items-baseline gap-3 flex-wrap">
                    {confirm?.id === g.id ? (
                      <>
                        <span className="text-[11px] italic text-ink-mute">
                          {confirm.what === "end" ? "End it and keep it on your timeline?" : "Delete it with no trace?"}
                        </span>
                        <button
                          type="button"
                          disabled={pending}
                          className={`${linkCls} text-accent hover:text-accent-deep`}
                          onClick={() =>
                            run(
                              () => (confirm.what === "end" ? endGoal(g.id) : deleteGoal(g.id)),
                              () => setConfirm((c) => (c?.id === g.id ? null : c)),
                            )
                          }
                        >
                          Confirm
                        </button>
                        <button type="button" className={`${linkCls} text-ink-mute hover:text-ink`} onClick={() => setConfirm(null)}>
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        {own && (
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => run(() => completeGoal(g.id), () => undefined)}
                            className="pressable text-[11px] uppercase tracking-dojo border border-ink px-3 py-1 text-ink hover:bg-ink hover:text-paper transition-colors disabled:opacity-50"
                          >
                            ✓ Mark done
                          </button>
                        )}
                        <button
                          type="button"
                          className={`${linkCls} text-ink-mute hover:text-accent`}
                          onClick={() => {
                            setError(null);
                            setEditing(editing === g.id ? null : g.id);
                          }}
                        >
                          {editing === g.id ? "Close" : "Edit"}
                        </button>
                        <button type="button" className={`${linkCls} text-ink-mute hover:text-accent`} onClick={() => setConfirm({ id: g.id, what: "end" })}>
                          End
                        </button>
                        <button type="button" className={`${linkCls} text-ink-mute hover:text-accent`} onClick={() => setConfirm({ id: g.id, what: "delete" })}>
                          Delete
                        </button>
                      </>
                    )}
                  </span>
                </div>

                {!(own && !g.due_on) && (
                  <div
                    className="mt-3 h-[3px] bg-paper-line"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(p.fraction * 100)}
                    aria-label={own ? `${p.title}: time elapsed` : p.title}
                  >
                    <div
                      className={`h-full ${p.state === "behind" ? "bg-accent" : "bg-ink"}`}
                      style={{ width: `${Math.round(p.fraction * 100)}%` }}
                    />
                  </div>
                )}

                <p className="mt-2 text-sm text-ink leading-relaxed">
                  <span className="num font-medium">{p.headline}</span>
                  {!own || p.state === "behind" ? (
                    <span className={`ml-2 text-[10px] uppercase tracking-dojo ${p.state === "behind" ? "text-accent" : "text-ink-mute"}`}>
                      {own ? "Needs a decision" : STATE_LABEL[p.state]}
                    </span>
                  ) : null}
                  <span className="block text-[13px] text-ink-dim">{p.pace}</span>
                </p>

                {editing === g.id && (
                  <form
                    className="mt-4 flex items-end gap-4 flex-wrap text-sm text-ink-dim"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const fd = new FormData(e.currentTarget);
                      run(() => updateGoal(fd), () => setEditing(null));
                    }}
                  >
                    <input type="hidden" name="id" value={g.id} />
                    <GoalFields kind={g.kind} goal={g} todayIso={todayIso} defaultDue={defaultDue} subOptions={subOptions} lockSubject />
                    <button type="submit" disabled={pending} className="pressable bg-ink text-paper px-5 py-2 text-[13px] font-semibold hover:opacity-80 disabled:opacity-50">
                      Save
                    </button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const HINT: Record<GoalKind, string> = {
  consistency: "A standing habit. Counted every week from your sessions.",
  leak: "Counted from what you log under “caught in”.",
  weapon: "Counted from the submissions you log as finished.",
  focus: "Counted from what you write under “drilled”.",
  event: "Closes itself when you log a competition on the day.",
  custom: "",
};

function MeasuredForm({
  kind,
  subOptions,
  todayIso,
  defaultDue,
  pending,
  onCancel,
  onSubmit,
}: {
  kind: GoalKind;
  subOptions: string[];
  todayIso: string;
  defaultDue: Due;
  pending: boolean;
  onCancel: () => void;
  onSubmit: (fd: FormData) => void;
}) {
  return (
    <form
      className="mt-4 border border-ink p-5"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(new FormData(e.currentTarget));
      }}
    >
      <input type="hidden" name="kind" value={kind} />
      <div className="flex items-end gap-x-4 gap-y-3 flex-wrap text-sm text-ink-dim">
        <GoalFields kind={kind} todayIso={todayIso} defaultDue={defaultDue} subOptions={subOptions} />
      </div>
      <p className="mt-3 text-[12px] italic text-ink-mute">{HINT[kind]}</p>
      <div className="mt-5 flex items-center gap-4">
        <button type="submit" disabled={pending} className="pressable bg-ink text-paper px-6 py-2.5 text-[13px] font-semibold hover:opacity-80 disabled:opacity-50">
          {pending ? "Saving…" : "Set this goal"}
        </button>
        <button type="button" onClick={onCancel} className="text-[13px] text-ink-mute hover:text-ink transition-colors">
          Cancel
        </button>
      </div>
    </form>
  );
}

// The sentence-shaped inputs for each kind. When editing a measured goal,
// what it is about (the submission or focus area) is fixed; only the
// numbers change. An own-words goal can be reworded freely.
function GoalFields({
  kind,
  goal,
  todayIso,
  defaultDue,
  subOptions,
  lockSubject = false,
}: {
  kind: GoalKind;
  goal?: GoalRow;
  todayIso: string;
  defaultDue: Due;
  subOptions: string[];
  lockSubject?: boolean;
}) {
  const subject = lockSubject ? (
    <b className="text-ink font-medium">{goal?.submission}</b>
  ) : (
    <>
      <input
        name="submission"
        list="goal-submissions"
        required
        placeholder="triangle"
        aria-label="Submission"
        className={`${inputCls} w-40`}
      />
      <datalist id="goal-submissions">
        {subOptions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
    </>
  );
  const by = (fallback: string) => (
    <label className="flex items-end gap-2">
      by
      <input type="date" name="due_on" required min={todayIso} defaultValue={goal?.due_on ?? fallback} aria-label="By date" className={inputCls} />
    </label>
  );

  if (kind === "custom") {
    return (
      <>
        <input
          name="label"
          required
          maxLength={CUSTOM_GOAL_MAX}
          defaultValue={goal?.label ?? ""}
          aria-label="Goal"
          className={`${inputCls} flex-1 min-w-[15rem]`}
        />
        <label className="flex items-end gap-2">
          by
          <input type="date" name="due_on" min={todayIso} defaultValue={goal?.due_on ?? ""} aria-label="Target date, optional" className={inputCls} />
        </label>
      </>
    );
  }
  if (kind === "consistency") {
    return (
      <label className="flex items-end gap-2">
        Train
        <input type="number" name="target_count" min={1} max={14} required defaultValue={goal?.target_count ?? 3} aria-label="Sessions a week" className={numCls} />
        times a week
      </label>
    );
  }
  if (kind === "leak") {
    return (
      <>
        <span className="flex items-end gap-2">Get caught in the {subject}</span>
        <label className="flex items-end gap-2">
          at most
          <input type="number" name="target_count" min={0} max={20} required defaultValue={goal?.target_count ?? 1} aria-label="Catches" className={numCls} />
          times
        </label>
        <label className="flex items-end gap-2">
          per
          <input type="number" name="per_sessions" min={1} max={50} required defaultValue={goal?.per_sessions ?? 4} aria-label="Per sessions" className={numCls} />
          sessions
        </label>
        {by(defaultDue.leak)}
      </>
    );
  }
  if (kind === "weapon") {
    return (
      <>
        <label className="flex items-end gap-2">
          Finish
          <input type="number" name="target_count" min={1} max={500} required defaultValue={goal?.target_count ?? 10} aria-label="Finishes" className={numCls} />
        </label>
        <span className="flex items-end gap-2">
          {subject}
          {lockSubject ? " finishes" : ""}
        </span>
        {by(defaultDue.weapon)}
      </>
    );
  }
  if (kind === "focus") {
    return (
      <>
        <label className="flex items-end gap-2">
          Drill
          {lockSubject ? (
            <b className="text-ink font-medium">{goal?.category ? CATEGORY_LABEL[goal.category].toLowerCase() : ""}</b>
          ) : (
            <select name="category" required defaultValue="passing" aria-label="Focus area" className={`${inputCls} pr-6`}>
              {(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABEL[c]}
                </option>
              ))}
            </select>
          )}
        </label>
        <label className="flex items-end gap-2">
          in
          <input type="number" name="target_count" min={1} max={200} required defaultValue={goal?.target_count ?? 12} aria-label="Sessions" className={numCls} />
          sessions
        </label>
        {by(defaultDue.focus)}
      </>
    );
  }
  return (
    <>
      <label className="flex items-end gap-2">
        Compete at
        <input name="label" maxLength={80} placeholder="Grappling Industries NYC" defaultValue={goal?.label ?? ""} aria-label="Competition name" className={`${inputCls} w-56`} />
      </label>
      <label className="flex items-end gap-2">
        on
        <input type="date" name="due_on" required min={todayIso} defaultValue={goal?.due_on ?? ""} aria-label="Competition date" className={inputCls} />
      </label>
    </>
  );
}
