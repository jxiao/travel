import { importJWK, SignJWT, base64url } from "jose";
import { accountKey, parseAccounts } from "./auth.js";
import { ApiError, loadCatalog, loadTrip, snapshot } from "./store.js";
import { tripToday } from "../src/schedule.js";
import type { Trip, SharedPlan } from "../src/models.js";

export interface PushEnv {
  TRAVEL_DB: D1Database;
  TRAVEL_ACCOUNTS?: string;
  PUSH_ENROLL?: string;
  PUSH_DELIVER?: string;
  PUSH_PUBLIC_KEY?: string;
  PUSH_PRIVATE_JWK?: string;
  PUSH_CONTACT?: string;
  PUSH_PILOT_USER?: string;
  PUSH_PILOT_DELIVER?: string;
}
export async function pilotOwner(env: PushEnv) {
  if (!env.PUSH_PILOT_USER || !env.PUSH_PRIVATE_JWK || !env.PUSH_PUBLIC_KEY ||
      !env.PUSH_CONTACT?.startsWith("mailto:")) return undefined;
  const account = parseAccounts(env.TRAVEL_ACCOUNTS).find(a => a.username === env.PUSH_PILOT_USER);
  return account && accountKey(account);
}
interface Device {
  id: string;
  owner: string;
  trip: string;
  endpoint: string;
  zone: string;
  muted: number;
  expires: number;
  baseline: string;
  auth: string;
}
const dayMs = 86400000;
export function allowedEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2048) return false;
  return /^https:\/\/web\.push\.apple\.com\/[A-Za-z0-9_-]+$/.test(value) && !/\s/.test(value);
}
function hourAt(zone: string, now: number) {
  return Number(
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: zone }).format(now),
  );
}
function upcomingDeadline(date: string, time: string, zone: string, now: number) {
  const local = tripToday(zone, new Date(now));
  const ahead = Date.parse(date) - Date.parse(local);
  if (ahead !== 0) return ahead > 0 && ahead <= dayMs;
  const clock = new Intl.DateTimeFormat("en-GB", {timeZone: zone, hour: "2-digit", minute: "2-digit",
    hourCycle: "h23"}).format(now);
  return clock < time;
}
function signals(trip: Trip, plan: SharedPlan, now: number) {
  const states = new Map(plan.activityStates?.map((x) => [x.activity, x.state]));
  const moves = new Map(plan.moves.map((x) => [x.activity, x]));
  const reservations = new Map(plan.reservations?.map((x) => [x.activity, x.reservation]));
  const dates = new Map<string, string>();
  const versions: Record<string, string> = {};
  const deadlines = new Set<string>();
  const stops = [
    ...trip.activities.map((a) => ({
      id: a.id,
      date: moves.get(a.id)?.day ?? a.date,
      period: moves.get(a.id)?.period ?? a.period,
      status: reservations.get(a.id) ?? a.status,
      opens: a.bookingOpens,
    })),
    ...plan.additions.map((a) => ({
      id: "saved:" + a.place,
      date: a.day,
      period: a.period,
      status: reservations.get("saved:" + a.place) ?? "Planned",
      opens: undefined,
    })),
  ];
  for (const a of stops) {
    const state = states.get(a.id) ?? "";
    dates.set(a.id, a.date);
    versions[a.id] = JSON.stringify([a.date, a.period, a.status, state]);
    if (a.opens && a.status === "Needs booking" && state !== "booked" && state !== "skipped") {
      if (upcomingDeadline(a.opens.date, a.opens.time, a.opens.zone, now)) deadlines.add("booking:" + a.id + ":" + a.opens.date);
    }
  }
  for (const task of trip.tasks) {
    if (!task.bookingActivity || !task.deadline) continue;
    const linked = stops.find((stop) => stop.id === task.bookingActivity);
    const done = plan.checklist?.find((row) => row.task === task.id)?.done ?? task.status === "Done";
    if (
      !linked ||
      linked.status !== "Needs booking" ||
      done ||
      task.status === "Canceled" ||
      ["booked", "skipped"].includes(states.get(linked.id) ?? "")
    )
      continue;
    if (upcomingDeadline(task.deadline.date, task.deadline.time, task.deadline.zone, now)) deadlines.add("deadline:" + task.id + ":" + task.deadline.date);
  }
  return { versions, dates, deadlines };
}
function audit(db: D1Database, d: Pick<Device, "id" | "owner" | "trip">, action: string, now: number) {
  return db.prepare("INSERT INTO push_consent VALUES(?,?,?,?,?)").bind(d.id, d.owner, d.trip, action, now);
}
async function remove(db: D1Database, d: Device, action: string) {
  await db.batch([
    db.prepare("DELETE FROM push_devices WHERE id=? AND owner=? AND trip=?").bind(d.id, d.owner, d.trip),
    audit(db, d, action, Date.now()),
  ]);
}
async function hasConsent(db: D1Database, d: Device, pilot: boolean, general: boolean) {
  return Boolean(await db.prepare(`SELECT 1 FROM push_consent WHERE device=? AND owner=? AND trip=?
    AND ((action='pilot-consent' AND ?=1) OR (action='apple-consent-v1' AND ?=1))`)
    .bind(d.id, d.owner, d.trip, Number(pilot), Number(general)).first());
}
export async function managePush(env: PushEnv, owner: string, trip: Trip, data: Record<string, unknown>) {
  const db = env.TRAVEL_DB,
    now = Date.now();
  const { endpoint, action } = data;
  if (!allowedEndpoint(endpoint)) throw new ApiError(400, "Unsupported push service.");
  const d = await db
    .prepare("SELECT * FROM push_devices WHERE endpoint=? AND owner=? AND trip=?")
    .bind(endpoint, owner, trip.id)
    .first<Device>();
  if (d && data.auth !== d.auth) throw new ApiError(403, "Use this device’s own subscription.");
  const pilot = owner === await pilotOwner(env);
  const general = env.PUSH_ENROLL === "1";
  if (action === "status") return {
    enabled: Boolean(d && d.expires > now && await hasConsent(db, d, true, true)), muted: Boolean(d?.muted)
  };
  if (action === "disable") {
    if (d) await remove(db, d, "revoked");
    return { enabled: false };
  }
  const consented = d && await hasConsent(db, d, pilot, general);
  if (action === "test") {
    if (!pilot && !general) throw new ApiError(403, "Notification testing is off.");
    if (!consented || d.muted || d.expires <= now)
      throw new ApiError(403, "Enable notifications on this device first.");
    return testDevice(env, d);
  }
  if ((!pilot && env.PUSH_ENROLL !== "1") || !env.PUSH_PUBLIC_KEY) throw new ApiError(403, "Device enrollment is off.");
  if (action === "mute" || action === "resume") {
    if (!consented) throw new ApiError(404, "Device not enrolled.");
    const baseline = signals(trip, await snapshot(db, trip.id), now).versions;
    await db.batch([
      db
        .prepare("UPDATE push_devices SET muted=?, baseline=? WHERE id=?")
        .bind(Number(action === "mute"), JSON.stringify(baseline), d.id),
      db.prepare("UPDATE push_events SET attempts=3 WHERE device=?").bind(d.id),
      audit(db, d, action, now),
    ]);
    return { enabled: true, muted: action === "mute" };
  }
  if (
    action !== "enable" ||
    data.consent !== true ||
    typeof data.zone !== "string" ||
    typeof data.auth !== "string" ||
    !/^[\w-]{22}$/.test(data.auth) ||
    typeof data.p256dh !== "string" ||
    !/^[\w-]{87}$/.test(data.p256dh) ||
    base64url.decode(data.p256dh)[0] !== 4
  )
    throw new ApiError(400, "A valid device subscription and consent are required.");
  try {
    await crypto.subtle.importKey(
      "raw",
      Uint8Array.from(base64url.decode(data.p256dh)),
      { name: "ECDH", namedCurve: "P-256" },
      false,
      [],
    );
  } catch {
    throw new ApiError(400, "Invalid device key.");
  }
  try {
    hourAt(data.zone, now);
  } catch {
    throw new ApiError(400, "Choose a valid time zone.");
  }
  if (consented && d.expires > now) return { enabled: true, muted: Boolean(d.muted) };
  if (d) await remove(db, d, "expired");
  const id = crypto.randomUUID();
  const current = signals(trip, await snapshot(db, trip.id), now);
  const expiry =
    typeof data.expirationTime === "number"
      ? Math.min(now + 180 * dayMs, data.expirationTime)
      : now + 180 * dayMs;
  if (!Number.isSafeInteger(expiry) || expiry <= now) throw new ApiError(400, "Device subscription expired.");
  try {
    await db.batch([
      db
        .prepare(
          "INSERT INTO push_devices(id,owner,trip,endpoint,p256dh,auth,zone,consented,baseline,expires) VALUES(?,?,?,?,?,?,?,?,?,?)",
        )
        .bind(
          id,
          owner,
          trip.id,
          endpoint,
          data.p256dh,
          data.auth,
          data.zone,
          now,
          JSON.stringify(current.versions),
          expiry,
        ),
      audit(db, { id, owner, trip: trip.id }, pilot ? "pilot-consent" : "apple-consent-v1", now),
    ]);
  } catch {
    throw new ApiError(409, "Could not enroll this device for this trip.");
  }
  return { enabled: true, muted: false };
}

