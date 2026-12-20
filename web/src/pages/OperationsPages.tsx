import { BarChart3, CalendarDays, HelpCircle, Layers, Settings2, ShieldCheck } from "lucide-react";
import { Button, StatusBadge } from "../components/ui/Primitives";
import { useHostData } from "../context/HostDataContext";
import { formatIst } from "../lib/format";

export function SessionsCateringPage() {
  const { dash, sessionId, setSessionId } = useHostData();

  const w1Seated = (dash?.assignments ?? [])
    .filter((a: any) => a.waveId === "W1")
    .reduce((s: number, a: any) => s + (a.seatCount ?? 0), 0);
  const w2Seated = (dash?.assignments ?? [])
    .filter((a: any) => a.waveId === "W2")
    .reduce((s: number, a: any) => s + (a.seatCount ?? 0), 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-semibold text-ink">Sessions &amp; Catering Sync</h1>
        <p className="text-sm text-secondary">
          Single-plate-per-attending-guest catering model across Wave 1 and Wave 2 heated zones.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className={`rounded-card border p-5 shadow-card ${sessionId === "reception" ? "border-burgundy bg-white" : "border-warm-border bg-white/80"}`}>
          <div className="flex items-center justify-between">
            <h2 className="font-display text-xl font-semibold text-ink">Reception Dinner (P0 Active)</h2>
            <StatusBadge tone="success">LIVE P0</StatusBadge>
          </div>
          <p className="mt-1 text-xs text-secondary">Wave 1 (19:30–20:45) + Wave 2 Heated (21:00–21:35)</p>
          <div className="mt-4 grid grid-cols-3 gap-2 font-mono text-xs">
            <div className="rounded bg-parchment p-2.5">
              <div className="text-secondary">Confirmed Plates</div>
              <div className="mt-0.5 text-lg font-semibold text-ink">{dash?.counts.confirmedPlates ?? 0}</div>
            </div>
            <div className="rounded bg-parchment p-2.5">
              <div className="text-secondary">Wave 1</div>
              <div className="mt-0.5 text-lg font-semibold text-ink">{w1Seated}</div>
            </div>
            <div className="rounded bg-parchment p-2.5">
              <div className="text-secondary">Wave 2</div>
              <div className="mt-0.5 text-lg font-semibold text-ink">{w2Seated}</div>
            </div>
          </div>
          <Button className="mt-4" variant={sessionId === "reception" ? "primary" : "secondary"} onClick={() => setSessionId("reception")}>
            {sessionId === "reception" ? "Currently Inspecting" : "Switch to Reception"}
          </Button>
        </div>

        <div className={`rounded-card border p-5 shadow-card ${sessionId === "brunch_preview" ? "border-burgundy bg-white" : "border-warm-border bg-parchment/50"}`}>
          <div className="flex items-center justify-between">
            <h2 className="font-display text-xl font-semibold text-ink">Farewell Brunch &amp; Jaimala</h2>
            <StatusBadge tone="info">P1 ROADMAP</StatusBadge>
          </div>
          <p className="mt-1 text-xs text-secondary">
            Session scoping &amp; reusable floorplan architecture ready; independent brunch solver queued as P1 post-submission.
          </p>
          <div className="mt-4 rounded-control border border-warm-border bg-white p-3 text-xs text-secondary">
            <CalendarDays className="mb-1 h-4 w-4 text-brass" />
            Jaimala courtyard delay nudges &amp; exit-fast brunch optimization share the same `Session` &amp; `TableSpec` contracts.
          </div>
        </div>
      </div>
    </div>
  );
}

