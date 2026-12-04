import { formatHours } from "@/lib/stats";
import type { WeekFigure } from "@/lib/progress";

// This week so far, against the same point last week. Six small figures
// with a delta each — the short view the lifetime totals can't give.
export function WeekStrip({ figures }: { figures: WeekFigure[] }) {
  const show = (f: WeekFigure, v: number | null) =>
    v == null ? "—" : f.key === "mat_min" ? formatHours(v) : f.key === "feel" ? v.toFixed(1) : String(v);

  return (
    <div>
      <p className="text-[11px] uppercase tracking-dojo text-ink-mute">
        This week so far <span className="normal-case tracking-normal italic">— against the same point last week</span>
      </p>
      <dl className="mt-3 grid grid-cols-3 sm:grid-cols-6 border-t border-ink">
        {figures.map((f) => {
          const diff = f.now != null && f.prev != null ? f.now - f.prev : null;
          const flat = diff == null || Math.abs(diff) < 0.05;
          const good = !flat && (f.betterWhen === "up" ? diff! > 0 : diff! < 0);
          const delta =
            diff == null
              ? f.prev == null && f.now != null
                ? "new"
                : ""
              : flat
                ? "same"
                : `${diff > 0 ? "+" : "−"}${f.key === "mat_min" ? formatHours(Math.abs(diff)) : f.key === "feel" ? Math.abs(diff).toFixed(1) : Math.abs(diff)}`;
          return (
            <div key={f.key} className="py-3 pr-3 border-b border-paper-line sm:border-b-0">
              <dt className="text-[11px] uppercase tracking-dojo text-ink-mute">{f.label}</dt>
              <dd className="mt-1 text-2xl leading-none font-medium tracking-tightish num text-ink">
                {show(f, f.now)}
              </dd>
              <dd
                className={`mt-1.5 text-[12px] num ${flat ? "text-ink-mute" : good ? "text-accent" : "text-ink-dim"}`}
                title={`Last week by this day: ${show(f, f.prev)}`}
              >
                {flat ? delta : `${diff! > 0 ? "▲" : "▼"} ${delta}`}
                <span className="sr-only"> versus last week</span>
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}