async function testDevice(env: PushEnv, d: Device) {
  const now = Date.now();
  const db = env.TRAVEL_DB;
  const claim = await db.prepare(`INSERT INTO push_consent(device,owner,trip,action,at)
    SELECT ?,?,?,'test',? WHERE NOT EXISTS
    (SELECT 1 FROM push_consent WHERE owner=? AND action='test' AND at>?)`)
    .bind(d.id, d.owner, d.trip, now, d.owner, now - 60000).run();
  if (!claim.meta.changes) throw new ApiError(429, "Wait a minute before testing again.");
  // Keep a brief lock-screen window within this one request. Never queue a retry.
  await new Promise(resolve => setTimeout(resolve, 5000));
  const eligible = async () => Boolean(await db.prepare(
    "SELECT 1 FROM push_devices WHERE id=? AND owner=? AND trip=? AND muted=0 AND expires>?")
    .bind(d.id, d.owner, d.trip, Date.now()).first());
  let status: number;
  try {
    status = await sendDevice(env, d.endpoint, eligible);
  } catch {
    throw new ApiError(502, "Push service acceptance could not be confirmed.");
  }
  if (status === 404 || status === 410) {
    await remove(db, d, "provider-expired");
    throw new ApiError(410, "Subscription expired. Disable and enable this device again.");
  }
  if (status !== 201) throw new ApiError(409, status === 204 ? "Test canceled." : "Push service did not accept the test.");
  return { accepted: true };
}

