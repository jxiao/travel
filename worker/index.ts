import { deliver, managePush, pilotOwner, type PushEnv } from "./push.js";
import { passkeys } from "./passkeys.js";
import { sessionIdentity, authenticatePassword, authenticateSession, createSession, parseAccounts } from "./auth.js";
import { ApiError, loadCatalog, loadTrip, snapshot, update } from "./store.js";
import { answerTripQuestion } from "./chat.js";

interface Env extends PushEnv {
  TRAVEL_PASSKEYS?: string;
  TRAVEL_DB: D1Database;
  TRAVEL_FRONTEND_ORIGIN: string;
  TRAVEL_ACCOUNTS?: string;
  TRAVEL_MAPS_BROWSER_KEY?: string;
  TRAVEL_MAPS_MAP_ID?: string;
  OPENAI_API_KEY?: string;
  TRAVEL_OPENAI_MODEL?: string;
}

function headersFor(origin: string | null, allowed: string) {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    Vary: "Origin",
  });
  if (origin && origin === allowed) headers.set("Access-Control-Allow-Origin", allowed);
  return headers;
}

async function body(request: Request): Promise<Record<string, unknown>> {
  if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json") {
    throw new ApiError(415, "Send a JSON itinerary update.");
  }
  if (request.headers.get("X-Travel-Edit") !== "1") {
    throw new ApiError(403, "This request must come from the itinerary.");
  }
  if (Number(request.headers.get("Content-Length")) > 16_384) {
    throw new ApiError(413, "The itinerary update is too large.");
  }
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).length > 16_384) throw new ApiError(413, "The itinerary update is too large.");
    const data: unknown = JSON.parse(text);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
    return data as Record<string, unknown>;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "Invalid itinerary update.");
  }
}

