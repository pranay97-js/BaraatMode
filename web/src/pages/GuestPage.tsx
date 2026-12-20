import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Accessibility,
  AlertTriangle,
  Bell,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Flame,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  TrainFront,
  WifiOff,
} from "lucide-react";
import { apiFetch, formatIst } from "../api";
import { JaaliLattice, StationArchMotif } from "../components/brand/BaraatBrand";
import { Button, StatusBadge } from "../components/ui/Primitives";
import { formatIstTime } from "../lib/format";

type GuestTab = "invitation" | "rsvp" | "pass" | "alerts";

const RSVP_STEPS = [
  "Attendance",
  "Mobility & Clusters",
  "Inbound Travel",
  "Return Groups",
  "Confirm",
] as const;

export default function GuestPage() {
  const [token, setToken] = useState<string | null>(null);
  const [me, setMe] = useState<any>(null);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [accessErrorCode, setAccessErrorCode] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const [tab, setTab] = useState<GuestTab>("invitation");
  const [lang, setLang] = useState<"en" | "hi">("en");
  const [unfolded, setUnfolded] = useState(true);
  const [step, setStep] = useState(0);
  const [passUpdatedNotice, setPassUpdatedNotice] = useState(false);

  // Dirty-edit guard: preserves unsaved RSVP edits & edit-start revision across background 15s/focus polls
  const [isDirty, setIsDirty] = useState(false);
  const [editRevision, setEditRevision] = useState<number | null>(null);
  const [bgSyncWhileDirty, setBgSyncWhileDirty] = useState(false);
  const isDirtyRef = useRef(false);
  isDirtyRef.current = isDirty;

  // RSVP editable fields aligned strictly with shared.models.Itinerary & Household
  const [confirmationStatus, setConfirmationStatus] = useState<"CONFIRMED" | "PENDING" | "DECLINED">("CONFIRMED");
  const [groupSize, setGroupSize] = useState<number>(4);
  const [wheelchairs, setWheelchairs] = useState<number>(0);
  const [requiresHeated, setRequiresHeated] = useState<boolean>(false);
  const [allowSplit, setAllowSplit] = useState<boolean>(false);
  const [undecided, setUndecided] = useState<boolean>(false);
  const [serviceId, setServiceId] = useState<string>("DEMO1");
  const [originStation, setOriginStation] = useState<string>("NDLS");
  const [scheduledArrival, setScheduledArrival] = useState<string>("2026-12-19T19:00:00+05:30");
  const [returnTime, setReturnTime] = useState<string>("2026-12-19T22:15:00+05:30");
  const [return2Time, setReturn2Time] = useState<string>("2026-12-20T08:00:00+05:30");
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const prevPlanRef = useRef<string | null>(null);
  const prevTableRef = useRef<string | null>(null);

  useEffect(() => {
    const hash = window.location.hash;
    if (hash && hash.length > 1) {
      sessionStorage.setItem("baraat_guest_token", hash.slice(1));
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    setToken(sessionStorage.getItem("baraat_guest_token"));
  }, []);

  const populateFormFromMe = useCallback((data: any) => {
    setConfirmationStatus((data.confirmationStatus as "CONFIRMED" | "PENDING" | "DECLINED") ?? "CONFIRMED");
    setGroupSize(data.groupSize ?? 1);
    const cluster0 = data.seatingClusters?.[0];
    setWheelchairs(cluster0?.wheelchairs ?? 0);
    setRequiresHeated(Boolean(cluster0?.requiresHeated));
    setAllowSplit(Boolean(data.consentPrefs?.allowSplit));
    setUndecided(!data.itinerary);
    if (data.itinerary) {
      setServiceId(data.itinerary.serviceId ?? "DEMO1");
      setOriginStation(data.itinerary.origin ?? "NDLS");
      if (data.itinerary.scheduledArrival) {
        setScheduledArrival(data.itinerary.scheduledArrival);
      }
    }
    if (data.departureSubgroups?.[0]?.departure) {
      setReturnTime(data.departureSubgroups[0].departure);
    }
    if (data.departureSubgroups?.[1]?.departure) {
      setReturn2Time(data.departureSubgroups[1].departure);
    }
    setEditRevision(data.sharedInputRevision ?? 0);
    setIsDirty(false);
    setBgSyncWhileDirty(false);
  }, []);

  const applyServerSnapshot = useCallback(
    (data: any, forceRehydrateForm = false) => {
      setMe(data);
      const nextPlan = data.activePlanId ?? null;
      const nextTable = data.assignment?.table ?? null;
      if (
        (prevPlanRef.current && nextPlan && prevPlanRef.current !== nextPlan) ||
        (prevTableRef.current && nextTable && prevTableRef.current !== nextTable)
      ) {
        setPassUpdatedNotice(true);
      }
      prevPlanRef.current = nextPlan;
      prevTableRef.current = nextTable;

      if (forceRehydrateForm || !isDirtyRef.current) {
        populateFormFromMe(data);
      } else {
        setBgSyncWhileDirty(true);
      }
    },
    [populateFormFromMe]
  );

  const refresh = useCallback(
    async (forceRehydrateForm = false) => {
      if (!token) return;
      setRefreshing(true);
      try {
        const headers = { Authorization: `Bearer ${token}` };
        const [m, n] = await Promise.all([
          apiFetch<any>("/guest/me?sessionId=reception", { headers }),
          apiFetch<any>("/guest/notifications", { headers }),
        ]);
        if (!m.ok) {
          if (m.status === 401 || m.status === 403) {
            setAccessErrorCode(m.status);
          }
          setError((m.data as any).message ?? "Unable to refresh itinerary (retaining last confirmed view)");
          return;
        }
        setAccessErrorCode(null);
        setError(null);
        applyServerSnapshot(m.data, forceRehydrateForm);
        setLastSyncedAt(new Date().toISOString());
        if (n.ok) setAlerts(n.data.items ?? []);
      } catch {
        setError("Network unreachable — showing last confirmed itinerary");
      } finally {
        setRefreshing(false);
      }
    },
    [token, applyServerSnapshot]
  );

  useEffect(() => {
    if (!token) return;
    refresh(true);
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        refresh(false);
      }
    }, 15000);
    const onFocus = () => refresh(false);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onFocus);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onFocus);
    };
  }, [token, refresh]);

  function markDirty() {
    if (!isDirty) {
      setIsDirty(true);
      if (me && editRevision === null) {
        setEditRevision(me.sharedInputRevision ?? 0);
      }
    }
  }

  async function saveRsvp(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!token || !me) return;
    setSaving(true);
    setSaveMessage(null);
    setSaveError(null);

    const existingClusters: any[] = me.seatingClusters ?? [];
    const existingSubgroups: any[] = me.departureSubgroups ?? [];
    const sizeUnchanged = groupSize === me.groupSize && existingClusters.length > 0 && existingSubgroups.length > 0;

    let updatedClusters: any[];
    let updatedSubgroups: any[];

    if (sizeUnchanged) {
      // Preserve existing member IDs, cluster splits, and departure subgroup properties
      updatedClusters = existingClusters.map((c, idx) =>
        idx === 0 ? { ...c, wheelchairs, requiresHeated } : c
      );
      updatedSubgroups = existingSubgroups.map((sg, idx) => {
        if (idx === 0) return { ...sg, departure: returnTime };
        if (idx === 1) return { ...sg, departure: return2Time };
        return sg;
      });
    } else {
      const baseMembers = existingClusters.flatMap((c: any) => c.members ?? []);
      const members = Array.from(
        { length: Math.max(1, groupSize) },
        (_, idx) => baseMembers[idx] ?? `${me.householdId}_M${idx + 1}`
      );
      updatedClusters = [
        {
          id: existingClusters[0]?.id ?? `${me.householdId}_C1`,
          members,
          wheelchairs: Math.min(wheelchairs, members.length),
          requiresHeated,
        },
      ];
      const splitIdx = Math.max(1, Math.floor(members.length / 2));
      updatedSubgroups =
        members.length > 1
          ? [
              {
                ...(existingSubgroups[0] ?? {}),
                members: members.slice(0, splitIdx),
                departure: returnTime,
                transferMinutes: existingSubgroups[0]?.transferMinutes ?? 25,
                boardingMinutes: existingSubgroups[0]?.boardingMinutes ?? 25,
              },
              {
                ...(existingSubgroups[1] ?? {}),
                members: members.slice(splitIdx),
                departure: return2Time,
                transferMinutes: existingSubgroups[1]?.transferMinutes ?? 25,
                boardingMinutes: existingSubgroups[1]?.boardingMinutes ?? 25,
              },
            ]
          : [
              {
                ...(existingSubgroups[0] ?? {}),
                members,
                departure: returnTime,
                transferMinutes: existingSubgroups[0]?.transferMinutes ?? 25,
                boardingMinutes: existingSubgroups[0]?.boardingMinutes ?? 25,
              },
            ];
    }

    // Align strictly with shared.models.Itinerary (keep server etaBounds authoritative)
    const itineraryPayload = undecided
      ? null
      : {
          origin: originStation,
          serviceId,
          scheduledDeparture: me.itinerary?.scheduledDeparture ?? null,
          scheduledArrival,
          etaBounds: me.itinerary?.etaBounds ?? null,
          transferMinutes: me.itinerary?.transferMinutes ?? 20,
        };

    const res = await apiFetch<any>("/guest/rsvp", {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        expectedRevision: editRevision ?? me.sharedInputRevision,
        confirmationStatus,
        groupSize,
        itinerary: itineraryPayload,
        departureSubgroups: updatedSubgroups,
        seatingClusters: updatedClusters,
        consentPrefs: { ...(me.consentPrefs ?? {}), allowSplit },
      }),
    });
    setSaving(false);
    if (res.ok) {
      applyServerSnapshot(res.data, true);
      setSaveMessage("RSVP & travel details saved cleanly.");
      setTab("pass");
    } else {
      setSaveError((res.data as any).message ?? `Save rejected (HTTP ${res.status}).`);
    }
  }

  return (
    <div className="min-h-screen bg-ivory text-ink">
      {/* Top Guest Bar */}
      <header className="sticky top-0 z-30 border-b border-warm-border bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-3">
            <Link to="/" className="text-xs font-medium text-burgundy hover:underline">
              &larr; Home
            </Link>
            <span className="text-warm-border">|</span>
            <span className="font-display text-lg font-semibold text-burgundy">Baraat Mode</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLang((l) => (l === "en" ? "hi" : "en"))}
              className="min-h-[36px] rounded-control border border-warm-border bg-parchment px-2.5 text-xs font-semibold text-ink hover:bg-warm-border/50"
            >
              {lang === "en" ? "हिन्दी" : "EN"}
            </button>
            {token && (
              <Button
                variant="secondary"
                aria-label="Refresh itinerary"
                className="min-h-[36px] px-3 text-xs"
                onClick={() => refresh(false)}
                disabled={refreshing}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
                <span className="hidden sm:inline">Refresh</span>
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-6 pb-24 sm:pb-10">
        {/* Missing Token State */}
        {!token && (
          <div className="rounded-card border border-warm-border bg-white p-8 text-center shadow-card">
            <ShieldAlert className="mx-auto h-10 w-10 text-brass" />
            <h1 className="mt-3 font-display text-2xl font-semibold text-ink">
              Private Magic-Link Invitation Required
            </h1>
            <p className="mx-auto mt-2 max-w-md text-sm text-secondary">
              Guest passes open via a passwordless 256-bit fragment link (<code>/g#&lt;token&gt;</code>) sent by the
              wedding host. Tokens are stripped from browser history and never stored in localStorage.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Link
                to="/host/households"
                className="inline-flex min-h-[44px] items-center rounded-control bg-burgundy px-5 text-sm font-medium text-white hover:bg-oxblood"
              >
                Create Demo Invite in Host Console
              </Link>
              <Link
                to="/"
                className="inline-flex min-h-[44px] items-center rounded-control border border-warm-border bg-white px-5 text-sm font-medium text-ink hover:bg-parchment"
              >
                Return to Entry
              </Link>
            </div>
          </div>
        )}

        {/* Revoked / Expired Access Error State */}
        {token && !me && accessErrorCode && (
          <div className="rounded-card border border-error/30 bg-error-bg/40 p-8 text-center shadow-card">
            <ShieldAlert className="mx-auto h-10 w-10 text-error" />
            <h1 className="mt-3 font-display text-2xl font-semibold text-error">
              Invitation Link Expired or Revoked
            </h1>
            <p className="mx-auto mt-2 max-w-md text-sm text-ink">
              {error ?? "This private guest pass is no longer active (HTTP 401/403). Please request a fresh invite link from your host."}
            </p>
            <div className="mt-5 flex justify-center gap-3">
              <Button variant="secondary" onClick={() => { sessionStorage.removeItem("baraat_guest_token"); setToken(null); }}>
                Clear Token
              </Button>
              <Link to="/" className="inline-flex min-h-[44px] items-center rounded-control bg-burgundy px-4 text-sm font-medium text-white">
                Back to Entry
              </Link>
            </div>
          </div>
        )}

        {/* Network Offline Fallback Banner */}
        {error && me && (
          <div className="mb-4 flex items-center gap-2.5 rounded-card border border-warning/30 bg-warning-bg px-4 py-3 text-xs text-warning">
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>
              {error}. Showing last confirmed itinerary
              {lastSyncedAt ? ` (synced ${formatIstTime(lastSyncedAt)} IST)` : ""}.
            </span>
          </div>
        )}

        {/* New Published Seating Assignment Banner */}
        {passUpdatedNotice && me && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-card border border-success/40 bg-success-bg px-4 py-3 text-xs text-success">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0" />
              <span className="font-semibold">Your dinner pass has been updated with a newly published table assignment.</span>
            </div>
            <button
              type="button"
              onClick={() => setPassUpdatedNotice(false)}
              className="font-semibold underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Dirty Edits Preserved Banner */}
        {bgSyncWhileDirty && me && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-card border border-info/30 bg-info-bg px-4 py-2.5 text-xs text-info">
            <span>Live data refreshed in background — your unsaved RSVP edits are preserved.</span>
            <button
              type="button"
              onClick={() => populateFormFromMe(me)}
              className="font-semibold underline"
            >
              Discard edits &amp; reload
            </button>
          </div>
        )}

        {me && (
          <>
            {/* Navigation Tabs */}
            <nav aria-label="Guest experience sections" className="mb-5 grid grid-cols-4 gap-1.5 rounded-card border border-warm-border bg-parchment p-1.5">
              {(
                [
                  { id: "invitation", label: lang === "en" ? "Invitation" : "निमंत्रण" },
                  { id: "pass", label: lang === "en" ? "Dinner Pass" : "डिनर पास" },
                  { id: "rsvp", label: lang === "en" ? "5-Step RSVP" : "आरएसवीपी" },
                  { id: "alerts", label: lang === "en" ? `Alerts (${alerts.length})` : `अलर्ट (${alerts.length})` },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`min-h-[44px] rounded-control px-2 text-xs font-semibold transition-colors ${
                    tab === item.id
                      ? "bg-burgundy text-white shadow-sm"
                      : "text-secondary hover:bg-white hover:text-ink"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>

            {/* Sync Footer Strip */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-caption text-secondary">
              <span>
                Household: <strong className="text-ink">{me.displayLabel}</strong> ({me.groupSize} guests)
              </span>
              <span className="font-mono">
                Auto-sync 15s • {lastSyncedAt ? `Synced ${formatIstTime(lastSyncedAt)} IST` : "Syncing..."}
              </span>
            </div>

            {/* TAB 1: DIGITAL INVITATION */}
            {tab === "invitation" && (
              <section className={`relative overflow-hidden rounded-card border border-brass/40 bg-white shadow-elevated ${unfolded ? "unfold-card" : ""}`}>
                <JaaliLattice />
                <div className="relative bg-gradient-to-b from-burgundy via-oxblood to-wine px-6 py-8 text-center text-ivory">
                  <div className="mx-auto flex justify-center opacity-90">
                    <StationArchMotif />
                  </div>
                  <p className="mt-2 font-mono text-mono-sm uppercase tracking-[0.2em] text-brass-light">
                    {lang === "en" ? "The Wedding Station • Winter 2026" : "द वेडिंग स्टेशन • शीतकालीन विवाह २०२६"}
                  </p>
                  <h1 className="mt-2 font-display text-3xl font-semibold sm:text-4xl">
                    {lang === "en" ? "Aarav & Meera" : "आरव एवं मीरा"}
                  </h1>
                  <p className="mt-2 text-sm text-ivory/80">
                    {lang === "en"
                      ? `Cordially welcoming ${me.displayLabel} • Agra Courtyard Pavilion`
                      : `${me.displayLabel} का सादर स्वागत • आगरा कोर्टयार्ड मंडप`}
                  </p>
                </div>

                <div className="space-y-5 p-6">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-warm-border pb-4">
                    <div>
                      <p className="text-caption font-semibold uppercase tracking-wider text-secondary">
                        {lang === "en" ? "Reception & Dinner Schedule" : "रिसेप्शन एवं रात्रिभोज कार्यक्रम"}
                      </p>
                      <p className="mt-1 font-display text-xl font-semibold text-ink">
                        19 Dec 2026 • Wave 1 (19:30) &amp; Wave 2 Heated (21:00)
                      </p>
                    </div>
                    <StatusBadge tone={me.confirmationStatus === "CONFIRMED" ? "success" : "warning"}>
                      {me.confirmationStatus}
                    </StatusBadge>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-control border border-warm-border bg-parchment/60 p-4">
                      <p className="text-caption font-semibold uppercase text-secondary">Jaimala &amp; Courtyard</p>
                      <p className="mt-1 font-mono text-sm font-semibold text-ink">19 Dec • 18:45 IST</p>
                      <p className="mt-1 text-xs text-secondary">Covered courtyard heaters active for winter evening.</p>
                    </div>
                    <div className="rounded-control border border-warm-border bg-parchment/60 p-4">
                      <p className="text-caption font-semibold uppercase text-secondary">Farewell Brunch</p>
                      <p className="mt-1 font-mono text-sm font-semibold text-ink">20 Dec • 09:00 IST</p>
                      <p className="mt-1 text-xs text-secondary">Exit-adjacent quick seating for early departures.</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-3 pt-2">
                    <Button onClick={() => setTab("pass")} className="flex-1">
                      View Live Dinner Pass
                    </Button>
                    <Button variant="secondary" onClick={() => setTab("rsvp")} className="flex-1">
                      Update Travel &amp; RSVP
                    </Button>
                    <Button variant="ghost" onClick={() => setUnfolded((u) => !u)}>
                      Replay Reveal
                    </Button>
                  </div>
                </div>
              </section>
            )}

            {/* TAB 2: LIVE DINNER PASS & RAIL STATUS */}
            {tab === "pass" && (
              <div className="space-y-4">
                <section className="rounded-card border border-burgundy/30 bg-white p-6 shadow-card">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-caption font-semibold uppercase tracking-wider text-secondary">
                        Live Dinner Pass
                      </p>
                      <h2 className="mt-1 font-display text-2xl font-semibold text-burgundy">
                        {me.assignment?.status === "SEATED"
                          ? `${me.assignment.wave} • Table ${me.assignment.table}`
                          : me.assignment?.status === "UNRESOLVED"
                            ? "Host Intervention Required"
                            : "Seating Assignment Pending Host Publish"}
                      </h2>
                    </div>
                    <StatusBadge
                      tone={
                        me.assignment?.status === "SEATED"
                          ? "success"
                          : me.assignment?.status === "UNRESOLVED"
                            ? "error"
                            : "warning"
                      }
                    >
                      {me.activePlanId ? `Plan ${me.activePlanId}` : "Awaiting Publish"}
                    </StatusBadge>
                  </div>

                  {me.assignment?.status === "SEATED" ? (
                    <div className="mt-4 grid gap-3 sm:grid-cols-3">
                      <div className="rounded-control border border-warm-border bg-parchment/70 p-3">
                        <p className="text-caption text-secondary">Dining Wave</p>
                        <p className="mt-0.5 font-mono text-base font-semibold text-ink">{me.assignment.wave}</p>
                      </div>
                      <div className="rounded-control border border-warm-border bg-parchment/70 p-3">
                        <p className="text-caption text-secondary">Confirmed Party Size</p>
                        <p className="mt-0.5 font-mono text-base font-semibold text-ink">
                          {me.groupSize} guests ({(me.seatingClusters ?? []).reduce((s: number, c: any) => s + (c.wheelchairs ?? 0), 0)} wheelchair)
                        </p>
                      </div>
                      <div className="rounded-control border border-warm-border bg-parchment/70 p-3">
                        <p className="text-caption text-secondary">Assigned Table</p>
                        <p className="mt-0.5 font-mono text-base font-semibold text-ink">
                          {me.assignment.table} {(me.seatingClusters ?? []).some((c: any) => c.requiresHeated) ? "• Heated" : ""}
                        </p>
                      </div>
                    </div>
                  ) : me.assignment?.status === "UNRESOLVED" ? (
                    <div className="mt-4 flex items-start gap-2.5 rounded-control border border-error/30 bg-error-bg p-3.5 text-xs text-error">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <div>
                        <p className="font-semibold">Your party could not be auto-placed in the current published plan.</p>
                        <p className="mt-0.5">Please check with the wedding concierge at the gate desk ({me.assignment.reason ?? "UNRESOLVED"}).</p>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-3 text-sm text-secondary">
                      Only host-published seating assignments appear here. Draft solver proposals are never shown until
                      verified and published.
                    </p>
                  )}

                  {me.exitDeadline && (
                    <div
                      className={`mt-4 flex items-start gap-2.5 rounded-control border p-3.5 text-xs ${
                        me.returnConflictMinutes > 0
                          ? "border-error/30 bg-error-bg text-error"
                          : "border-success/30 bg-success-bg text-success"
                      }`}
                    >
                      <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" />
                      <div>
                        <p className="font-semibold">
                          Latest Venue Departure: {formatIst(me.exitDeadline)}
                        </p>
                        <p className="mt-0.5">
                          {me.returnConflictMinutes > 0
                            ? `Return conflict: ${me.returnConflictMinutes} minute overlap with dinner wave end. Check with host concierge for fast-exit service.`
                            : "Comfortable return margin before your booked departure."}
                        </p>
                      </div>
                    </div>
                  )}
                </section>

                {/* Rail & Arrival Card */}
                <section className="rounded-card border border-warm-border bg-white p-5 shadow-card">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <TrainFront className="h-4 w-4 text-burgundy" />
                      <h3 className="text-sm font-semibold text-ink">Inbound Travel Sync</h3>
                    </div>
                    <StatusBadge tone={me.railStatus?.validity === "STALE" ? "warning" : "info"}>
                      {me.railStatus?.validity ?? (me.itinerary ? "SCHEDULED" : "UNDECIDED")}
                    </StatusBadge>
                  </div>
                  {me.itinerary ? (
                    <div className="mt-3 grid gap-2 text-xs text-secondary sm:grid-cols-2">
                      <div>
                        Service: <strong className="font-mono text-ink">{me.itinerary.serviceId}</strong> ({me.itinerary.origin})
                      </div>
                      <div>
                        Expected Station Arrival:{" "}
                        <strong className="font-mono text-ink">
                          {me.itinerary.etaBounds?.[0]
                            ? `${formatIstTime(me.itinerary.etaBounds[0])}–${formatIstTime(me.itinerary.etaBounds[1])} IST`
                            : formatIst(me.itinerary.scheduledArrival)}
                        </strong>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-secondary">
                      Inbound itinerary marked undecided. Update anytime in the 5-Step RSVP tab.
                    </p>
                  )}
                </section>
              </div>
            )}

            {/* TAB 3: 5-STEP GUIDED RSVP */}
            {tab === "rsvp" && (
              <form onSubmit={saveRsvp} className="rounded-card border border-warm-border bg-white p-6 shadow-card">
                <div className="mb-5">
                  <div className="flex items-center justify-between text-xs font-semibold text-secondary">
                    <span>
                      Step {step + 1} of {RSVP_STEPS.length}: {RSVP_STEPS[step]}
                    </span>
                    <span className="font-mono">rev {editRevision ?? me.sharedInputRevision}{isDirty ? " • edited" : ""}</span>
                  </div>
                  <div className="mt-2 grid grid-cols-5 gap-1.5">
                    {RSVP_STEPS.map((label, idx) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => setStep(idx)}
                        className={`h-2 rounded-full transition-colors ${
                          idx <= step ? "bg-burgundy" : "bg-warm-border"
                        }`}
                        aria-label={`Jump to step ${idx + 1}: ${label}`}
                      />
                    ))}
                  </div>
                </div>

                {step === 0 && (
                  <div className="space-y-4">
                    <h2 className="font-display text-2xl font-semibold">Household Attendance</h2>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block text-xs font-medium text-secondary">
                        Attendance Status
                        <select
                          value={confirmationStatus}
                          onChange={(e) => {
                            markDirty();
                            setConfirmationStatus(e.target.value as "CONFIRMED" | "PENDING" | "DECLINED");
                          }}
                          className="mt-1.5 min-h-[44px] w-full rounded-control border border-warm-border bg-white px-3 text-sm text-ink"
                        >
                          <option value="CONFIRMED">Confirmed Attending</option>
                          <option value="PENDING">Tentative / Pending</option>
                          <option value="DECLINED">Unable to Attend</option>
                        </select>
                      </label>
                      <label className="block text-xs font-medium text-secondary">
                        Total Guests in Household
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={groupSize}
                          onChange={(e) => {
                            markDirty();
                            setGroupSize(Math.max(1, Number(e.target.value)));
                          }}
                          className="mt-1.5 min-h-[44px] w-full rounded-control border border-warm-border bg-white px-3 font-mono text-sm text-ink"
                        />
                      </label>
                    </div>
                  </div>
                )}

                {step === 1 && (
                  <div className="space-y-4">
                    <h2 className="font-display text-2xl font-semibold">Mobility &amp; Cluster Preferences</h2>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block text-xs font-medium text-secondary">
                        <span className="inline-flex items-center gap-1">
                          <Accessibility className="h-3.5 w-3.5" /> Wheelchair Accessible Spots
                        </span>
                        <input
                          type="number"
                          min={0}
                          max={groupSize}
                          value={wheelchairs}
                          onChange={(e) => {
                            markDirty();
                            setWheelchairs(Math.max(0, Number(e.target.value)));
                          }}
                          className="mt-1.5 min-h-[44px] w-full rounded-control border border-warm-border bg-white px-3 font-mono text-sm text-ink"
                        />
                      </label>
                      <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-control border border-warm-border bg-parchment/50 px-3.5 py-2 text-xs font-medium text-ink sm:mt-5">
                        <input
                          type="checkbox"
                          checked={requiresHeated}
                          onChange={(e) => {
                            markDirty();
                            setRequiresHeated(e.target.checked);
                          }}
                          className="h-4 w-4 accent-burgundy"
                        />
                        <Flame className="h-4 w-4 text-marigold" />
                        Priority Indoor Heated Zone
                      </label>
                    </div>
                    <label className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-control border border-warm-border p-3.5 text-xs text-secondary">
                      <input
                        type="checkbox"
                        checked={allowSplit}
                        onChange={(e) => {
                          markDirty();
                          setAllowSplit(e.target.checked);
                        }}
                        className="mt-0.5 h-4 w-4 accent-burgundy"
                      />
                      <span>
                        <strong className="text-ink">Explicit Separate-Seating Consent:</strong> If our joint family exceeds
                        one table, allow linked adjacent tables (nuclear parents + minors always stay together).
                      </span>
                    </label>
                  </div>
                )}

                {step === 2 && (
                  <div className="space-y-4">
                    <h2 className="font-display text-2xl font-semibold">Inbound Arrival Itinerary</h2>
                    <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-control border border-warm-border bg-parchment/60 px-3.5 text-xs font-medium text-ink">
                      <input
                        type="checkbox"
                        checked={undecided}
                        onChange={(e) => {
                          markDirty();
                          setUndecided(e.target.checked);
                        }}
                        className="h-4 w-4 accent-burgundy"
                      />
                      Inbound travel not booked yet (assign default safe wave)
                    </label>
                    {!undecided && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="block text-xs font-medium text-secondary">
                          Service / Train ID
                          <input
                            value={serviceId}
                            onChange={(e) => {
                              markDirty();
                              setServiceId(e.target.value);
                            }}
                            className="mt-1.5 min-h-[44px] w-full rounded-control border border-warm-border bg-white px-3 font-mono text-sm text-ink"
                          />
                        </label>
                        <label className="block text-xs font-medium text-secondary">
                          Origin Station / City
                          <input
                            value={originStation}
                            onChange={(e) => {
                              markDirty();
                              setOriginStation(e.target.value);
                            }}
                            className="mt-1.5 min-h-[44px] w-full rounded-control border border-warm-border bg-white px-3 font-mono text-sm text-ink"
                          />
                        </label>
                        <label className="block text-xs font-medium text-secondary sm:col-span-2">
                          Scheduled Station Arrival (ISO IST)
                          <input
                            value={scheduledArrival}
                            onChange={(e) => {
                              markDirty();
                              setScheduledArrival(e.target.value);
                            }}
                            className="mt-1.5 min-h-[44px] w-full rounded-control border border-warm-border bg-white px-3 font-mono text-xs text-ink"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                )}

                {step === 3 && (
                  <div className="space-y-4">
                    <h2 className="font-display text-2xl font-semibold">Return Departure Subgroups</h2>
                    <p className="text-xs text-secondary">
                      Handle asymmetric family returns cleanly so early departures receive exit-adjacent dinner tables.
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block text-xs font-medium text-secondary">
                        Subgroup A Return (ISO IST)
                        <input
                          value={returnTime}
                          onChange={(e) => {
                            markDirty();
                            setReturnTime(e.target.value);
                          }}
                          className="mt-1.5 min-h-[44px] w-full rounded-control border border-warm-border bg-white px-3 font-mono text-xs text-ink"
                        />
                      </label>
                      {(me.departureSubgroups?.length > 1 || groupSize > 1) && (
                        <label className="block text-xs font-medium text-secondary">
                          Subgroup B Return (ISO IST)
                          <input
                            value={return2Time}
                            onChange={(e) => {
                              markDirty();
                              setReturn2Time(e.target.value);
                            }}
                            className="mt-1.5 min-h-[44px] w-full rounded-control border border-warm-border bg-white px-3 font-mono text-xs text-ink"
                          />
                        </label>
                      )}
                    </div>
                  </div>
                )}

                {step === 4 && (
                  <div className="space-y-4">
                    <h2 className="font-display text-2xl font-semibold">Review &amp; Confirm RSVP</h2>
                    <div className="rounded-control border border-warm-border bg-parchment/60 p-4 text-xs space-y-2">
                      <div className="flex justify-between">
                        <span className="text-secondary">Attendance</span>
                        <span className="font-semibold text-ink">{confirmationStatus} • {groupSize} guests</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-secondary">Accessibility / Heated</span>
                        <span className="font-semibold text-ink">{wheelchairs} wheelchair • {requiresHeated ? "Heated" : "Standard"}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-secondary">Inbound</span>
                        <span className="font-mono text-ink">{undecided ? "Undecided" : `${serviceId} (${originStation}) • ${formatIst(scheduledArrival)}`}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-secondary">Return Subgroup A</span>
                        <span className="font-mono text-ink">{formatIst(returnTime)}</span>
                      </div>
                    </div>
                  </div>
                )}

                {saveMessage && (
                  <div className="mt-4 flex items-center gap-2 rounded-control border border-success/30 bg-success-bg px-3.5 py-2.5 text-xs font-medium text-success">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>{saveMessage}</span>
                  </div>
                )}
                {saveError && (
                  <div className="mt-4 flex items-center gap-2 rounded-control border border-error/30 bg-error-bg px-3.5 py-2.5 text-xs font-medium text-error">
                    <AlertTriangle className="h-4 w-4" />
                    <span>{saveError}</span>
                  </div>
                )}

                <div className="mt-6 flex items-center justify-between gap-3 border-t border-warm-border pt-4">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={step === 0}
                    onClick={() => setStep((s) => Math.max(0, s - 1))}
                  >
                    <ChevronLeft className="h-4 w-4" /> Back
                  </Button>
                  {step < RSVP_STEPS.length - 1 ? (
                    <Button type="button" onClick={() => setStep((s) => Math.min(RSVP_STEPS.length - 1, s + 1))}>
                      Next <ChevronRight className="h-4 w-4" />
                    </Button>
                  ) : (
                    <Button type="submit" disabled={saving}>
                      {saving ? "Saving..." : "Confirm & Save RSVP"}
                    </Button>
                  )}
                </div>
              </form>
            )}

            {/* TAB 4: PERSONAL ALERTS */}
            {tab === "alerts" && (
              <section className="rounded-card border border-warm-border bg-white p-5 shadow-card">
                <div className="flex items-center justify-between border-b border-warm-border pb-3">
                  <div className="flex items-center gap-2">
                    <Bell className="h-4 w-4 text-burgundy" />
                    <h2 className="text-sm font-semibold text-ink">Personal Household Notifications</h2>
                  </div>
                  <span className="font-mono text-caption text-secondary">Simulation Ledger</span>
                </div>
                <div className="mt-3 space-y-2.5">
                  {alerts.length === 0 ? (
                    <p className="py-6 text-center text-xs text-secondary">No alerts delivered to this household yet.</p>
                  ) : (
                    alerts.map((a) => (
                      <div key={a.messageId} className="rounded-control border border-warm-border bg-parchment/50 p-3.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <StatusBadge tone={a.severity === "CRITICAL" ? "error" : "info"}>{a.category}</StatusBadge>
                          <span className="font-mono text-caption text-secondary">{formatIst(a.createdAt)}</span>
                        </div>
                        <p className="mt-1.5 text-ink">{a.previewText}</p>
                      </div>
                    ))
                  )}
                </div>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
