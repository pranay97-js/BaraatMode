import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiFetch, formatIst } from "../api";

export default function HostPage() {
  const [weddingId, setWeddingId] = useState("demo");
  const [sessionId, setSessionId] = useState("reception");
  const [dash, setDash] = useState<any>(null);
  const [proposal, setProposal] = useState<any>(null);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [lastInviteId, setLastInviteId] = useState<string | null>(null);
  const [ackUnresolved, setAckUnresolved] = useState(false);
  const [banner, setBanner] = useState<{ kind: "info" | "error" | "stale"; text: string }>({
    kind: "info",
    text: "Ready"
  });
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [chaosResult, setChaosResult] = useState<any>(null);
  const [viewMode, setViewMode] = useState<"floorplan" | "list">("floorplan");

  const headers = { Authorization: `Bearer dev-host:${weddingId}` };

  async function refreshAll(targetWedding = weddingId, targetSession = sessionId) {
    const [d, n] = await Promise.all([
      apiFetch<any>(`/staff/weddings/${targetWedding}/dashboard?sessionId=${targetSession}`, { headers }),
      apiFetch<any>(`/host/weddings/${targetWedding}/notifications`, { headers })
    ]);
    if (d.ok) setDash(d.data);
    else setBanner({ kind: "error", text: `Dashboard ${d.status}: ${(d.data as any).message ?? "Seed demo first"}` });
    if (n.ok) setNotifications(n.data.items ?? []);
  }

  useEffect(() => {
    refreshAll().catch(() => setBanner({ kind: "error", text: "API unreachable on :8000" }));
  }, [weddingId, sessionId]);

  async function seedOrReset(reset: boolean) {
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/seed`, {
      method: "POST",
      headers,
      body: JSON.stringify({ reset })
    });
    if (res.ok) {
      setProposal(null);
      setBanner({ kind: "info", text: `Seeded ${weddingId} (${res.data.itemCount} items)` });
      await refreshAll();
    }
  }

  async function createInvite(householdId: string) {
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/invites`, {
      method: "POST",
      headers,
      body: JSON.stringify({ householdId })
    });
    if (res.ok) {
      setInviteUrl(res.data.shareUrl);
      setLastInviteId(res.data.inviteId);
      setBanner({ kind: "info", text: `Invite created for ${householdId} (copy now — shown once)` });
      await refreshAll();
    }
  }

  async function revokeLastInvite() {
    if (!lastInviteId) return;
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/invites/${lastInviteId}`, {
      method: "DELETE",
      headers
    });
    if (res.ok) {
      setInviteUrl(null);
      setBanner({ kind: "info", text: `Invite ${lastInviteId} revoked immediately` });
    }
  }

  async function triggerReplay(fixtureEventId: string) {
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/replay`, {
      method: "POST",
      headers,
      body: JSON.stringify({ fixtureEventId, sessionId })
    });
    if (res.ok) {
      setBanner({
        kind: "info",
        text: `Replay ${fixtureEventId}: applied=${res.data.applied}, dedup=${res.data.deduplicated}, sharedRev=${res.data.sharedInputRevision}`
      });
      await refreshAll();
    } else {
      setBanner({ kind: "error", text: (res.data as any).message ?? "Replay failed" });
    }
  }

  async function generateProposal() {
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/proposals`, {
      method: "POST",
      headers,
      body: JSON.stringify({ sessionId })
    });
    if (res.ok) {
      setProposal(res.data);
      setAckUnresolved(false);
      setBanner({
        kind: "info",
        text: `Staged ${res.data.proposalId} (${res.data.solverStatus}, ${res.data.solveMillis} ms)`
      });
    } else {
      setBanner({ kind: "error", text: (res.data as any).message ?? "Solver could not produce a valid plan" });
    }
  }

  async function publishProposal() {
    if (!proposal) return;
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/proposals/${proposal.proposalId}/publish`, {
      method: "POST",
      headers,
      body: JSON.stringify({ sessionId, acknowledgeUnresolved: ackUnresolved })
    });
    if (res.status === 409) {
      setBanner({
        kind: "stale",
        text: "HTTP 409 Stale Proposal: gate check-in or RSVP changed revisions. Active plan preserved — refresh & regenerate."
      });
      await refreshAll();
      return;
    }
    if (!res.ok) {
      setBanner({ kind: "error", text: (res.data as any).message ?? "Publish failed" });
      return;
    }
    setProposal(null);
    setBanner({ kind: "info", text: `Published ${res.data.proposalId} cleanly` });
    await refreshAll();
  }

  async function toggleTable(table: any, field: "reserve" | "W2") {
    const body: any = { sessionId };
    if (field === "reserve") body.reserve = !table.reserve;
    else body.perWaveReadiness = { W2: !table.perWaveReadiness?.W2 };
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/tables/${table.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify(body)
    });
    if (res.ok) {
      setBanner({ kind: "info", text: `Updated ${table.id} (sessionRev=${res.data.sessionInputRevision})` });
      await refreshAll();
    }
  }

  async function injectFailedNotification() {
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/notifications/smoke`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        eventId: `fail-sim-${Date.now()}`,
        householdId: "H1",
        category: "TRAVEL_DISRUPTION",
        severity: "warning",
        simulateFailure: true
      })
    });
    if (res.ok) {
      setBanner({ kind: "info", text: `Injected FAILED notification ${res.data.messageId}` });
      await refreshAll();
    }
  }

  async function retryNotification(messageId: string) {
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/notifications/${messageId}/retry`, {
      method: "POST",
      headers
    });
    if (res.ok) {
      setBanner({ kind: "info", text: `Retried ${messageId} -> ${res.data.state} (attempt ${res.data.attemptNumber})` });
      await refreshAll();
    }
  }

  async function previewNotification() {
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/notifications/preview`, {
      method: "POST",
      headers,
      body: JSON.stringify({ householdId: "H1", category: "DINNER_WAVE_REASSIGNMENT" })
    });
    if (res.ok) setPreviewText(res.data.redactedPreview);
  }

  async function runChaos(scenarioId: string) {
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/chaos`, {
      method: "POST",
      headers,
      body: JSON.stringify({ scenarioId })
    });
    if (res.ok) setChaosResult(res.data);
  }

  const prevAssignMap = new Map<string, any>((dash?.assignments ?? []).map((a: any) => [a.clusterId, a]));

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 text-[#1E1B18]">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-300 pb-4">
        <div>
          <Link to="/" className="text-sm text-[#7A1F2B] hover:underline">&larr; Home</Link>
          <h1 className="text-2xl font-bold">Host Command Center</h1>
          <p className="text-xs text-stone-600">Synthetic Demo Data • Asia/Kolkata (IST) • External Messaging Disabled</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs font-medium">
            Wedding:
            <select
              aria-label="Wedding fixture"
              value={weddingId}
              onChange={(e) => setWeddingId(e.target.value)}
              className="ml-1 rounded border border-stone-300 bg-white px-2 py-1 text-sm"
            >
              <option value="demo">demo (main)</option>
              <option value="demo-2215">demo-2215</option>
              <option value="demo-2245">demo-2245</option>
            </select>
          </label>
          <label className="text-xs font-medium">
            Session:
            <select
              aria-label="Session"
              value={sessionId}
              onChange={(e) => setSessionId(e.target.value)}
              className="ml-1 rounded border border-stone-300 bg-white px-2 py-1 text-sm"
            >
              <option value="reception">Reception Dinner</option>
              <option value="brunch_preview">Farewell Brunch (Isolated)</option>
            </select>
          </label>
          <button onClick={() => seedOrReset(false)} className="rounded bg-[#7A1F2B] px-3 py-1.5 text-sm font-medium text-white">
            Seed
          </button>
          <button onClick={() => seedOrReset(true)} className="rounded border border-stone-400 bg-white px-3 py-1.5 text-sm font-medium">
            Reset
          </button>
        </div>
      </header>

      <div
        role="status"
        className={`mt-4 rounded border px-4 py-2.5 text-sm font-medium ${
          banner.kind === "stale"
            ? "border-amber-500 bg-amber-50 text-amber-950"
            : banner.kind === "error"
            ? "border-red-400 bg-red-50 text-red-900"
            : "border-stone-300 bg-white text-stone-800"
        }`}
      >
        {banner.text}
      </div>

      {dash && (
        <>
          <section className="mt-5 grid gap-3 sm:grid-cols-4">
            <div className="rounded border border-stone-200 bg-white p-4">
              <div className="text-xs uppercase text-stone-500">Confirmed Plates (1/guest)</div>
              <div className="mt-1 text-2xl font-bold">{dash.counts.confirmedPlates}</div>
            </div>
            <div className="rounded border border-stone-200 bg-white p-4">
              <div className="text-xs uppercase text-stone-500">Seated / Checked-In</div>
              <div className="mt-1 text-2xl font-bold">{dash.counts.seatedGuests} / {dash.counts.checkedInGuests}</div>
            </div>
            <div className="rounded border border-stone-200 bg-white p-4">
              <div className="text-xs uppercase text-stone-500">Unresolved Clusters</div>
              <div className="mt-1 text-2xl font-bold">{dash.counts.unresolvedCount}</div>
            </div>
            <div className="rounded border border-stone-200 bg-white p-4">
              <div className="text-xs uppercase text-stone-500">Revisions (Shared / Session)</div>
              <div className="mt-1 text-lg font-semibold">
                {dash.sharedInputRevision} / {dash.sessionInputRevision} • Plan {dash.activePlanId ?? "None"}
              </div>
            </div>
          </section>

          <section className="mt-6 flex flex-wrap gap-2">
            <button onClick={generateProposal} className="rounded bg-[#7A1F2B] px-4 py-2 text-sm font-medium text-white">
              Generate Proposal
            </button>
            <button onClick={() => triggerReplay("late-train-2215")} className="rounded border border-stone-300 bg-white px-3 py-2 text-sm">
              Replay Fog (22:15 Conflict)
            </button>
            <button onClick={() => triggerReplay("late-train-2245")} className="rounded border border-stone-300 bg-white px-3 py-2 text-sm">
              Replay Fog (22:45 Alternate)
            </button>
            <button onClick={() => triggerReplay("stale-telemetry-90m")} className="rounded border border-stone-300 bg-white px-3 py-2 text-sm">
              Replay Stale 90m
            </button>
            <button onClick={() => createInvite("H1")} className="rounded border border-stone-300 bg-white px-3 py-2 text-sm">
              Create H1 Invite
            </button>
            {lastInviteId && (
              <button onClick={revokeLastInvite} className="rounded border border-red-300 bg-white px-3 py-2 text-sm text-red-800">
                Revoke Last Invite
              </button>
            )}
          </section>

          {inviteUrl && (
            <div className="mt-3 rounded border border-emerald-300 bg-emerald-50 p-3 text-sm">
              <span className="font-semibold">Copyable Guest Link (shown once): </span>
              <code className="break-all rounded bg-white px-2 py-0.5">{inviteUrl}</code>
            </div>
          )}

          {dash.railStatus && (
            <div className="mt-3 rounded border border-stone-200 bg-white p-3 text-xs text-stone-700">
              <span className="font-semibold">Rail ({dash.railStatus.serviceId}):</span> {dash.railStatus.status} •{" "}
              {dash.railStatus.source} • Observed {formatIst(dash.railStatus.observedAt)} • Validity {dash.railStatus.validity}
            </div>
          )}

          {proposal && (
            <section className="mt-6 rounded-lg border-2 border-[#7A1F2B] bg-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-bold">
                  Before/After Proposal Preview: {proposal.proposalId} ({proposal.solverStatus}, {proposal.solveMillis} ms)
                </h2>
                <div className="flex gap-2">
                  <button onClick={publishProposal} className="rounded bg-[#7A1F2B] px-4 py-1.5 text-sm font-medium text-white">
                    Approve &amp; Publish
                  </button>
                  <button onClick={() => setProposal(null)} className="rounded border border-stone-300 px-3 py-1.5 text-sm">
                    Discard
                  </button>
                </div>
              </div>
              {proposal.validatorOutput?.lockedExceptions?.length > 0 && (
                <p className="mt-2 text-sm font-medium text-amber-800">
                  Locked Exceptions: {proposal.validatorOutput.lockedExceptions.join("; ")}
                </p>
              )}
              {proposal.assignments.some((a: any) => a.status === "UNRESOLVED") && (
                <label className="mt-2 flex items-center gap-2 text-sm text-amber-900">
                  <input type="checkbox" checked={ackUnresolved} onChange={(e) => setAckUnresolved(e.target.checked)} />
                  Acknowledge unresolved groups before publishing partial plan
                </label>
              )}
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b text-stone-500">
                      <th className="py-1.5">Cluster</th>
                      <th>Before</th>
                      <th>Proposed</th>
                      <th>Status / Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {proposal.assignments.map((a: any) => {
                      const prev = prevAssignMap.get(a.clusterId);
                      return (
                        <tr key={a.clusterId} className="border-b border-stone-100">
                          <td className="py-1.5 font-medium">{a.clusterId} ({a.householdId})</td>
                          <td>{prev?.table ? `${prev.wave} / ${prev.table}` : "Unassigned"}</td>
                          <td className="font-semibold">{a.table ? `${a.wave} / ${a.table}` : "—"}</td>
                          <td>{a.status}{a.reason ? ` — ${a.reason}` : ""}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="mt-6">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">Hall Floorplan &amp; Tables</h2>
              <button
                onClick={() => setViewMode(viewMode === "floorplan" ? "list" : "floorplan")}
                className="rounded border border-stone-300 bg-white px-3 py-1 text-xs font-medium"
              >
                Switch to {viewMode === "floorplan" ? "Keyboard List" : "Floorplan Grid"}
              </button>
            </div>
            <div className={viewMode === "floorplan" ? "mt-3 grid gap-3 sm:grid-cols-3" : "mt-3 space-y-2"}>
              {dash.tables.map((t: any) => {
                const seated = (dash.assignments ?? []).filter((a: any) => a.table === t.id && a.status === "SEATED");
                return (
                  <div key={t.id} className="rounded border border-stone-200 bg-white p-4">
                    <div className="flex items-center justify-between">
                      <span className="font-bold">{t.id} ({t.zone})</span>
                      <span className="text-xs text-stone-600">Cap {t.capacity} • WC {t.accessiblePositions}</span>
                    </div>
                    <div className="mt-1 text-xs text-stone-600">
                      Reserve: {t.reserve ? "LOCKED" : "OPEN"} • W2 Ready: {t.perWaveReadiness?.W2 ? "Yes" : "No"}
                    </div>
                    <div className="mt-2 text-xs font-medium text-[#7A1F2B]">
                      {seated.length ? seated.map((s: any) => `${s.clusterId} (${s.wave})`).join(", ") : "Empty"}
                    </div>
                    <div className="mt-3 flex gap-2">
                      <button onClick={() => toggleTable(t, "reserve")} className="rounded border border-stone-300 px-2 py-1 text-xs">
                        {t.reserve ? "Release Reserve" : "Lock Reserve"}
                      </button>
                      <button onClick={() => toggleTable(t, "W2")} className="rounded border border-stone-300 px-2 py-1 text-xs">
                        Toggle W2 Ready
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="mt-8 grid gap-6 md:grid-cols-2">
            <div className="rounded-lg border border-stone-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold">Notification Simulator Console</h2>
                <div className="flex gap-2">
                  <button onClick={previewNotification} className="rounded border border-stone-300 px-2.5 py-1 text-xs">
                    Preview
                  </button>
                  <button onClick={injectFailedNotification} className="rounded bg-amber-700 px-2.5 py-1 text-xs text-white">
                    Inject Fail
                  </button>
                </div>
              </div>
              {previewText && <p className="mt-2 rounded bg-stone-100 p-2 text-xs">{previewText}</p>}
              <ul className="mt-3 max-h-60 space-y-2 overflow-y-auto text-xs">
                {notifications.map((m: any) => (
                  <li key={m.messageId} className="flex items-center justify-between rounded border border-stone-100 p-2">
                    <div>
                      <span className="font-semibold">[{m.severity}] {m.category}</span> • {m.householdId} •{" "}
                      <span className="font-medium">{m.state}</span> (attempt {m.attemptNumber})
                      <div className="text-stone-600">{m.redactedPreview}</div>
                    </div>
                    {m.state === "FAILED" && (
                      <button onClick={() => retryNotification(m.messageId)} className="rounded bg-[#7A1F2B] px-2 py-1 text-white">
                        Retry
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-lg border border-stone-200 bg-white p-5">
              <h2 className="text-lg font-bold">Isolated Chaos Scenarios</h2>
              <div className="mt-3 flex flex-wrap gap-2">
                {["late-train-2215", "late-train-2245", "stale-telemetry-90m", "no-feasible-seats", "gate-checkin-collision"].map((id) => (
                  <button key={id} onClick={() => runChaos(id)} className="rounded border border-stone-300 px-2.5 py-1 text-xs">
                    {id}
                  </button>
                ))}
              </div>
              {chaosResult && (
                <pre className="mt-3 max-h-48 overflow-auto rounded bg-stone-100 p-2 text-[11px]">
                  {JSON.stringify(chaosResult, null, 2)}
                </pre>
              )}
            </div>
          </section>
        </>
      )}
    </main>
  );
}
