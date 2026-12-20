import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { BaraatArchMark } from "../components/brand/BaraatBrand";
import { exchangeCognitoCallback } from "../lib/pkce";

export default function CognitoCallbackPage() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    exchangeCognitoCallback(window.location.search)
      .then(() => {
        if (active) navigate("/host", { replace: true });
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Cognito callback failed");
      });
    return () => {
      active = false;
    };
  }, [navigate]);

  return (
    <main className="min-h-screen bg-surface flex items-center justify-center p-gutter-lg text-on-surface">
      <div className="w-full max-w-md bg-surface-white border border-outline rounded-xl p-gutter-xl text-center shadow-sm">
        <BaraatArchMark size={28} className="mx-auto text-primary" />
        {error ? (
          <>
            <ShieldAlert className="mx-auto mt-4 h-8 w-8 text-error" />
            <h1 className="mt-2 font-headline text-headline-md text-error">Sign-In Failed</h1>
            <p className="mt-1 font-body text-body-md text-on-surface-variant">{error}</p>
            <Link to="/auth" className="mt-4 inline-flex min-h-[44px] items-center rounded bg-primary px-4 text-label-md text-on-primary">
              Return to Staff Sign-In
            </Link>
          </>
        ) : (
          <>
            <ShieldCheck className="mx-auto mt-4 h-8 w-8 text-success" />
            <h1 className="mt-2 font-headline text-headline-md">Completing Cognito PKCE Sign-In…</h1>
            <p className="mt-1 font-body text-body-md text-on-surface-variant">
              Exchanging authorization code and storing session access token.
            </p>
          </>
        )}
      </div>
    </main>
  );
}