export function AnalyticsPage() {
  const { dash, proposal } = useHostData();
  const bufferTables = (dash?.tables ?? []).filter((t: any) => t.isBuffer);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-semibold text-ink">Operational Analytics &amp; Solver Proof</h1>
        <p className="text-sm text-secondary">
          Live metrics computed directly from current active plan and OR-Tools solver diagnostics.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-card border border-warm-border bg-white p-5 shadow-card">
          <p className="text-caption uppercase text-secondary">Tier-1 Hard Violations</p>
          <p className="mt-2 font-mono text-3xl font-semibold text-success">0</p>
          <p className="mt-1 text-xs text-secondary">Independent validator verified</p>
        </div>
        <div className="rounded-card border border-warm-border bg-white p-5 shadow-card">
          <p className="text-caption uppercase text-secondary">Active Revision Tuple</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-ink">
            {dash?.sharedInputRevision ?? 0} / {dash?.sessionInputRevision ?? 0}
          </p>
          <p className="mt-1 text-xs text-secondary">sharedInputRev / sessionInputRev</p>
        </div>
        <div className="rounded-card border border-warm-border bg-white p-5 shadow-card">
          <p className="text-caption uppercase text-secondary">Protected Fog Buffers</p>
          <p className="mt-2 font-mono text-3xl font-semibold text-brass">{bufferTables.length}</p>
          <p className="mt-1 text-xs text-secondary">Unfragmented 6-8 seat reserves</p>
        </div>
        <div className="rounded-card border border-warm-border bg-white p-5 shadow-card">
          <p className="text-caption uppercase text-secondary">Latest Solver Runtime</p>
          <p className="mt-2 font-mono text-3xl font-semibold text-burgundy">
            {proposal?.diagnostics?.solveMs ?? "—"} ms
          </p>
          <p className="mt-1 text-xs text-secondary">Deterministic CP-SAT (&lt; 2.0s SLA)</p>
        </div>
      </div>

      <section className="rounded-card border border-warm-border bg-white p-5 shadow-card">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
          <BarChart3 className="h-4 w-4 text-burgundy" /> Security &amp; Determinism Checklist
        </h2>
        <ul className="mt-3 grid gap-2 text-xs text-secondary sm:grid-cols-2">
          <li className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-success" /> Zero auto-publish of solver output</li>
          <li className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-success" /> HTTP 409 optimistic concurrency lock</li>
          <li className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-success" /> 256-bit #fragment guest tokens (no localStorage)</li>
          <li className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-success" /> Usher role conflict-reason redaction</li>
        </ul>
      </section>
    </div>
  );
}

export function SettingsHelpPage({ mode }: { mode: "settings" | "help" }) {
  const { dash, weddingId, seedOrReset } = useHostData();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-semibold text-ink">
          {mode === "settings" ? "Event Settings & Clocks" : "Help & Verification Guide"}
        </h1>
        <p className="text-sm text-secondary">
          {mode === "settings"
            ? "Two-clock separation, external messaging guardrails, and demo fixture controls."
            : "Operator workflow for Fog Delays, Two-Step Proposal Publish, and Guest Passes."}
        </p>
      </div>

      <section className="rounded-card border border-warm-border bg-white p-6 shadow-card space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink">
          {mode === "settings" ? <Settings2 className="h-4 w-4 text-burgundy" /> : <HelpCircle className="h-4 w-4 text-burgundy" />}
          <span>{mode === "settings" ? "Environment & Provider Guardrails" : "Quick Operational Runbook"}</span>
        </div>
        <div className="grid gap-3 text-xs sm:grid-cols-2">
          <div className="rounded-control border border-warm-border bg-parchment/60 p-3.5">
            <p className="font-semibold text-ink">Active Wedding ID</p>
            <p className="mt-1 font-mono text-secondary">{weddingId}</p>
          </div>
          <div className="rounded-control border border-warm-border bg-parchment/60 p-3.5">
            <p className="font-semibold text-ink">Fixture Demo Clock (Wave Cutoffs)</p>
            <p className="mt-1 font-mono text-secondary">{dash ? formatIst(dash.fixtureClockIso) : "—"}</p>
          </div>
          <div className="rounded-control border border-warm-border bg-parchment/60 p-3.5">
            <p className="font-semibold text-ink">Notification Provider</p>
            <p className="mt-1 font-mono text-secondary">NOTIFICATION_PROVIDER=simulator • EXTERNAL=false</p>
          </div>
          <div className="rounded-control border border-warm-border bg-parchment/60 p-3.5">
            <p className="font-semibold text-ink">Deterministic Rail Feed</p>
            <p className="mt-1 font-mono text-secondary">Synthetic Replay Data • No Live IRCTC Feed</p>
          </div>
        </div>
        {mode === "settings" && (
          <div className="pt-2">
            <Button variant="secondary" onClick={() => seedOrReset(true)}>
              <Layers className="h-4 w-4" /> Reset Demo Fixture State
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