export default {
  async scheduled(_event: ScheduledController, env: Env) { await deliver(env); },
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const path = new URL(request.url).pathname;
    const origin = request.headers.get("Origin");
    const headers = headersFor(origin, env.TRAVEL_FRONTEND_ORIGIN);
    const json = (data: unknown, status = 200) => Response.json(data, { status, headers });
    if (path === "/healthz" && request.method === "GET") return json({ status: "ok" });
    if (!path.startsWith("/api/")) return json({ error: "Endpoint not found." }, 404);
    if (origin && origin !== env.TRAVEL_FRONTEND_ORIGIN) return json({ error: "Origin not allowed." }, 403);
    if (request.method === "OPTIONS" && origin) {
      headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Travel-Edit");
      return new Response(null, { status: 204, headers });
    }
    if (!["GET", "POST"].includes(request.method)) return json({ error: "Method not allowed." }, 405);

    const accounts = parseAccounts(env.TRAVEL_ACCOUNTS);
    if (!accounts.length) return json({ error: "Sign-in has not been configured." }, 503);
    try {
      const authorization = request.headers.get("Authorization");
      if (env.TRAVEL_PASSKEYS === "1" && origin === env.TRAVEL_FRONTEND_ORIGIN && origin?.startsWith("https://") &&
          path.startsWith("/api/passkeys/")) {
        if (path === "/api/passkeys/support" && request.method === "GET") return json({ enabled: true });
        if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
        return json(await passkeys(env.TRAVEL_DB, accounts, authorization, origin, path.slice("/api/passkeys/".length), await body(request)));
      }
      if (path === "/api/session" || path === "/api/session/logout") {
        if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
        if (request.headers.get("X-Travel-Edit") !== "1") return json({ error: "Request not allowed." }, 403);
        if (path === "/api/session") {
          const account = await authenticatePassword(authorization, accounts);
          if (!account) return json({ error: "The username or password was not accepted." }, 401);
          const catalog = await loadCatalog(env.TRAVEL_DB);
          const session = await createSession(env.TRAVEL_DB, account);
          return json({ ...session, catalog });
        }
        const hash = await authenticateSession(env.TRAVEL_DB, authorization, accounts);
        if (hash) await env.TRAVEL_DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hash).run();
        return json({ ok: true });
      }
      const push = /^\/api\/push\/([a-z0-9-]+)$/.exec(path);
      if (push) {
        const session = await sessionIdentity(env.TRAVEL_DB, authorization, accounts);
        if (!session) return json({error:"Sign in to manage device notifications."},401);
        if (request.method !== "POST" || origin !== env.TRAVEL_FRONTEND_ORIGIN) return json({error:"Request not allowed."},403);
        const catalog = await loadCatalog(env.TRAVEL_DB);
        if (!catalog.trips.some(t=>t.id===push[1])) throw new ApiError(404,"Trip not found.");
        const data = await body(request);
        const result = managePush(env,session.owner,await loadTrip(env.TRAVEL_DB,push[1]),data);
        if (data.action === "test") ctx.waitUntil(result.then(() => {}, () => {}));
        return json(await result);
      }
      const feedback = /^\/api\/feedback\/([a-z0-9-]+)$/.exec(path);
      if (feedback) {
        const session = await sessionIdentity(env.TRAVEL_DB, authorization, accounts);
        if (!session) return json({ error: "Sign in to view feedback." }, 401);
        const trip = await loadTrip(env.TRAVEL_DB, feedback[1]);
        if (request.method === "GET") return json((await env.TRAVEL_DB.prepare(
          "SELECT note,created,stop FROM trip_feedback WHERE trip=? AND owner=? ORDER BY created DESC LIMIT 100"
        ).bind(trip.id, session.owner).all()).results);
        const { id, note, stop } = await body(request);
        if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id) || typeof note !== "string" || !note.trim() || note.length > 1000)
          throw new ApiError(400, "Enter a note of up to 1,000 characters.");
        if (stop !== undefined && !(typeof stop === "string" && (trip.activities.some(a => a.id === stop) ||
          (stop.startsWith("saved:") && await env.TRAVEL_DB.prepare(
            "SELECT 1 FROM additions WHERE trip=? AND place=? UNION ALL SELECT 1 FROM ideas WHERE trip=? AND id=? AND day IS NOT NULL"
          ).bind(trip.id,stop.slice(6),trip.id,stop.slice(6)).first())))) throw new ApiError(404, "Stop not found.");
        await env.TRAVEL_DB.prepare("INSERT OR IGNORE INTO trip_feedback(id,trip,owner,stop,note,created) VALUES(?,?,?,?,?,?)")
          .bind(id,trip.id,session.owner,stop ?? null,note.trim(),Date.now()).run();
        return json({ ok: true });
      }
      if (!await authenticateSession(env.TRAVEL_DB, authorization, accounts) && !await authenticatePassword(authorization, accounts)) {
        return json({ error: "Sign in to view this trip." }, 401);
      }
      if (request.method === "GET") {
        if (path === "/api/catalog") return json(await loadCatalog(env.TRAVEL_DB));
        if (path === "/api/config") {
          const pilot = await pilotOwner(env);
          const session = await sessionIdentity(env.TRAVEL_DB, authorization, accounts);
          const canEnroll = Boolean(session && (env.PUSH_ENROLL === "1" || session.owner === pilot));
          return json({
          pushTest: canEnroll,
          pushPublicKey: env.PUSH_PUBLIC_KEY,
          pushEnrollment: canEnroll,
          maps: { key: env.TRAVEL_MAPS_BROWSER_KEY ?? "", mapId: env.TRAVEL_MAPS_MAP_ID ?? "" },
          chat: Boolean(env.OPENAI_API_KEY),
        });
        }
      }
      const match = path.match(/^\/api\/(trip|plan|chat)\/([a-z0-9-]+)$/);
      if (!match) return json({ error: "Endpoint not found." }, 404);
      const [, resource, id] = match;
      if (resource === "trip" && request.method !== "GET") return json({ error: "Method not allowed." }, 405);
      if (resource === "chat" && request.method !== "POST") return json({ error: "Method not allowed." }, 405);
      const trip = await loadTrip(env.TRAVEL_DB, id);
      if (resource === "trip") return json(trip);
      if (resource === "chat") {
        if (!env.OPENAI_API_KEY) return json({ error: "Trip chat hasn’t been configured." }, 503);
        const data = await body(request);
        return json(await answerTripQuestion(env.OPENAI_API_KEY, env.TRAVEL_OPENAI_MODEL ?? "gpt-5-mini", trip,
          await snapshot(env.TRAVEL_DB, id), data.messages));
      }
      if (request.method === "POST") await update(env.TRAVEL_DB, trip, await body(request));
      return json(await snapshot(env.TRAVEL_DB, id));
    } catch (error) {
      if (error instanceof ApiError) return json({ error: error.message }, error.status);
      return json({ error: "The itinerary service is unavailable." }, 503);
    }
  },
} satisfies ExportedHandler<Env>;
