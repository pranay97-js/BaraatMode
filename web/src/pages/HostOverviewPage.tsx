import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight, CheckCircle2, Clock, Sparkles, TrainFront, Users } from "lucide-react";
import { useHostData } from "../context/HostDataContext";
import { Button, StatusBadge } from "../components/ui/Primitives";
import { formatIst } from "../lib/format";

export default function HostOverviewPage() {
  const { dash, loading, proposal, notifications, lastInvite, generateProposal, triggerReplay, createInvite, revokeInvite } = useHostData();

  if (loading && !dash) {
    return (
      <div className="grid gap-gutter-md sm:grid-cols-2 lg:grid-cols-4 animate-pulse">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-28 rounded-lg bg-surface-container border border-outline" />
        ))}
      </div>
    );
  }

  if (!dash) {
    return (
      <div className="rounded-xl border border-outline bg-surface-white p-gutter-xl text-center max-w-xl mx-auto mt-gutter-xl">
        <h1 className="font-headline text-headline-lg text-on-surface">No Wedding Data Seeded</h1>
        <p className="mt-2 font-body text-body-md text-on-surface-variant">
          Click <strong>Seed</strong> in the top toolbar to initialize the 12-household Winter Hacks demo wedding and both isolated sessions.
        </p>
      </div>
    );
  }

  const delayedHouseholds = (dash.households ?? []).filter((h: any) => {
    const bounds = h.itinerary?.etaBounds;
    return bounds && bounds[1] && new Date(bounds[1]).getTime() > new Date("2026-12-19T19:35:00+05:30").getTime();
  });

  return (
    <div className="flex flex-col gap-gutter-lg max-w-[1280px]">
      <div className="flex flex-wrap items-end justify-between gap-gutter-md">
        <div>
          <p className="font-label text-label-sm text-warning uppercase">Host Command Center · {dash.sessionId}</p>
          <h1 className="font-headline text-headline-lg text-on-surface">Wedding Operations Overview</h1>
        </div>
        <div className="flex flex-wrap gap-gutter-sm">
          <Button variant="primary" onClick={generateProposal}>
            <Sparkles className="w-4 h-4" />
            Generate Proposal
          </Button>
          <Button variant="secondary" onClick={() => triggerReplay("late-train-2215")}>
            <TrainFront className="w-4 h-4" />
            Replay Fog (22:15)
          </Button>
          <Button variant="secondary" onClick={() => createInvite("H1")}>
            Create H1 Invite
          </Button>
        </div>
      </div>

      {lastInvite && (
        <div className="rounded-lg border border-success/40 bg-success-container p-gutter-md flex flex-wrap items-center justify-between gap-gutter-sm">
          <div className="text-body-md text-on-success-container">
            <strong>Copyable Link ({lastInvite.householdId}, shown once): </strong>
            <code className="font-mono text-mono-sm bg-surface-white px-2 py-1 rounded border border-outline break-all">
              {lastInvite.shareUrl}
            </code>
          </div>
          <Button variant="danger" onClick={() => revokeInvite(lastInvite.inviteId)} className="min-h-[36px] px-3 text-label-sm">
            Revoke Invite
          </Button>
        </div>
      )}

      {/* KPI Row */}
      <section className="grid gap-gutter-md sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-outline bg-surface-white p-gutter-lg">
          <p className="font-label text-label-sm text-on-surface-variant uppercase">Confirmed Plates (1/guest)</p>
          <p className="mt-1 font-mono text-mono-lg text-on-surface tabular-nums">{dash.counts.confirmedPlates}</p>
          <p className="mt-1 font-body text-body-md text-on-surface-variant">{dash.households.length} households</p>
        </div>
        <div className="rounded-lg border border-outline bg-surface-white p-gutter-lg">
          <p className="font-label text-label-sm text-on-surface-variant uppercase">Seated / Checked-In</p>
          <p className="mt-1 font-mono text-mono-lg text-success tabular-nums">
            {dash.counts.seatedGuests} <span className="text-on-surface-variant text-mono-md">/ {dash.counts.checkedInGuests}</span>
          </p>
          <p className="mt-1 font-body text-body-md text-on-surface-variant">Active plan: {dash.activePlanId ?? "None"}</p>
        </div>
        <div className="rounded-lg border border-outline bg-surface-white p-gutter-lg">
          <p className="font-label text-label-sm text-on-surface-variant uppercase">At-Risk / Delayed</p>
          <p className="mt-1 font-mono text-mono-lg text-warning tabular-nums">{delayedHouseholds.length}</p>
          <p className="mt-1 font-body text-body-md text-on-surface-variant">
            {dash.railStatus ? `${dash.railStatus.serviceId} (${dash.railStatus.status})` : "No replay alerts"}
          </p>
        </div>
        <div className="rounded-lg border border-outline bg-surface-white p-gutter-lg">
          <p className="font-label text-label-sm text-on-surface-variant uppercase">Unresolved / Revisions</p>
          <p className="mt-1 font-mono text-mono-lg text-error tabular-nums">{dash.counts.unresolvedCount}</p>
          <p className="mt-1 font-mono text-mono-sm text-on-surface-variant tabular-nums">
            shared={dash.sharedInputRevision} · sess={dash.sessionInputRevision}
          </p>
        </div>
      </section>

      <div className="grid gap-gutter-lg lg:grid-cols-12">
        {/* Needs Attention Queue */}
        <section className="lg:col-span-7 rounded-lg border border-outline bg-surface-white p-gutter-lg flex flex-col gap-gutter-md">
          <div className="flex items-center justify-between border-b border-outline pb-gutter-sm">
            <h2 className="font-title text-title-lg text-on-surface">Needs Attention Queue</h2>
            <Link to="/host/proposals" className="inline-flex items-center gap-1 font-label text-label-md text-primary hover:underline">
              <span>{proposal ? "Review Staged Proposal" : "Proposals"}</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          <div className="flex flex-col gap-gutter-sm">
            {proposal && (
              <div className="rounded-lg border border-primary/40 bg-primary-container p-gutter-md flex items-center justify-between gap-gutter-md">
                <div>
                  <StatusBadge tone="primary" icon={<Clock className="w-3.5 h-3.5" />}>Pending Approval</StatusBadge>
                  <p className="mt-1 font-title text-title-sm text-on-primary-container">
                    Proposal {proposal.proposalId} ({proposal.solverStatus}, {proposal.solveMillis} ms)
                  </p>
                </div>
                <Link to="/host/proposals" className="px-3 py-2 rounded bg-primary text-on-primary font-label text-label-md">
                  Inspect Diff
                </Link>
              </div>
            )}

            {(dash.exceptions ?? []).map((ex: string, idx: number) => (
              <div key={idx} className="rounded-lg border border-error/30 bg-error-container p-gutter-md flex items-center gap-gutter-sm">
                <AlertTriangle className="w-4 h-4 text-error shrink-0" />
                <span className="font-body text-body-md text-on-error-container">{ex}</span>
              </div>
            ))}

            {!proposal && (!dash.exceptions || dash.exceptions.length === 0) && (
              <div className="rounded-lg border border-outline bg-surface p-gutter-md flex items-center gap-gutter-sm text-on-surface-variant">
                <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
                <span className="font-body text-body-md">No unresolved seating exceptions.</span>
              </div>
            )}
          </div>
        </section>

        {/* Mini Hall & Recent Activity */}
        <section className="lg:col-span-5 rounded-lg border border-outline bg-surface-white p-gutter-lg flex flex-col gap-gutter-md">
          <div className="flex items-center justify-between border-b border-outline pb-gutter-sm">
            <h2 className="font-title text-title-lg text-on-surface">Hall Snapshot</h2>
            <Link to="/host/hall" className="inline-flex items-center gap-1 font-label text-label-md text-primary hover:underline">
              <span>Interactive Floorplan</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-gutter-sm">
            {dash.tables.map((t: any) => {
              const seated = (dash.assignments ?? []).filter((a: any) => a.table === t.id && a.status === "SEATED");
              return (
                <Link
                  key={t.id}
                  to="/host/hall"
                  className="rounded border border-outline bg-surface p-gutter-sm hover:border-primary transition-colors"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-mono-sm font-semibold">{t.id}</span>
                    <span className="font-label text-[11px] text-on-surface-variant">{t.zone}</span>
                  </div>
                  <div className="mt-1 font-body text-xs text-on-surface-variant">
                    {seated.length ? `${seated.length} seated` : "Open"} · Cap {t.capacity}
                  </div>
                </Link>
              );
            })}
          </div>

          <div className="border-t border-outline pt-gutter-sm">
            <h3 className="font-label text-label-md text-on-surface-variant uppercase mb-gutter-xs">Recent Simulated Alerts</h3>
            <ul className="space-y-1.5 text-xs">
              {notifications.slice(0, 3).map((m: any) => (
                <li key={m.messageId} className="flex items-center justify-between rounded bg-surface px-2.5 py-1.5 border border-outline">
                  <span className="truncate font-medium">[{m.state}] {m.householdId} · {m.category}</span>
                  <span className="font-mono text-[11px] text-on-surface-variant ml-2 shrink-0">{formatIst(m.createdAt)}</span>
                </li>
              ))}
              {notifications.length === 0 && (
                <li className="text-on-surface-variant flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" /> No outbound notifications recorded yet.
                </li>
              )}
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
}
