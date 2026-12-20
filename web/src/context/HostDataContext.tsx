import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { apiFetch } from "../api";
import { getStaffAuthHeaders } from "../lib/format";

interface BannerState {
  kind: "info" | "error" | "stale" | "success";
  text: string;
}

interface HostContextValue {
  weddingId: string;
  setWeddingId: (id: string) => void;
  sessionId: string;
  setSessionId: (id: string) => void;
  dash: any;
  loading: boolean;
  connected: boolean;
  proposal: any;
  setProposal: (p: any) => void;
  notifications: any[];
  banner: BannerState | null;
  setBanner: (b: BannerState | null) => void;
  lastInvite: { inviteId: string; householdId: string; shareUrl: string; expiresAt: string } | null;
  setLastInvite: (v: any) => void;
  refreshAll: () => Promise<void>;
  seedOrReset: (reset: boolean) => Promise<void>;
  createInvite: (householdId: string) => Promise<void>;
  revokeInvite: (inviteId: string) => Promise<void>;
  triggerReplay: (fixtureEventId: string) => Promise<boolean>;
  generateProposal: () => Promise<void>;
  publishProposal: (acknowledgeUnresolved: boolean) => Promise<boolean>;
  toggleTable: (table: any, field: "reserve" | "W2", waveId?: string) => Promise<void>;
}

const HostDataContext = createContext<HostContextValue | null>(null);

export function HostDataProvider({ children }: { children: ReactNode }) {
  const [weddingId, setWeddingId] = useState("demo");
  const [sessionId, setSessionId] = useState("reception");
  const [dash, setDash] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState(true);
  const [proposal, setProposal] = useState<any>(null);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [banner, setBanner] = useState<BannerState | null>(null);
  const [lastInvite, setLastInvite] = useState<any>(null);

  const authHeaders = useCallback(
    () => getStaffAuthHeaders(weddingId, "host") ?? {},
    [weddingId]
  );

  const hasStaffAuth = useCallback(() => getStaffAuthHeaders(weddingId, "host") !== null, [weddingId]);

  const refreshAll = useCallback(async () => {
    if (!hasStaffAuth()) {
      setLoading(false);
      setConnected(false);
      setBanner({ kind: "error", text: "Cognito PKCE staff sign-in required. Sign in at /auth." });
      return;
    }
    setLoading(true);
    try {
      const [d, n] = await Promise.all([
        apiFetch<any>(`/staff/weddings/${weddingId}/dashboard?sessionId=${sessionId}`, { headers: authHeaders() }),
        apiFetch<any>(`/host/weddings/${weddingId}/notifications`, { headers: authHeaders() })
      ]);
      if (d.ok) {
        setDash(d.data);
        setConnected(true);
      } else if (d.status === 404) {
        setDash(null);
        setConnected(true);
        setBanner({ kind: "info", text: `Wedding '${weddingId}' is empty — click Seed Demo to initialize synthetic records.` });
      } else {
        setBanner({ kind: "error", text: (d.data as any).message ?? `Dashboard error (${d.status})` });
      }
      if (n.ok) setNotifications(n.data.items ?? []);
    } catch {
      setConnected(false);
      setBanner({ kind: "error", text: "API unreachable on :8000. Start uvicorn to sync live data." });
    } finally {
      setLoading(false);
    }
  }, [weddingId, sessionId, authHeaders]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  async function seedOrReset(reset: boolean) {
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/seed`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ reset })
    });
    if (res.ok) {
      setProposal(null);
      setBanner({
        kind: "success",
        text: reset ? `Reset ${weddingId} cleanly (${res.data.itemCount} items).` : `Seeded ${weddingId} (${res.data.itemCount} items).`
      });
      await refreshAll();
    } else {
      setBanner({ kind: "error", text: (res.data as any).message ?? "Seed failed" });
    }
  }

  async function createInvite(householdId: string) {
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/invites`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ householdId })
    });
    if (res.ok) {
      setLastInvite(res.data);
      setBanner({ kind: "success", text: `Private link generated for ${householdId}. Copy now — raw token is shown once.` });
      await refreshAll();
    } else {
      setBanner({ kind: "error", text: (res.data as any).message ?? "Failed to create invite" });
    }
  }

  async function revokeInvite(inviteId: string) {
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/invites/${inviteId}`, {
      method: "DELETE",
      headers: authHeaders()
    });
    if (res.ok) {
      setLastInvite(null);
      setBanner({ kind: "info", text: `Invite ${inviteId} revoked immediately.` });
    }
  }

  async function triggerReplay(fixtureEventId: string): Promise<boolean> {
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/replay`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ fixtureEventId, sessionId })
    });
    if (res.ok) {
      setBanner({
        kind: "info",
        text: `Replay ${fixtureEventId}: applied=${res.data.applied}, dedup=${res.data.deduplicated}, sharedRev=${res.data.sharedInputRevision}`
      });
      await refreshAll();
      return true;
    } else {
      setBanner({ kind: "error", text: (res.data as any).message ?? "Replay failed" });
      return false;
    }
  }

  async function generateProposal() {
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/proposals`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ sessionId })
    });
    if (res.ok) {
      setProposal(res.data);
      setBanner({
        kind: "info",
        text: `Staged proposal ${res.data.proposalId} (${res.data.solverStatus}, ${res.data.solveMillis} ms). Review before publishing.`
      });
    } else {
      setBanner({ kind: "error", text: (res.data as any).message ?? "Solver could not produce a valid incumbent" });
    }
  }

  async function publishProposal(acknowledgeUnresolved: boolean): Promise<boolean> {
    if (!proposal) return false;
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/proposals/${proposal.proposalId}/publish`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ sessionId, acknowledgeUnresolved })
    });
    if (res.status === 409) {
      setBanner({
        kind: "stale",
        text: "HTTP 409 Stale Proposal: gate check-in or RSVP changed revisions. Active plan preserved — refresh and regenerate."
      });
      await refreshAll();
      return false;
    }
    if (!res.ok) {
      setBanner({ kind: "error", text: (res.data as any).message ?? "Publish rejected" });
      return false;
    }
    setProposal(null);
    setBanner({ kind: "success", text: `Published ${res.data.proposalId} atomically. Guest links updated.` });
    await refreshAll();
    return true;
  }

  async function toggleTable(table: any, field: "reserve" | "W2", waveId = "W2") {
    const body: any = { sessionId };
    if (field === "reserve") body.reserve = !table.reserve;
    else body.perWaveReadiness = { [waveId]: !table.perWaveReadiness?.[waveId] };
    const res = await apiFetch<any>(`/host/weddings/${weddingId}/tables/${table.id}`, {
      method: "PATCH",
      headers: authHeaders(),
      body: JSON.stringify(body)
    });
    if (res.ok) {
      setBanner({ kind: "info", text: `Updated ${table.id} (sessionRev=${res.data.sessionInputRevision})` });
      await refreshAll();
    }
  }

  return (
    <HostDataContext.Provider
      value={{
        weddingId,
        setWeddingId,
        sessionId,
        setSessionId,
        dash,
        loading,
        connected,
        proposal,
        setProposal,
        notifications,
        banner,
        setBanner,
        lastInvite,
        setLastInvite,
        refreshAll,
        seedOrReset,
        createInvite,
        revokeInvite,
        triggerReplay,
        generateProposal,
        publishProposal,
        toggleTable
      }}
    >
      {children}
    </HostDataContext.Provider>
  );
}

export function useHostData() {
  const ctx = useContext(HostDataContext);
  if (!ctx) throw new Error("useHostData must be used inside HostDataProvider");
  return ctx;
}
