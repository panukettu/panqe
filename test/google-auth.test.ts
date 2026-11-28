import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  authUrl,
  createGoogleAuth,
  DRIVE_SCOPE,
  pkce,
  SignedOutError,
} from "../src/bun/google-auth";
import type { SecretStore } from "../src/shared/types";

const client = { id: "cid", secret: "csecret" };

const memorySecrets = (initial: string | null = null) => {
  const box = { value: initial };
  const store: SecretStore = {
    get: async () => box.value,
    set: async (value) => void (box.value = value),
    delete: async () => void (box.value = null),
  };
  return { store, box };
};

/** A fake token endpoint: answers with `reply`, records each form body. */
const tokenEndpoint = (reply: () => Response) => {
  const forms: URLSearchParams[] = [];
  const fetcher = async (_input: string, init: RequestInit = {}) => {
    forms.push(new URLSearchParams(init.body as URLSearchParams));
    return reply();
  };
  return { fetcher, forms };
};

describe("google auth", () => {
  test("pkce sends the verifier's SHA-256 as the challenge", () => {
    const { verifier, challenge } = pkce();
    expect(challenge).toBe(createHash("sha256").update(verifier).digest("base64url"));
    const url = new URL(authUrl(client, "http://127.0.0.1:9", challenge, "st"));
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: "cid",
      redirect_uri: "http://127.0.0.1:9",
      code_challenge: challenge,
      code_challenge_method: "S256",
      scope: DRIVE_SCOPE,
      state: "st",
      access_type: "offline",
    });
  });

  test("sign-in takes the code from the loopback redirect and stores the refresh token", async () => {
    const { store, box } = memorySecrets();
    const { fetcher, forms } = tokenEndpoint(() =>
      Response.json({ access_token: "a1", expires_in: 3600, refresh_token: "r1" }),
    );
    const auth = createGoogleAuth(client, store, fetcher);
    let page = "";
    // Plays the browser: Google redirects back with the code and the state.
    const openBrowser = (url: string) => {
      const params = new URL(url).searchParams;
      const back = `${params.get("redirect_uri")}/?code=c1&state=${params.get("state")}`;
      void fetch(back).then(async (response) => (page = await response.text()));
      return true;
    };
    await auth.signIn(openBrowser, new AbortController().signal);
    expect(box.value).toBe("r1");
    expect(await auth.connected()).toBe(true);
    expect(Object.fromEntries(forms[0] ?? [])).toMatchObject({
      grant_type: "authorization_code",
      code: "c1",
      client_id: "cid",
      client_secret: "csecret",
    });
    expect(forms[0]?.get("code_verifier")).toBeTruthy();
    await Bun.sleep(10);
    expect(page).toContain("Google Drive is connected");
  });

  test("access tokens come from the refresh token and are reused until they expire", async () => {
    const { store } = memorySecrets("r1");
    const { fetcher, forms } = tokenEndpoint(() =>
      Response.json({ access_token: "a1", expires_in: 3600 }),
    );
    const auth = createGoogleAuth(client, store, fetcher);
    expect(await auth.tokens.get()).toBe("a1");
    expect(await auth.tokens.get()).toBe("a1");
    expect(forms).toHaveLength(1);
    expect(forms[0]?.get("refresh_token")).toBe("r1");
    auth.tokens.invalidate();
    await auth.tokens.get();
    expect(forms).toHaveLength(2);
  });

  test("an expired or revoked sign-in is forgotten", async () => {
    const { store, box } = memorySecrets("r1");
    const { fetcher } = tokenEndpoint(() =>
      Response.json(
        { error: "invalid_grant", error_description: "Token has been expired" },
        { status: 400 },
      ),
    );
    const auth = createGoogleAuth(client, store, fetcher);
    await expect(auth.tokens.get()).rejects.toBeInstanceOf(SignedOutError);
    expect(box.value).toBeNull();
    expect(await auth.connected()).toBe(false);
  });
});
