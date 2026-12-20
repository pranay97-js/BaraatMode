import { useState } from "react";
import { AlertTriangle, CheckCircle2, GitCompare, ShieldCheck } from "lucide-react";
import { useHostData } from "../context/HostDataContext";
import { Button, StatusBadge } from "../components/ui/Primitives";
import { formatIst } from "../lib/format";

export default function ProposalsPage() {
  const { dash, proposal, setProposal, banner, generateProposal, publishProposal } = useHostData();
  const [ackUnresolved, setAckUnresolved] = useState(false);

  const prevMap = new Map<string, any>((dash?.assignments ?? []).map((a: any) => [a.clusterId, a]));

  return (
    <div className="flex flex-col gap-gutter-lg max-w-[1280px]">
      <div className="flex flex-wrap items-end justify-between gap-gutter-md">
        <div>
          <p className="font-label text-label-sm text-warning uppercase">Two-Step Governance · Independent Validation</p>
          <h1 className="font-headline text-headline-lg text-on-surface">Seating Proposals &amp; Before/After Diff</h1>
        </div>
        <Button variant="primary" onClick={generateProposal}>
          <GitCompare className="w-4 h-4" />
          Generate Candidate Proposal
        </Button>
      </div>

      {banner?.kind === "stale" && (
        <div className="rounded-lg border-2 border-error bg-error-container p-gutter-lg flex flex-wrap items-center justify-between gap-gutter-md">
          <div>
            <p className="font-label text-label-sm text-on-error-container uppercase">HTTP 409 · Stale Proposal Diagnostics</p>
            <h2 className="font-headline text-headline-md text-on-error-container">
              A concurrent gate check-in or RSVP edit won the revision race.
            </h2>
            <p className="font-body text-body-md text-on-error-container mt-1">
              Active published plan ({dash?.activePlanId ?? "None"}) and gate check-ins were preserved. Regenerate a fresh proposal against current revisions.
            </p>
          </div>
          <Button variant="primary" onClick={generateProposal}>
            Regenerate Fresh Proposal
          </Button>
        </div>
      )}

      {!proposal ? (
        <div className="rounded-lg border border-outline bg-surface-white p-gutter-xl text-center">
          <h2 className="font-headline text-headline-md text-on-surface">No Staged Proposal</h2>
          <p className="mt-1 font-body text-body-md text-on-surface-variant">
            Active Plan: <span className="font-mono">{dash?.activePlanId ?? "None"}</span> · Shared Rev{" "}
            <span className="font-mono">{dash?.sharedInputRevision ?? 0}</span> · Session Rev{" "}
            <span className="font-mono">{dash?.sessionInputRevision ?? 0}</span>
          </p>
        </div>
      ) : (
        <section className="rounded-xl border-2 border-primary bg-surface-white p-gutter-lg flex flex-col gap-gutter-md">
          <div className="flex flex-wrap items-center justify-between gap-gutter-md border-b border-outline pb-gutter-md">
            <div>
              <div className="flex flex-wrap items-center gap-gutter-sm">
                <h2 className="font-headline text-headline-md text-on-surface">Proposal {proposal.proposalId}</h2>
                <StatusBadge tone="primary">{proposal.solverStatus}</StatusBadge>
                <StatusBadge tone="info">{proposal.solveMillis} ms</StatusBadge>
                <StatusBadge tone="success" icon={<ShieldCheck className="w-3.5 h-3.5" />}>Validator Passed</StatusBadge>
              </div>
              <p className="font-mono text-mono-sm text-on-surface-variant mt-1">
                Base Plan: {proposal.basePlanId ?? "None"} · Valid Until: {formatIst(proposal.validUntil)} · SharedRev {proposal.baseSharedRevision} / SessRev {proposal.baseSessionRevision}
              </p>
            </div>
            <div className="flex gap-gutter-sm">
              <Button variant="primary" onClick={() => publishProposal(ackUnresolved)}>
                <CheckCircle2 className="w-4 h-4" />
                Approve &amp; Publish
              </Button>
              <Button variant="secondary" onClick={() => setProposal(null)}>
                Discard
              </Button>
            </div>
          </div>

          {proposal.validatorOutput?.lockedExceptions?.length > 0 && (
            <div className="rounded border border-warning/40 bg-warning-container p-gutter-md text-body-md text-on-warning-container flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Locked Exceptions: {proposal.validatorOutput.lockedExceptions.join("; ")}</span>
            </div>
          )}

          {proposal.assignments.some((a: any) => a.status === "UNRESOLVED") && (
            <label className="flex items-center gap-2 rounded border border-warning/40 bg-warning-container/60 p-gutter-sm text-body-md text-on-warning-container">
              <input type="checkbox" checked={ackUnresolved} onChange={(e) => setAckUnresolved(e.target.checked)} />
              Acknowledge unresolved households before publishing partial plan
            </label>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-body-md">
              <thead>
                <tr className="border-b border-outline font-label text-label-sm text-on-surface-variant uppercase">
                  <th className="py-2 pr-4">Cluster / Household</th>
                  <th className="py-2 pr-4">Before (Active)</th>
                  <th className="py-2 pr-4">Proposed</th>
                  <th className="py-2">Outcome / Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline">
                {proposal.assignments.map((a: any) => {
                  const prev = prevMap.get(a.clusterId);
                  const moved = prev && (prev.wave !== a.wave || prev.table !== a.table);
                  return (
                    <tr key={a.clusterId} className={moved ? "bg-warning-container/25" : ""}>
                      <td className="py-2.5 pr-4 font-mono text-mono-sm font-semibold">
                        {a.clusterId} ({a.householdId})
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs text-on-surface-variant">
                        {prev?.table ? `${prev.wave} · ${prev.table}` : "Unassigned"}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs font-semibold text-primary">
                        {a.table ? `${a.wave} · ${a.table}` : "—"}
                      </td>
                      <td className="py-2.5 text-xs">
                        <StatusBadge tone={a.status === "SEATED" ? "success" : "error"}>{a.status}</StatusBadge>
                        {a.reason && <span className="ml-2 text-on-error-container">{a.reason}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
