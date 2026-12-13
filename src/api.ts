import { managePasskeys, signInWithPasskey, supported } from "./passkeys.js";
import type { Catalog } from "./models.js";
import { forgetOfflineCopy } from "./offline.js";
import { $, errorMessage } from "./ui.js";

interface RuntimeConfig {
  apiOrigin: string;
}

interface UpdatePreferences { dismissed: string[]; muted: boolean }

interface Session {
  updates?: Record<string, UpdatePreferences>;
  token: string;
  expiresAt: number;
}

export interface Api {
  request<T>(path: string, options?: RequestInit): Promise<T>;
}

interface ConnectedApi {
  api: Api;
  catalog: Catalog;
  hosted?: boolean;
  updates?: (trip: string, value?: UpdatePreferences) => UpdatePreferences | undefined;
}

class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

function apiClient(origin: string, authorization?: string, onUnauthorized?: () => void): Api {
  return {
    async request<T>(path: string, options?: RequestInit): Promise<T> {
      const headers = new Headers(options?.headers);
      if (authorization) headers.set("Authorization", authorization);
      let response: Response;
      try {
        response = await fetch(new URL("/api/" + path, origin), {
          ...options,
          signal: options?.signal ?? AbortSignal.timeout(15_000),
          headers,
          cache: "no-store",
          redirect: "error",
          credentials: authorization ? "omit" : "same-origin",
        });
      } catch {
        throw new Error("Couldn’t reach Travel Journal. Check your connection and try again.");
      }
      if (!response.ok) {
        const result: { error?: string } = await response.json().catch(() => ({}));
        if (response.status === 401) onUnauthorized?.();
        throw new ApiError(result.error ?? "The itinerary service is unavailable.", response.status);
      }
      return await response.json() as T;
    },
  };
}

async function readConfig(): Promise<RuntimeConfig | undefined> {
  const response = await fetch("runtime.json", { cache: "no-store", signal: AbortSignal.timeout(8_000) });
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error("The site configuration could not load.");
  const config: RuntimeConfig = await response.json();
  const url = new URL(config.apiOrigin);
  if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
    throw new Error("The itinerary API must use an HTTPS origin.");
  }
  return { apiOrigin: url.origin };
}

function basicAuth(username: string, password: string) {
  const bytes = new TextEncoder().encode(username + ":" + password);
  return "Basic " + btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
}

function sessionStorageKey(origin: string) {
  return "travel-journal:session:" + origin;
}

function saveSession(origin: string, session?: Session) {
  try {
    const key = sessionStorageKey(origin);
    if (session) sessionStorage.setItem(key, JSON.stringify(session));
    else sessionStorage.removeItem(key);
  } catch {
    // This browser blocks session storage. The current page can still sign in.
  }
}

function storedSession(origin: string): Session | undefined {
  try {
    const data = JSON.parse(sessionStorage.getItem(sessionStorageKey(origin)) ?? "null") as Session | null;
    if (data && /^[0-9a-f]{64}$/.test(data.token) && Number.isSafeInteger(data.expiresAt) && data.expiresAt > Date.now()) return data;
  } catch {
    // Discard an unreadable or expired saved token.
  }
  saveSession(origin);
}

function signedIn(origin: string, session: Session, catalog: Catalog) {
  const authorization = "Bearer " + session.token;
  const button = $("sign-out") as HTMLButtonElement;
  const signingOut = () => {
    if (button.disabled) return false;
    button.disabled = true;
    saveSession(origin);
    return true;
  };
  const api = apiClient(origin, authorization, () => {
    if (signingOut()) location.reload();
  });
  void supported(apiClient(origin)).then(enabled => { if (enabled) managePasskeys(api); });
  button.hidden = false;
  button.onclick = async () => {
    if (!signingOut()) return;
    button.textContent = "Signing out…";
    try { forgetOfflineCopy(); } catch { /* Storage may be disabled. */ }
    try {
      await api.request("session/logout", { method: "POST", headers: { "X-Travel-Edit": "1" }, signal: AbortSignal.timeout(4000) });
    } catch {
      // The tab is signed out even if the server cannot be reached.
    } finally {
      location.reload();
    }
  };
  const updates = (trip: string, value?: UpdatePreferences) => {
    if (value) {
      session.updates = { ...session.updates, [trip]: value };
      if (storedSession(origin)?.token === session.token) saveSession(origin, session);
    }
    return session.updates?.[trip];
  };
  return { api, catalog, hosted: true, updates };
}

function signIn(apiOrigin: string, message = ""): Promise<ConnectedApi> {
  const section = $("sign-in");
  const form = section.querySelector("form");
  const username = section.querySelector<HTMLInputElement>("#sign-in-user");
  const password = section.querySelector<HTMLInputElement>("#sign-in-password");
  const submit = form?.querySelector("button");
  const status = $("sign-in-status");
  if (!form || !username || !password || !submit) throw new Error("Missing sign-in controls.");
  $("status").textContent = "";
  status.textContent = message;

  return new Promise((resolve) => {
    const passkey = $("passkey-login") as HTMLButtonElement;
    const anonymous = apiClient(apiOrigin);
    void supported(anonymous).then(enabled => { passkey.hidden = !enabled; });
    type Login = Session & { catalog: Catalog };
    const finish = async (login: () => Promise<Login>) => {
      if (submit.disabled) return;
      status.textContent = "";
      submit.disabled = passkey.disabled = true;
      try {
        const { catalog, token, expiresAt } = await login();
        const session = { token, expiresAt };
        saveSession(apiOrigin, session);
        form.reset();
        section.hidden = true;
        resolve(signedIn(apiOrigin, session, catalog));
      } catch (error) {
        status.textContent = errorMessage(error);
      } finally {
        submit.disabled = passkey.disabled = false;
      }
    };
    passkey.onclick = () => finish(() => signInWithPasskey<Login>(anonymous));
    form.addEventListener("submit", event => {
      event.preventDefault();
      void finish(() => apiClient(apiOrigin, basicAuth(username.value, password.value)).request<Login>("session", {
        method: "POST", headers: { "X-Travel-Edit": "1" },
      }));
    });
    section.hidden = false;
  });
}

export async function connectApi(): Promise<ConnectedApi> {
  const config = await readConfig();
  if (config) {
    const origin = config.apiOrigin;
    const session = storedSession(origin);
    if (!session) return signIn(origin);
    try {
      const catalog = await apiClient(origin, "Bearer " + session.token).request<Catalog>("catalog");
      return signedIn(origin, session, catalog);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        saveSession(origin);
        return signIn(origin, "Your session ended. Sign in to continue.");
      }
      return signIn(origin, errorMessage(error));
    }
  }
  const api = apiClient(location.origin);
  return { api, catalog: await api.request<Catalog>("catalog") };
}
