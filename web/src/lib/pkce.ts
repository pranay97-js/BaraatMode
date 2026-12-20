/** Authorization Code + PKCE (S256) client for Cognito staff sign-in. */

const PKCE_VERIFIER_KEY = "baraat_pkce_verifier";
const PKCE_STATE_KEY = "baraat_pkce_state";
const STAFF_TOKEN_KEY = "baraat_staff_access_token";

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function randomBase64Url(byteLen = 48): string {
  const arr = new Uint8Array(byteLen);
  window.crypto.getRandomValues(arr);
  return toBase64Url(arr);
}

async function sha256Base64Url(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const digest = await window.crypto.subtle.digest("SHA-256", encoded);
  return toBase64Url(new Uint8Array(digest));
}

export function getCognitoConfig(): { domain: string; clientId: string; redirectUri: string; logoutUri: string } {
  const domain = (import.meta.env.VITE_COGNITO_DOMAIN ?? "").replace(/\/+$/, "");
  const clientId = import.meta.env.VITE_COGNITO_CLIENT_ID ?? "";
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return {
    domain,
    clientId,
    redirectUri: `${origin}/callback`,
    logoutUri: `${origin}/`,
  };
}

export async function buildCognitoAuthorizeUrl(): Promise<string> {
  const { domain, clientId, redirectUri } = getCognitoConfig();
  if (!domain || !clientId) {
    throw new Error("Cognito PKCE configuration missing (VITE_COGNITO_DOMAIN / VITE_COGNITO_CLIENT_ID)");
  }
  const verifier = randomBase64Url(48);
  const state = randomBase64Url(24);
  const challenge = await sha256Base64Url(verifier);
  sessionStorage.setItem(PKCE_VERIFIER_KEY, verifier);
  sessionStorage.setItem(PKCE_STATE_KEY, state);

  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "openid email profile",
    code_challenge_method: "S256",
    code_challenge: challenge,
    state,
  });
  return `${domain}/oauth2/authorize?${params.toString()}`;
}

export async function exchangeCognitoCallback(search: string): Promise<string> {
  const params = new URLSearchParams(search);
  const err = params.get("error");
  if (err) {
    throw new Error(params.get("error_description") ?? err);
  }
  const code = params.get("code");
  const returnedState = params.get("state");
  const expectedState = sessionStorage.getItem(PKCE_STATE_KEY);
  const verifier = sessionStorage.getItem(PKCE_VERIFIER_KEY);

  // Strip OAuth params immediately from browser history
  window.history.replaceState(null, "", window.location.pathname);
  sessionStorage.removeItem(PKCE_STATE_KEY);
  sessionStorage.removeItem(PKCE_VERIFIER_KEY);

  if (!code || !returnedState || !expectedState || returnedState !== expectedState || !verifier) {
    throw new Error("Invalid or expired PKCE state");
  }

  const { domain, clientId, redirectUri } = getCognitoConfig();
  if (!domain || !clientId) {
    throw new Error("Cognito PKCE configuration missing");
  }

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: clientId,
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });

  const resp = await fetch(`${domain}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!resp.ok) {
    throw new Error(`Cognito token exchange failed (HTTP ${resp.status})`);
  }
  const data = (await resp.json()) as { access_token?: string };
  if (!data.access_token) {
    throw new Error("Cognito response missing access_token");
  }
  sessionStorage.setItem(STAFF_TOKEN_KEY, data.access_token);
  return data.access_token;
}

export function clearStaffPkceSession(): string | null {
  sessionStorage.removeItem(STAFF_TOKEN_KEY);
  sessionStorage.removeItem(PKCE_VERIFIER_KEY);
  sessionStorage.removeItem(PKCE_STATE_KEY);
  sessionStorage.removeItem("baraat_staff_role");
  const { domain, clientId, logoutUri } = getCognitoConfig();
  if (domain && clientId) {
    const params = new URLSearchParams({ client_id: clientId, logout_uri: logoutUri });
    return `${domain}/logout?${params.toString()}`;
  }
  return null;
}
