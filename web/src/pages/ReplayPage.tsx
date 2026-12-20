import { useState } from "react";
import { AlertTriangle, CheckCircle2, Play, Presentation, Radio, ShieldAlert, TrainFront } from "lucide-react";
import { apiFetch, formatIst } from "../api";
import { Button, StatusBadge } from "../components/ui/Primitives";
import { useHostData } from "../context/HostDataContext";
import { getStaffAuthHeaders } from "../lib/format";

const SCENARIOS = [
  {
    id: "late-train-2215",
    title: "1. Winter Fog Delay (22:15 Conflict)",
    badge: "10m Overlap",
    tone: "warning" as const,
    description:
      "12002 Shatabdi slips 45m (20:05-20:25 IST, 20:25-20:45 venue). Demotes Verma family to Wave 2 and surfaces the 10-minute 22:15 return overlap.",
  },
  {
    id: "late-train-2245",
    title: "1b. Winter Fog Delay (22:45 Margin)",
    badge: "+20m Spare",
    tone: "success" as const,
    description:
      "Independent pre-booked 22:45 return fixture (latest venue exit 21:55). Wave 2 ends 21:35 with 20 minutes to spare.",
  },
  {
    id: "stale-telemetry-90m",
    title: "2. Stale Rail Telemetry (90m Silence)",
    badge: "Patchy ETA",
    tone: "warning" as const,
    description:
      "90 minutes without train beacon updates. Surfaces explicit freshness warning & wide ±45m confidence band instead of false precision.",
  },
  {
    id: "no-feasible-seats",
    title: "3. No Feasible Seating (Tier-1 Conflict)",
    badge: "Red Host Alert",
    tone: "error" as const,
    description:
      "Creates isolated unsolvable Tier-1 conflict fixture. Solver aborts cleanly (<2s) with zero silent constraint relaxation.",
  },
  {
    id: "gate-checkin-collision",
    title: "4. Gate Check-In Collision (HTTP 409)",
    badge: "OCC 409 Proof",
    tone: "info" as const,
    description:
      "Stages proposal on rev N, logs a concurrent gate walk-in (rev N+1), then proves publish rejects with HTTP 409 while preserving active plan.",
  },
] as const;

export default function ReplayPage() {
  const { dash, weddingId, refreshAll, setBanner } = useHostData();
  const headers = getStaffAuthHeaders(weddingId, "host") ?? {};
  const [runningId, setRunningId] = useState<string | null>(null);
  const [result, setResult] = useState<any>(null);
  const [presentationMode, setPresentationMode] = useState(false);

  async function runScenario(scenarioId: string) {
    setRunningId(scenarioId);
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/chaos`, {
      method: "POST",
      headers,
      body: JSON.stringify({ scenarioId }),
    });
    setRunningId(null);
    if (res.ok) {
      setResult({ scenarioId, ...res.data });
      setBanner({ kind: "info", text: `Chaos scenario "${scenarioId}" executed.` });
      await refreshAll();
    } else {
      setBanner({ kind: "error", text: (res.data as any).message ?? "Chaos replay failed" });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-semibold text-ink">Chaos Replay Command Center</h1>
          <p className="text-sm text-secondary">
            Deterministic weather-driven rail &amp; concurrency stress tests against allowlisted replay fixtures.
          </p>
        </div>
        <Button variant={presentationMode ? "primary" : "secondary"} onClick={() => setPresentationMode((v) => !v)}>
          <Presentation className="h-4 w-4" />
          {presentationMode ? "Exit Presentation View" : "3-Column Presentation View"}
        </Button>
      </div>

      {/* Scenario Cards */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {SCENARIOS.map((sc) => (
          <div key={sc.id} className="flex flex-col justify-between rounded-card border border-warm-border bg-white p-5 shadow-card">
            <div>
              <div className="flex items-start justify-between gap-2">
                <h2 className="font-semibold text-ink">{sc.title}</h2>
                <StatusBadge tone={sc.tone}>{sc.badge}</StatusBadge>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-secondary">{sc.description}</p>
            </div>
            <div className="mt-4 pt-3 border-t border-warm-border">
              <Button
                className="w-full"
                disabled={runningId !== null}
                onClick={() => runScenario(sc.id)}
              >
                <Play className="h-4 w-4" />
                {runningId === sc.id ? "Running..." : "Execute Scenario"}
              </Button>
            </div>
          </div>
        ))}
      </div>

      {/* Live Output / Timeline */}
      {result && (
        <section className="rounded-card border border-burgundy/30 bg-white p-5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-warm-border pb-3">
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-burgundy" />
              <h2 className="text-sm font-semibold text-ink">Execution Result: {result.scenarioId}</h2>
            </div>
            <span className="font-mono text-caption text-secondary">
              activePlan: {dash?.activePlanId} • sharedRev {dash?.sharedInputRevision} • sessionRev {dash?.sessionInputRevision}
            </span>
          </div>
          <pre className="mt-3 max-h-72 overflow-auto rounded-control border border-warm-border bg-parchment/70 p-3 font-mono text-xs text-ink">
            {JSON.stringify(result, null, 2)}
          </pre>
        </section>
      )}

      {/* 3-Column Presentation View */}
      {presentationMode && dash && (
        <section className="grid gap-4 lg:grid-cols-3">
          <div className="rounded-card border border-warm-border bg-white p-5 shadow-card">
            <p className="flex items-center gap-1.5 text-caption font-semibold uppercase tracking-wider text-secondary">
              <TrainFront className="h-4 w-4 text-burgundy" /> 1. Travel Disruption
            </p>
            <p className="mt-2 font-mono text-lg font-semibold text-ink">Train 12002 • {dash.railStatus?.freshnessLabel}</p>
            <p className="mt-1 text-xs text-secondary">
              Venue ETA: {formatIst(dash.railStatus?.revisedVenueEta)} ({dash.railStatus?.delayMinutes ?? 0}m delay)
            </p>
          </div>
          <div className="rounded-card border border-warm-border bg-white p-5 shadow-card">
            <p className="flex items-center gap-1.5 text-caption font-semibold uppercase tracking-wider text-secondary">
              {dash.counts.unresolvedCount > 0 ? (
                <AlertTriangle className="h-4 w-4 text-warning" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-success" />
              )}
              2. Host Seating Decision
            </p>
            <p className="mt-2 font-mono text-lg font-semibold text-ink">Plan {dash.activePlanId}</p>
            <p className="mt-1 text-xs text-secondary">
              {dash.counts.seatedGuests} seated • {dash.counts.unresolvedCount} unresolved • 0 silent Tier-1 violations
            </p>
          </div>
          <div className="rounded-card border border-warm-border bg-white p-5 shadow-card">
            <p className="flex items-center gap-1.5 text-caption font-semibold uppercase tracking-wider text-secondary">
              <ShieldAlert className="h-4 w-4 text-brass" /> 3. Guest Pass Privacy
            </p>
            <p className="mt-2 text-sm font-semibold text-ink">256-bit #fragment pass only</p>
            <p className="mt-1 text-xs text-secondary">
              Guests see only their own household table &amp; exit deadline — never draft proposals or conflict reasons.
            </p>
          </div>
        </section>
      )}
    </div>
  );
}
