import type { Catalog } from "./models.js";
import { $, errorMessage } from "./ui.js";

interface RuntimeConfig {
  apiOrigin: string;
}

export interface Api {
  request<T>(path: string, options?: RequestInit): Promise<T>;
}

function apiClient(origin: string, authorization?: string): Api {
  return {
    async request<T>(path: string, options?: RequestInit): Promise<T> {
      const headers = new Headers(options?.headers);
      if (authorization) headers.set("Authorization", authorization);
      let response: Response;
      try {
        response = await fetch(new URL("/api/" + path, origin), {
          ...options,
          headers,
          cache: "no-store",
          redirect: "error",
          credentials: authorization ? "omit" : "same-origin",
        });
      } catch {
        throw new Error("Couldn’t reach Travel Journal. Check your connection and try again.");
      }
      if (!response.ok) {
        if (response.status === 401) throw new Error("The username or password was not accepted.");
        const result: { error?: string } = await response.json().catch(() => ({}));
        throw new Error(result.error ?? "The itinerary service is unavailable.");
      }
      return await response.json() as T;
    },
  };
}

async function readConfig(): Promise<RuntimeConfig | undefined> {
  const response = await fetch("runtime.json", { cache: "no-store" });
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

function signIn(apiOrigin: string): Promise<{ api: Api; catalog: Catalog }> {
  const section = $("sign-in");
  const form = section.querySelector("form");
  const username = section.querySelector<HTMLInputElement>("#sign-in-user");
  const password = section.querySelector<HTMLInputElement>("#sign-in-password");
  const submit = form?.querySelector("button");
  const status = $("sign-in-status");
  if (!form || !username || !password || !submit) throw new Error("Missing sign-in controls.");
  $("status").textContent = "";

  return new Promise((resolve) => {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      status.textContent = "";
      submit.disabled = true;
      try {
        const api = apiClient(apiOrigin, basicAuth(username.value, password.value));
        const catalog = await api.request<Catalog>("catalog");
        form.reset();
        section.hidden = true;
        const signOut = $("sign-out");
        signOut.hidden = false;
        signOut.addEventListener("click", () => location.reload());
        resolve({ api, catalog });
      } catch (error) {
        status.textContent = errorMessage(error);
      } finally {
        submit.disabled = false;
      }
    });
    section.hidden = false;
  });
}

export async function connectApi(): Promise<{ api: Api; catalog: Catalog }> {
  const config = await readConfig();
  if (config) return signIn(config.apiOrigin);
  const api = apiClient(location.origin);
  return { api, catalog: await api.request<Catalog>("catalog") };
}
