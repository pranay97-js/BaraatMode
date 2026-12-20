import { useMemo, useState } from "react";
import { BellRing, Clock3, MailWarning, RefreshCw, Send, ShieldAlert } from "lucide-react";
import { apiFetch, formatIst } from "../api";
import { Button, StatusBadge } from "../components/ui/Primitives";
import { useHostData } from "../context/HostDataContext";
import { getStaffAuthHeaders } from "../lib/format";

const CATEGORIES = [
  "WEDDING_INVITATION",
  "RSVP_CONFIRMATION",
  "TRAVEL_DISRUPTION",
  "DINNER_WAVE_REASSIGNMENT",
  "TABLE_ASSIGNMENT",
  "DEPARTURE_REMINDER",
  "RETURN_DISRUPTION",
  "CANCELLATION_INTERVENTION",
] as const;

export default function NotificationsPage() {
  const { dash, notifications, weddingId, refreshAll, setBanner } = useHostData();
  const headers = getStaffAuthHeaders(weddingId, "host") ?? {};
  const [filterCat, setFilterCat] = useState<string>("ALL");
  const [filterStatus, setFilterStatus] = useState<string>("ALL");
  const [selectedHousehold, setSelectedHousehold] = useState<string>("HH-VERMA");
  const [selectedCategory, setSelectedCategory] = useState<string>("TABLE_ASSIGNMENT");
  const [previewData, setPreviewData] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  const filtered = useMemo(() => {
    return notifications.filter((n) => {
      if (filterCat !== "ALL" && n.category !== filterCat) return false;
      if (filterStatus !== "ALL" && n.state !== filterStatus) return false;
      return true;
    });
  }, [notifications, filterCat, filterStatus]);

  async function previewNotification() {
    setBusy(true);
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/notifications/preview`, {
      method: "POST",
      headers,
      body: JSON.stringify({ householdId: selectedHousehold, category: selectedCategory }),
    });
    setBusy(false);
    if (res.ok) setPreviewData(res.data);
  }

  async function triggerSmoke(simulateFailure: boolean) {
    setBusy(true);
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/notifications/smoke`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        eventId: `smoke-${Date.now()}`,
        householdId: selectedHousehold,
        category: selectedCategory,
        severity: simulateFailure ? "CRITICAL" : "INFO",
        simulateFailure,
      }),
    });
    setBusy(false);
    if (res.ok) {
      setBanner({
        kind: simulateFailure ? "stale" : "success",
        text: `Notification ${res.data.state}: ${res.data.messageId}${res.data.suppressionReason ? ` (${res.data.suppressionReason})` : ""}`,
      });
      await refreshAll();
    }
  }

  async function retryMessage(messageId: string) {
    setBusy(true);
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/notifications/${messageId}/retry`, {
      method: "POST",
      headers,
    });
    setBusy(false);
    if (res.ok) {
      setBanner({ kind: "success", text: `Retried ${messageId} under same messageId -> ${res.data.state}` });
      await refreshAll();
    }
  }

  const households = dash?.households ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-semibold text-ink">Notification Ledger &amp; Simulator</h1>
          <p className="text-sm text-secondary">
            90-minute cooldown suppression, redacted previews, and single-messageId retry tracking.
          </p>
        </div>
        <div className="rounded-pill border border-brass/40 bg-brass/10 px-3.5 py-1.5 text-xs font-semibold text-brass">
          Simulation mode · No external messages sent
        </div>
      </div>

      {/* Preview & Smoke Console */}
      <section className="grid gap-5 lg:grid-cols-12">
        <div className="rounded-card border border-warm-border bg-white p-5 shadow-card lg:col-span-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Send className="h-4 w-4 text-burgundy" /> Simulator Controls
          </h2>
          <div className="mt-4 space-y-3">
            <label className="block text-xs font-medium text-secondary">
              Target Household
              <select
                value={selectedHousehold}
                onChange={(e) => setSelectedHousehold(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-control border border-warm-border bg-white px-3 text-sm text-ink"
              >
                {(households.length ? households : [{ householdId: "HH-VERMA", displayLabel: "Verma Household" }]).map((h: any) => (
                  <option key={h.householdId} value={h.householdId}>
                    {h.displayLabel} ({h.householdId})
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-medium text-secondary">
              Notification Category
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-control border border-warm-border bg-white px-3 font-mono text-xs text-ink"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button variant="secondary" disabled={busy} onClick={previewNotification}>
                Preview Redacted
              </Button>
              <Button disabled={busy} onClick={() => triggerSmoke(false)}>
                Send Simulated
              </Button>
              <Button variant="danger" disabled={busy} onClick={() => triggerSmoke(true)}>
                <MailWarning className="h-4 w-4" /> Inject Failure
              </Button>
            </div>
          </div>

          {previewData && (
            <div className="mt-4 rounded-control border border-warm-border bg-parchment/70 p-3.5 text-xs">
              <p className="font-mono text-caption font-semibold text-burgundy">
                Redacted Preview • {previewData.channel ?? "SIMULATOR"}
              </p>
              <p className="mt-1 text-ink">{previewData.previewText}</p>
            </div>
          )}
        </div>

        {/* Ledger Table */}
        <div className="rounded-card border border-warm-border bg-white p-5 shadow-card lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-warm-border pb-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
              <BellRing className="h-4 w-4 text-burgundy" /> Ledger Entries ({filtered.length})
            </h2>
            <div className="flex flex-wrap gap-2">
              <select
                value={filterCat}
                onChange={(e) => setFilterCat(e.target.value)}
                className="min-h-[36px] rounded-control border border-warm-border bg-parchment px-2.5 text-xs"
              >
                <option value="ALL">All Categories</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="min-h-[36px] rounded-control border border-warm-border bg-parchment px-2.5 text-xs"
              >
                <option value="ALL">All Statuses</option>
                <option value="SIMULATED">SIMULATED</option>
                <option value="SUPPRESSED">SUPPRESSED</option>
                <option value="FAILED">FAILED</option>
              </select>
            </div>
          </div>

          <div className="mt-3 space-y-2.5">
            {filtered.length === 0 ? (
              <div className="py-10 text-center text-xs text-secondary">
                No ledger items match the current filter. Trigger a preview/smoke send or run a Chaos scenario.
              </div>
            ) : (
              filtered.map((n) => (
                <div key={n.messageId} className="rounded-control border border-warm-border bg-parchment/40 p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge
                        tone={
                          n.state === "FAILED"
                            ? "error"
                            : n.state === "SUPPRESSED"
                              ? "warning"
                              : "success"
                        }
                      >
                        {n.state}
                      </StatusBadge>
                      <span className="font-mono font-semibold text-ink">{n.category}</span>
                      <span className="font-mono text-secondary">{n.householdId}</span>
                    </div>
                    <span className="font-mono text-caption text-secondary">
                      attempts: {n.attempts ?? 1} • {formatIst(n.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1.5 text-ink">{n.previewText}</p>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-caption text-secondary">
                      <span className="font-mono">{n.messageId}</span>
                      {n.suppressionReason && (
                        <span className="inline-flex items-center gap-1 rounded bg-warning-bg px-2 py-0.5 font-semibold text-warning">
                          <Clock3 className="h-3 w-3" /> {n.suppressionReason}
                        </span>
                      )}
                      {n.escalationFlag && (
                        <span className="inline-flex items-center gap-1 rounded bg-error-bg px-2 py-0.5 font-semibold text-error">
                          <ShieldAlert className="h-3 w-3" /> Escalated to Host
                        </span>
                      )}
                    </div>
                    {n.state === "FAILED" && (
                      <Button variant="secondary" className="min-h-[36px] px-3 text-xs" disabled={busy} onClick={() => retryMessage(n.messageId)}>
                        <RefreshCw className="h-3.5 w-3.5" /> Retry Same ID
                      </Button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