// RFC 8030 payload-free push: the service worker supplies all visible text locally.
export async function sendDevice(env: PushEnv, endpoint: string, stillConsented: () => Promise<boolean>) {
  if (
    !allowedEndpoint(endpoint) ||
    !env.PUSH_PRIVATE_JWK ||
    !env.PUSH_PUBLIC_KEY ||
    !env.PUSH_CONTACT?.startsWith("mailto:")
  )
    throw new Error("Missing delivery configuration.");
  const jwk = JSON.parse(env.PUSH_PRIVATE_JWK);
  const key = await importJWK(jwk, "ES256");
  const token = await new SignJWT({ sub: env.PUSH_CONTACT })
    .setProtectedHeader({ alg: "ES256", typ: "JWT" })
    .setAudience(new URL(endpoint).origin)
    .setExpirationTime("5m")
    .sign(key);
  if (!(await stillConsented())) return 204;
  return (
    await fetch(endpoint, {
      method: "POST",
      // Return 3xx to the caller without forwarding the VAPID header.
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: "vapid t=" + token + ", k=" + env.PUSH_PUBLIC_KEY,
        TTL: "0",
        Urgency: "normal",
      },
    })
  ).status;
}

export async function deliver(env: PushEnv, send = sendDevice, now = Date.now()) {
  const pilot = env.PUSH_PILOT_DELIVER === "1" ? await pilotOwner(env) : undefined;
  const general = env.PUSH_DELIVER === "1" && env.PUSH_ENROLL === "1";
  if (!general && !pilot) return;
  const db = env.TRAVEL_DB;
  const owners = new Set(await Promise.all(parseAccounts(env.TRAVEL_ACCOUNTS).map(accountKey)));
  const catalog = await loadCatalog(db);
  for (const d of (await db.prepare("SELECT * FROM push_devices").all<Device>()).results) {
    if (!allowedEndpoint(d.endpoint) || !await hasConsent(db, d, d.owner === pilot, general)) continue;
    if (d.expires <= now || !owners.has(d.owner) || !catalog.trips.some((t) => t.id === d.trip)) {
      await remove(db, d, "expired");
      continue;
    }
    if (d.muted) continue;
    const trip = await loadTrip(db, d.trip);
    const { versions, dates, deadlines } = signals(trip, await snapshot(db, d.trip), now);
    const old = JSON.parse(d.baseline) as Record<string, string>;
    const today = tripToday(trip.timezone, new Date(now));
    const valid = new Set(deadlines);
    const fresh = new Set(deadlines);
    for (const [id, date] of dates) {
      const ahead = Date.parse(date) - Date.parse(today);
      if (ahead < 0 || ahead > 7 * dayMs) continue;
      const event = "change:" + id + ":" + versions[id];
      valid.add(event);
      if (versions[id] !== old[id]) fresh.add(event);
    }
    await db.batch([
      ...Array.from(fresh, (event) =>
        db
          .prepare("INSERT OR IGNORE INTO push_events(device,event,expires) VALUES(?,?,?)")
          .bind(d.id, event, now + 2 * dayMs),
      ),
      db
        .prepare("UPDATE push_devices SET baseline=? WHERE id=? AND baseline=?")
        .bind(JSON.stringify(versions), d.id, d.baseline),
    ]);
    const hour = hourAt(d.zone, now);
    if (hour < 8 || hour >= 21) continue;
    const pending = await db
      .prepare("SELECT event FROM push_events WHERE device=? AND attempts<3 AND expires>? AND next_try<=?")
      .bind(d.id, now, now)
      .all<{ event: string }>();
    const eligible = pending.results.filter((x) => valid.has(x.event));
    if (!eligible.length) continue;
    // Claim before external I/O. Unknown delivery outcomes stay terminal, avoiding duplicate notifications.
    const claimed = await db.batch(
      eligible.map(({ event }) =>
        db
          .prepare(
            `UPDATE push_events SET attempts=attempts+1,next_try=expires
      WHERE device=? AND event=? AND next_try<=? AND attempts<3 AND EXISTS
      (SELECT 1 FROM push_devices WHERE id=? AND muted=0 AND expires>?)`,
          )
          .bind(d.id, event, now, d.id, now),
      ),
    );
    if (!claimed.some((x) => x.meta.changes)) continue;
    let status: number;
    try {
      status = await send(env, d.endpoint, async () => {
        const check = await db
          .prepare("SELECT 1 FROM push_devices WHERE id=? AND owner=? AND trip=? AND muted=0 AND expires>?")
          .bind(d.id, d.owner, d.trip, Date.now())
          .first();
        return Boolean(check) && hourAt(d.zone, Date.now()) >= 8 && hourAt(d.zone, Date.now()) < 21;
      });
    } catch {
      continue;
    }
    if (status === 404 || status === 410) {
      await remove(db, d, "provider-expired");
      continue;
    }
    if (status === 429 || status === 503) {
      await db.batch(
        eligible.flatMap(({ event }, i) =>
          claimed[i].meta.changes
            ? [
                db
                  .prepare("UPDATE push_events SET next_try=? WHERE device=? AND event=?")
                  .bind(now + 60 * 60000, d.id, event),
              ]
            : [],
        ),
      );
    }
  }
  await db.prepare("DELETE FROM push_events WHERE expires<=?").bind(now).run();
}
