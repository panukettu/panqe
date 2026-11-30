import { createHash, randomBytes } from "node:crypto";
import type { AccessTokens, GoogleClient, SecretStore } from "../shared/types";

/** Full Drive access: workingDirectory may name folders the app didn't create. */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
/** Refresh an access token this long before Google says it expires. */
const EXPIRY_MARGIN_MS = 60_000;

const KEYCHAIN = { service: "dev.pk.panqe", name: "google-drive-refresh-token" };

/** The refresh token in the macOS Keychain. */
export const keychain: SecretStore = {
  get: () => Bun.secrets.get(KEYCHAIN),
  set: (value) => Bun.secrets.set({ ...KEYCHAIN, value }),
  delete: async () => void (await Bun.secrets.delete(KEYCHAIN)),
};

/** The stored sign-in is gone: expired (7 days while the OAuth app is in Testing) or revoked. */
export class SignedOutError extends Error {}

/** PKCE: the verifier stays here, Google gets its SHA-256 challenge. */
export const pkce = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};

export const authUrl = (
  client: GoogleClient,
  redirectUri: string,
  challenge: string,
  state: string,
): string => {
  const params = new URLSearchParams({
    client_id: client.id,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: DRIVE_SCOPE,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    // A refresh token, and the account picker: there's more than one test user.
    access_type: "offline",
    prompt: "select_account consent",
  });
  return `${AUTH_URL}?${params}`;
};

type TokenResponse = {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  error?: string;
  error_description?: string;
};

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const page = (text: string, status = 200) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><title>panqe</title><body style="font:15px system-ui;margin:3em">${text}</body>`,
    { status, headers: { "content-type": "text/html; charset=utf-8" } },
  );

/**
 * Google sign-in through the system browser, with the code sent back to a
 * one-off server on 127.0.0.1 (the loopback flow for desktop apps).
 */
const browserSignIn = async (
  client: GoogleClient,
  openBrowser: (url: string) => boolean,
  signal: AbortSignal,
): Promise<{ code: string; verifier: string; redirectUri: string }> => {
  if (signal.aborted) throw new Error("cancelled");
  const { verifier, challenge } = pkce();
  const state = randomBytes(16).toString("hex");
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => {
      const params = new URL(request.url).searchParams;
      if (params.get("state") !== state) return page("Not a sign-in for this panqe window.", 404);
      const error = params.get("error");
      const code = params.get("code");
      if (code) {
        resolve(code);
        return page("Google Drive is connected. You can close this tab and go back to panqe.");
      }
      reject(new Error(error === "access_denied" ? "access was denied" : (error ?? "no code")));
      return page("Sign-in didn't finish. Click the cloud in panqe to try again.", 400);
    },
  });
  const redirectUri = `http://127.0.0.1:${server.port}`;
  const timer = setTimeout(() => reject(new Error("timed out")), SIGN_IN_TIMEOUT_MS);
  const abort = () => reject(new Error("cancelled"));
  signal.addEventListener("abort", abort);
  try {
    if (!openBrowser(authUrl(client, redirectUri, challenge, state))) {
      throw new Error("could not open the browser");
    }
    return { code: await promise, verifier, redirectUri };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    // Not forced: the page for the redirect still goes out.
    void server.stop();
  }
};

/** Sign-in, the refresh token in `secrets`, and short-lived access tokens from it. */
export const createGoogleAuth = (
  client: GoogleClient,
  secrets: SecretStore = keychain,
  fetcher: Fetch = fetch,
) => {
  /** undefined until read from `secrets`; null when there's no sign-in. */
  let refreshToken: string | null | undefined;
  let access: { token: string; expires: number } | undefined;

  const requestToken = async (body: Record<string, string>) => {
    const response = await fetcher(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: client.id, client_secret: client.secret, ...body }),
    });
    const raw = await response.text();
    let json: TokenResponse;
    try {
      json = JSON.parse(raw) as TokenResponse;
    } catch {
      throw new Error(`Google sign-in: ${raw.trim() || `HTTP ${response.status}`}`);
    }
    if (!response.ok || !json.access_token) {
      const reason = json.error_description ?? json.error ?? `HTTP ${response.status}`;
      if (json.error === "invalid_grant") throw new SignedOutError(reason);
      throw new Error(`Google sign-in: ${reason}`);
    }
    const nextAccess = {
      token: json.access_token,
      expires: Date.now() + (json.expires_in ?? 3600) * 1000 - EXPIRY_MARGIN_MS,
    };
    return { json, nextAccess };
  };

  const disconnect = async () => {
    refreshToken = null;
    access = undefined;
    await secrets.delete();
  };

  const tokens: AccessTokens = {
    get: async () => {
      if (access && access.expires > Date.now()) return access.token;
      refreshToken ??= await secrets.get();
      if (!refreshToken) throw new SignedOutError("not signed in");
      try {
        const { nextAccess } = await requestToken({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        });
        access = nextAccess;
        return nextAccess.token;
      } catch (error) {
        if (error instanceof SignedOutError) await disconnect();
        throw error;
      }
    },
    invalidate: () => {
      access = undefined;
    },
  };

  return {
    tokens,
    disconnect,
    connected: async () => !!(refreshToken ??= await secrets.get()),

    /** Browser sign-in; stores the refresh token. Rejects if `signal` aborts first. */
    signIn: async (openBrowser: (url: string) => boolean, signal: AbortSignal) => {
      const { code, verifier, redirectUri } = await browserSignIn(client, openBrowser, signal);
      const { json, nextAccess } = await requestToken({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: redirectUri,
      });
      if (!json.refresh_token) throw new Error("Google sent no refresh token");
      await secrets.set(json.refresh_token);
      refreshToken = json.refresh_token;
      access = nextAccess;
    },
  };
};
