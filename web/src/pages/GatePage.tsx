import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Accessibility,
  CheckCircle2,
  Flame,
  RefreshCw,
  Search,
  ShieldCheck,
  UserPlus,
  Users,
  WifiOff,
} from "lucide-react";
import { apiFetch } from "../api";
import { BaraatArchMark } from "../components/brand/BaraatBrand";
import { Button, StatusBadge } from "../components/ui/Primitives";
import { formatIstTime, getStaffAuthHeaders } from "../lib/format";

export default function GatePage() {
  const [dash, setDash] = useState<any>(null);
  const [query, setQuery] = useState("");
  const [filterTab, setFilterTab] = useState<"EXPECTED" | "CHECKED_IN" | "ALL">("EXPECTED");
  const [walkinName, setWalkinName] = useState("Gate Walk-In Party");
  const [walkinSize, setWalkinSize] = useState(4);
  const [walkinWheelchairs, setWalkinWheelchairs] = useState(0);
  const [walkinHeated, setWalkinHeated] = useState(false);
  const [status, setStatus] = useState("Ready");
  const [offlineRetry, setOfflineRetry] = useState(false);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [lastWalkInRequestId, setLastWalkInRequestId] = useState<string | null>(null);

  const headers = getStaffAuthHeaders("demo", "usher");

  async function load() {
    if (!headers) {
      setStatus("Cognito PKCE staff sign-in required before using Gate Check-In.");
      return;
    }
    try {
      const res = await apiFetch<any>("/staff/weddings/demo/dashboard?sessionId=reception", { headers });
      if (res.ok) {
        setDash(res.data);
        setOfflineRetry(false);
      } else {
        setStatus("Seed demo wedding in Host Command Center first");
      }
    } catch {
      setOfflineRetry(true);
      setStatus("Network unreachable — queued actions can retry safely with idempotent requestId");
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function checkInHousehold(householdId: string, existingRequestId?: string) {
    if (!headers) {
      setStatus("Sign in required.");
      return;
    }
    const reqId = existingRequestId ?? `gate-hh-${householdId}-${Date.now()}`;
    setSubmittingId(householdId);
    try {
      const res = await apiFetch<any>("/staff/weddings/demo/checkins", {
        method: "POST",
        headers,
        body: JSON.stringify({
          requestId: reqId,
          sessionId: "reception",
          mode: "HOUSEHOLD",
          householdId,
        }),
      });
      if (res.ok) {
        setOfflineRetry(false);
        setStatus(
          res.data.deduped
            ? `Idempotent replay accepted for ${householdId} (no duplicate arrival created)`
            : `Checked in ${householdId} (sessionRev=${res.data.sessionInputRevision})`
        );
        await load();
      } else {
        setStatus((res.data as any).message ?? `Check-in failed for ${householdId}`);
      }
    } catch {
      setOfflineRetry(true);
      setStatus(`Network error checking in ${householdId} — safe to retry`);
    } finally {
      setSubmittingId(null);
    }
  }

  async function registerWalkIn(e: React.FormEvent, retryId?: string) {
    e.preventDefault();
    if (!headers) {
      setStatus("Sign in required.");
      return;
    }
    const reqId = retryId ?? `gate-walkin-${Date.now()}`;
    setLastWalkInRequestId(reqId);
    setSubmittingId("WALK_IN");
    try {
      const res = await apiFetch<any>("/staff/weddings/demo/checkins", {
        method: "POST",
        headers,
        body: JSON.stringify({
          requestId: reqId,
          sessionId: "reception",
          mode: "WALK_IN",
          displayLabel: walkinName,
          groupSize: walkinSize,
          wheelchairs: walkinWheelchairs,
          requiresHeated: walkinHeated,
        }),
      });
      if (res.ok) {
        setOfflineRetry(false);
        setLastWalkInRequestId(null);
        setStatus(`Walk-in ${res.data.householdId} logged pending buffer seating (sessionRev=${res.data.sessionInputRevision})`);
        await load();
      } else {
        setStatus((res.data as any).message ?? "Walk-in failed");
      }
    } catch {
      setOfflineRetry(true);
      setStatus("Network interrupted — tap Retry Walk-In to safely replay same requestId");
    } finally {
      setSubmittingId(null);
    }
  }

  const assignmentByHousehold = useMemo(() => {
    const map: Record<string, any> = {};
    for (const a of dash?.assignments ?? []) {
      map[a.householdId] = a;
    }
    return map;
  }, [dash]);

  const checkedInIds = useMemo(
    () => new Set((dash?.checkins ?? []).map((c: any) => c.householdId)),
    [dash]
  );

  const households = useMemo(() => {
    const list = dash?.households ?? [];
    const q = query.trim().toLowerCase();
    return list.filter((h: any) => {
      const isChecked = checkedInIds.has(h.householdId);
      if (filterTab === "EXPECTED" && isChecked) return false;
      if (filterTab === "CHECKED_IN" && !isChecked) return false;
      if (!q) return true;
      return (
        h.displayLabel.toLowerCase().includes(q) ||
        h.householdId.toLowerCase().includes(q)
      );
    });
  }, [dash, query, filterTab, checkedInIds]);

  return (
    <div className="min-h-screen bg-ivory text-ink">
      {/* Usher Topbar */}
      <header className="sticky top-0 z-30 border-b border-warm-border bg-burgundy text-ivory">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <BaraatArchMark className="h-8 w-8" />
            <div>
              <h1 className="font-display text-xl font-semibold leading-none">Gate Usher Check-In</h1>
              <p className="mt-1 flex items-center gap-1.5 text-caption text-ivory/80">
                <ShieldCheck className="h-3.5 w-3.5 text-brass-light" />
                Role-isolated Usher view • Host conflict reasons hidden
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to="/"
              className="inline-flex min-h-[44px] items-center rounded-control border border-white/20 px-3 text-xs font-medium text-ivory hover:bg-white/10"
            >
              Exit Gate
            </Link>
            <button
              type="button"
              onClick={() => load()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-control bg-brass px-3.5 text-xs font-semibold text-white hover:bg-brass-light"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Sync
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-5 px-4 py-6">
        {/* Status + Metrics Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-warm-border bg-white p-4 shadow-card">
          <div className="flex items-center gap-2.5 text-xs">
            {offlineRetry ? (
              <WifiOff className="h-4 w-4 text-error" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-success" />
            )}
            <span className="font-medium text-ink">{status}</span>
          </div>
          {dash && (
            <div className="flex flex-wrap items-center gap-3 font-mono text-xs">
              <span className="rounded bg-parchment px-2.5 py-1">
                Checked In: <strong>{dash.counts.checkedInGuests}</strong> / {dash.counts.confirmedPlates}
              </span>
              <span className="rounded bg-parchment px-2.5 py-1">
                sessionRev <strong>{dash.sessionInputRevision}</strong>
              </span>
            </div>
          )}
        </div>

        {/* Walk-In Registration Card */}
        <form onSubmit={(e) => registerWalkIn(e)} className="rounded-card border border-warm-border bg-white p-5 shadow-card">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-display text-xl font-semibold text-burgundy">
              <UserPlus className="h-5 w-5" /> Register +N Walk-In Party
            </h2>
            <span className="text-caption text-secondary">48px touch targets • Idempotent requestId</span>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-4">
            <label className="block text-xs font-medium text-secondary sm:col-span-2">
              Party Name / Host Reference
              <input
                value={walkinName}
                onChange={(e) => setWalkinName(e.target.value)}
                required
                className="mt-1 min-h-[48px] w-full rounded-control border border-warm-border bg-white px-3 text-sm text-ink"
              />
            </label>
            <label className="block text-xs font-medium text-secondary">
              Group Size (+N)
              <input
                type="number"
                min={1}
                max={20}
                value={walkinSize}
                onChange={(e) => setWalkinSize(Math.max(1, Number(e.target.value)))}
                className="mt-1 min-h-[48px] w-full rounded-control border border-warm-border bg-white px-3 font-mono text-sm text-ink"
              />
            </label>
            <label className="block text-xs font-medium text-secondary">
              Wheelchairs
              <input
                type="number"
                min={0}
                max={10}
                value={walkinWheelchairs}
                onChange={(e) => setWalkinWheelchairs(Math.max(0, Number(e.target.value)))}
                className="mt-1 min-h-[48px] w-full rounded-control border border-warm-border bg-white px-3 font-mono text-sm text-ink"
              />
            </label>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <label className="flex min-h-[48px] cursor-pointer items-center gap-2 text-xs font-medium text-ink">
              <input
                type="checkbox"
                checked={walkinHeated}
                onChange={(e) => setWalkinHeated(e.target.checked)}
                className="h-4 w-4 accent-burgundy"
              />
              <Flame className="h-4 w-4 text-marigold" /> Needs Heated Table
            </label>
            <div className="flex gap-2">
              {lastWalkInRequestId && (
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-[48px]"
                  onClick={() => registerWalkIn({ preventDefault: () => {} } as any, lastWalkInRequestId)}
                >
                  Retry Same RequestId
                </Button>
              )}
              <Button type="submit" disabled={submittingId === "WALK_IN"} className="min-h-[48px] px-6">
                {submittingId === "WALK_IN" ? "Logging..." : "Log Walk-In"}
              </Button>
            </div>
          </div>
        </form>

        {/* Household Search & Tabs */}
        <div className="rounded-card border border-warm-border bg-white p-5 shadow-card">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-secondary" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search household name or ID..."
                className="min-h-[48px] w-full rounded-control border border-warm-border bg-parchment/50 pl-9 pr-3 text-sm text-ink"
              />
            </div>
            <div className="flex gap-1.5">
              {(["EXPECTED", "CHECKED_IN", "ALL"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setFilterTab(t)}
                  className={`min-h-[48px] rounded-control px-3.5 text-xs font-semibold ${
                    filterTab === t
                      ? "bg-burgundy text-white"
                      : "border border-warm-border bg-white text-secondary hover:bg-parchment"
                  }`}
                >
                  {t === "EXPECTED" ? "Expected" : t === "CHECKED_IN" ? "Checked In" : "All"}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {households.map((h: any) => {
              const checked = checkedInIds.has(h.householdId);
              const assign = assignmentByHousehold[h.householdId];
              const wheelchairs = (h.seatingClusters ?? []).reduce((s: number, c: any) => s + (c.wheelchairs ?? 0), 0);
              return (
                <div
                  key={h.householdId}
                  className={`flex flex-col justify-between gap-3 rounded-card border p-4 ${
                    checked ? "border-success/30 bg-success-bg/30" : "border-warm-border bg-white"
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-ink">{h.displayLabel}</p>
                        <p className="font-mono text-caption text-secondary">{h.householdId}</p>
                      </div>
                      <StatusBadge tone={checked ? "success" : "neutral"}>
                        {checked ? "ARRIVED" : `${h.groupSize} guests`}
                      </StatusBadge>
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-secondary">
                      <span className="inline-flex items-center gap-1">
                        <Users className="h-3.5 w-3.5" /> {h.groupSize}
                      </span>
                      {wheelchairs > 0 && (
                        <span className="inline-flex items-center gap-1 text-info">
                          <Accessibility className="h-3.5 w-3.5" /> {wheelchairs} WC
                        </span>
                      )}
                      {assign && (
                        <span className="rounded bg-parchment px-2 py-0.5 font-mono font-semibold text-ink">
                          {assign.waveId} • {assign.tableId}
                        </span>
                      )}
                    </div>
                  </div>

                  <Button
                    type="button"
                    variant={checked ? "secondary" : "primary"}
                    disabled={submittingId === h.householdId}
                    onClick={() => checkInHousehold(h.householdId)}
                    className="min-h-[48px] w-full"
                  >
                    {checked ? "Already Checked In (Tap to Verify)" : `Check In ${h.displayLabel}`}
                  </Button>
                </div>
              );
            })}
            {households.length === 0 && (
              <p className="col-span-full py-8 text-center text-sm text-secondary">
                No households match this filter.
              </p>
            )}
          </div>
        </div>

        {/* Recent Check-In Audit Log */}
        {dash?.checkins?.length > 0 && (
          <section className="rounded-card border border-warm-border bg-white p-5 shadow-card">
            <h3 className="text-sm font-semibold text-ink">Recent Gate Arrivals</h3>
            <div className="mt-3 space-y-2">
              {dash.checkins.slice(0, 6).map((c: any) => (
                <div key={c.requestId} className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-warm-border bg-parchment/40 px-3 py-2 text-xs">
                  <span className="font-semibold text-ink">{c.displayLabel ?? c.householdId}</span>
                  <span className="font-mono text-secondary">
                    {c.mode} • {c.groupSize} guests • {formatIstTime(c.checkedInAt)} IST
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
