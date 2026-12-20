export function formatIst(iso: string | null | undefined): string {
  if (!iso) return "Undecided";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return (
    new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).format(d) + " IST"
  );
}

export function formatIstTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(d);
}

export function formatIstDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric"
  }).format(d);
}

export function getStaffAuthRole(): "Host" | "Usher" | null {
  return (sessionStorage.getItem("baraat_staff_role") as "Host" | "Usher" | null) ?? "Host";
}

export function setStaffAuthRole(role: "Host" | "Usher" | null) {
  if (!role) sessionStorage.removeItem("baraat_staff_role");
  else sessionStorage.setItem("baraat_staff_role", role);
}


export function isLocalDevAuthAllowed(): boolean {
  if (import.meta.env.VITE_AUTH_MODE === "cognito") return false;
  if (typeof window === "undefined") return false;
  // Local dev auth is strictly confined to loopback hosts in Vite dev or explicit VITE_AUTH_MODE=local-dev
  const isLoopback = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
  if (!isLoopback) return false;
  return import.meta.env.DEV || import.meta.env.VITE_AUTH_MODE === "local-dev";
}

export function getStaffAuthHeaders(weddingId: string, fallbackRole: "host" | "usher" = "host"): Record<string, string> | null {
  const pkceToken = sessionStorage.getItem("baraat_staff_access_token");
  if (pkceToken) {
    return { Authorization: `Bearer ${pkceToken}` };
  }
  if (isLocalDevAuthAllowed()) {
    return { Authorization: `Bearer dev-${fallbackRole}:${weddingId}` };
  }
  return null;
}
