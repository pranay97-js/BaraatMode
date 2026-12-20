import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ShieldCheck, LogOut } from "lucide-react";
import { BaraatArchMark } from "../components/brand/BaraatBrand";
import { Button, StatusBadge } from "../components/ui/Primitives";
import { getStaffAuthRole, isLocalDevAuthAllowed, setStaffAuthRole } from "../lib/format";
import { buildCognitoAuthorizeUrl, clearStaffPkceSession, getCognitoConfig } from "../lib/pkce";

export default function StaffAuthPage() {
  const navigate = useNavigate();
  const [role, setRole] = useState<"Host" | "Usher" | null>(getStaffAuthRole());
  const [status, setStatus] = useState<string | null>(null);

  function signInAs(targetRole: "Host" | "Usher") {
    setStaffAuthRole(targetRole);
    setRole(targetRole);
    setStatus(`Local dev session active as ${targetRole}.`);
    navigate(targetRole === "Host" ? "/host" : "/gate");
  }

  const cognitoCfg = getCognitoConfig();
  const hasPkceToken = Boolean(sessionStorage.getItem("baraat_staff_access_token"));

  async function signInCognito() {
    try {
      const url = await buildCognitoAuthorizeUrl();
      window.location.assign(url);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Cognito PKCE unavailable");
    }
  }

  function signOut() {
    const logoutUrl = clearStaffPkceSession();
    setStaffAuthRole(null);
    setRole(null);
    setStatus("Signed out of staff session.");
    if (logoutUrl && !isLocalDevAuthAllowed()) {
      window.location.assign(logoutUrl);
    }
  }

  const localAllowed = isLocalDevAuthAllowed();

  return (
    <main className="min-h-screen bg-surface flex flex-col items-center justify-center p-gutter-lg text-on-surface">
      <div className="w-full max-w-md bg-surface-white border border-outline rounded-xl p-gutter-xl shadow-sm">
        <div className="flex items-center justify-between pb-gutter-md border-b border-outline">
          <Link to="/" className="flex items-center gap-gutter-sm">
            <BaraatArchMark size={24} />
            <span className="font-headline text-headline-md">Baraat Mode</span>
          </Link>
          <StatusBadge tone="info" icon={<ShieldCheck className="w-3.5 h-3.5" />}>
            {localAllowed ? "Local Dev Auth" : "Cognito PKCE"}
          </StatusBadge>
        </div>

        <h1 className="mt-gutter-lg font-headline text-headline-lg text-on-surface">Staff Authentication</h1>
        <p className="mt-1 font-body text-body-md text-on-surface-variant">
          Production uses Amazon Cognito PKCE. In local development, select an authorized test role.
        </p>

        {status && (
          <div role="status" className="mt-gutter-md rounded border border-outline bg-surface-container p-gutter-sm text-body-md">
            {status}
          </div>
        )}

        <div className="mt-gutter-lg flex flex-col gap-gutter-sm">
          {localAllowed ? (
            <>
              <Button variant="primary" onClick={() => signInAs("Host")}>
                Continue as Wedding Host (dev-host:demo)
              </Button>
              <Button variant="secondary" onClick={() => signInAs("Usher")}>
                Continue as Gate Usher (dev-usher:demo)
              </Button>
            </>
          ) : cognitoCfg.domain && cognitoCfg.clientId ? (
            <Button variant="primary" onClick={signInCognito}>
              Sign in with Cognito PKCE
            </Button>
          ) : (
            <div role="alert" className="rounded border border-error/40 bg-error-container p-gutter-md text-body-md text-on-error-container">
              Fail-closed: Cognito PKCE domain/client not configured and local development auth is disabled.
            </div>
          )}
          {(role || hasPkceToken) && (
            <Button variant="ghost" onClick={signOut} className="mt-gutter-xs">
              <LogOut className="w-4 h-4" />
              Sign out {role ? `(${role})` : ""}
            </Button>
          )}
        </div>
      </div>
    </main>
  );
}
