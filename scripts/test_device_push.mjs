// Node 24. Exercise production queue SQL against SQLite and a sender with no network access.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { build } from "esbuild";
import vm from "node:vm";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const bundled = await build({
  stdin: {
    contents: 'export * from "./worker/push.ts"; export {accountKey} from "./worker/auth.ts"',
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: "browser",
  format: "esm",
  write: false,
});
const { managePush, deliver, accountKey, allowedEndpoint, sendDevice } = await import(
  "data:text/javascript;base64," + Buffer.from(bundled.outputFiles[0].text).toString("base64")
);
const sqlite = new DatabaseSync(":memory:");
for (const file of readdirSync("worker/migrations").sort())
  sqlite.exec(readFileSync("worker/migrations/" + file, "utf8"));
const db = {
  prepare(sql) {
    const statement = sqlite.prepare(sql);
    const query = (args = []) => ({
      bind: (...values) => query(values),
      first: (column) => {
        const row = statement.get(...args);
        return column ? row?.[column] : row;
      },
      all: () => ({ results: statement.all(...args) }),
      run: () => ({ meta: { changes: statement.run(...args).changes } }),
      execute: () => ({
        results: statement.all(...args),
        meta: { changes: sqlite.prepare("SELECT changes() n").get().n },
      }),
    });
    return query();
  },
  batch(statements) {
    sqlite.exec("BEGIN");
    try {
      const result = statements.map((s) => s.execute());
      sqlite.exec("COMMIT");
      return result;
    } catch (e) {
      sqlite.exec("ROLLBACK");
      throw e;
    }
  },
};
const now = Date.now(),
  noon = new Date(now);
noon.setUTCHours(13, 0, 0, 0);
const date = noon.toISOString().slice(0, 10);
const trip = JSON.parse(readFileSync("examples/trips/sample.json"));
trip.activities[1].date = date;
trip.activities[1].status = "Needs booking";
trip.activities[1].bookingOpens = { date, time: "14:00", zone: "UTC" };
sqlite.prepare("INSERT INTO trip_seeds VALUES(?,?)").run(trip.id, JSON.stringify(trip));
sqlite.prepare("INSERT INTO trip_catalog VALUES(1,?)").run(readFileSync("examples/trips/trips.json", "utf8"));
const accounts = [
  { username: "first", digest: "a".repeat(64) },
  { username: "second", digest: "b".repeat(64) },
];
const owner = await accountKey(accounts[0]),
  other = await accountKey(accounts[1]);
const env = {
  TRAVEL_DB: db,
  TRAVEL_ACCOUNTS: JSON.stringify(accounts),
  PUSH_ENROLL: "1",
  PUSH_DELIVER: "1",
  PUSH_PUBLIC_KEY: "test",
};
const endpoint = "https://web.push.apple.com/fictional-test-only";
const keys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
const enroll = {
  action: "enable",
  endpoint,
  consent: true,
  zone: "UTC",
  p256dh: Buffer.from(await crypto.subtle.exportKey("raw", keys.publicKey)).toString("base64url"),
  auth: Buffer.alloc(16, 1).toString("base64url"),
};
const manage = (action, who = owner, t = trip) => managePush(env, who, t, { ...enroll, action });
for (const url of [
  "https://example.test/path",
  "https://web.push.apple.com.evil.test/key",
  "https://web.push.apple.com/key?x=1",
  "https://u@web.push.apple.com/key",
  "http://fcm.googleapis.com/fcm/send/x",
  "https://fcm.googleapis.com/fcm/send/x",
  "https://updates.push.services.mozilla.com/wpush/v2/x",
])
  assert.equal(allowedEndpoint(url), false);
await assert.rejects(managePush(env, owner, trip, { ...enroll, consent: false }));
await manage("enable");
await manage("enable");
assert.equal(sqlite.prepare("select count(*) n from push_consent").get().n, 1);
assert.equal((await manage("status", other)).enabled, false);
assert.equal((await manage("status", owner, { ...trip, id: "another" })).enabled, false);
await assert.rejects(manage("enable", other));
await manage("disable", other);
let sends = 0,
  result = 201;
const sender = async (_env, url) => {
  assert.equal(url, endpoint);
  sends++;
  return result;
};
const tick = (when = noon.getTime()) => deliver(env, sender, when);
await deliver({ ...env, PUSH_DELIVER: "0" }, sender, noon.getTime());
await tick(noon.getTime() - 12 * 3600000);
assert.equal(sends, 0);
await tick();
await tick();
assert.equal(sends, 1);
sqlite.prepare("insert into moves values(?,?,?,?)").run(trip.id, trip.activities[1].id, date, "Evening");
await manage("mute");
await tick();
await manage("resume");
await tick();
assert.equal(sends, 1);
sqlite.prepare("update moves set period='Morning'").run();
result = 503;
await tick();
await tick();
assert.equal(sends, 2);
await tick(noon.getTime() + 3600000);
await tick(noon.getTime() + 7200000);
await tick(noon.getTime() + 10800000);
assert.equal(sends, 4);
sqlite.prepare("update moves set period='Evening'").run();
result = 410;
await tick();
assert.equal(sends, 5);
assert.equal((await manage("status")).enabled, false);
await manage("enable");
await manage("disable");
await tick();
assert.equal(sends, 5);
assert.equal(sqlite.prepare("select count(*) n from push_events").get().n, 0);
const vapid = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
  "sign",
  "verify",
]);
const orig = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  assert.equal(url, endpoint);
  assert.equal(init.redirect, "manual");
  assert.equal(init.body, undefined);
  const jwt = init.headers.Authorization.match(/^vapid t=(.*), k=/)[1];
  const [header, body, sig] = jwt.split(".");
  assert(
    await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      vapid.publicKey,
      Buffer.from(sig, "base64url"),
      Buffer.from(header + "." + body),
    ),
  );
  assert.equal(JSON.parse(Buffer.from(body, "base64url")).aud, new URL(endpoint).origin);
  return new Response(null, { status: 201 });
};
await sendDevice(
  {
    ...env,
    PUSH_PRIVATE_JWK: JSON.stringify(await crypto.subtle.exportKey("jwk", vapid.privateKey)),
    PUSH_CONTACT: "mailto:test@example.invalid",
  },
  endpoint,
  async () => true,
);
// Only an explicitly enrolled pilot device can request a real provider POST.
const pilot = { ...env, PUSH_ENROLL: "0", PUSH_DELIVER: "0", PUSH_PILOT_USER: "first",
  PUSH_PRIVATE_JWK: JSON.stringify(await crypto.subtle.exportKey("jwk", vapid.privateKey)),
  PUSH_CONTACT: "mailto:test@example.invalid" };
const pilotAction = (action, extra={}, who=owner) =>
  managePush(pilot, who, trip, { ...enroll, action, ...extra });
await assert.rejects(pilotAction("test"));
await assert.rejects(pilotAction("enable", {}, other));
await pilotAction("enable");
await assert.rejects(pilotAction("test", {auth: "wrong"}));
await assert.rejects(pilotAction("test", {}, other));
await assert.rejects(pilotAction("test", {endpoint: endpoint+"another"}));
assert.deepEqual(await pilotAction("test"), {accepted:true});
await assert.rejects(pilotAction("test"), /minute/);
sqlite.exec("DELETE FROM push_consent WHERE action='test'");
globalThis.fetch = async () => new Response(null, {status:503});
await assert.rejects(pilotAction("test"), /did not accept/);
sqlite.exec("DELETE FROM push_consent WHERE action='test'");
const pending = pilotAction("test");
await new Promise(r=>setTimeout(r, 50));
await pilotAction("disable");
await assert.rejects(pending, /canceled/);
await assert.rejects(pilotAction("test"));
await pilotAction("enable");
let pilotSends=0;
const countSend = async () => { pilotSends++; return 201; };
await deliver(pilot,countSend,noon.getTime());
assert.equal(pilotSends,0);
pilot.PUSH_PILOT_DELIVER="1";
await deliver(pilot,countSend,noon.getTime()+2*3600000);
assert.equal(pilotSends,0); // The 14:00 opening has passed.
await deliver(pilot,countSend,noon.getTime());
await deliver(pilot,countSend,noon.getTime());
assert.equal(pilotSends,1);
// Rolling out general enrollment must retain the pilot row and its sent-event history.
const shared = { ...pilot, PUSH_ENROLL: "1", PUSH_DELIVER: "1" };
const secondEndpoint = endpoint + "-second";
const act = (action, who=other, extra={}) =>
  managePush(shared, who, trip, {...enroll, endpoint:secondEndpoint, action, ...extra});
assert.equal((await managePush(shared, owner, trip, {...enroll,action:"status"})).enabled,true);
await act("enable");
await assert.rejects(act("disable",other,{auth:"incorrect"}));
await assert.rejects(act("resume",other,{auth:"incorrect"}));
await assert.rejects(act("test",owner));
await assert.rejects(act("enable",other,{endpoint:"https://fcm.googleapis.com/fcm/send/x"}));
let targeted=[];
const record = async (_env, url) => {targeted.push(url); return 201;};
await deliver(shared,record,noon.getTime());
assert.deepEqual(targeted,[secondEndpoint]);
sqlite.prepare("update push_consent set action='consent-v1' where action='apple-consent-v1' and owner=?").run(other);
sqlite.exec("delete from push_events where device in (select device from push_consent where action='consent-v1')");
await deliver(shared,record,noon.getTime());
assert.deepEqual(targeted,[secondEndpoint]);
assert.equal((await act("status")).enabled,false);
await assert.rejects(act("test"));
await act("enable");
assert.equal((await act("status")).enabled,true);
await act("disable");
await deliver(shared,record,noon.getTime());
assert.deepEqual(targeted,[secondEndpoint]);
await pilotAction("disable");
globalThis.fetch = orig;
// Exercise native workerd Request construction; mocking global fetch skips this step.
const compat = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
const runtimeScript = bundled.outputFiles[0].text + `
export default { async fetch(req, env) {
  const status = await sendDevice(env, "https://web.push.apple.com/fixture", async () => true);
  return new Response(String(status));
} };`;
let providerStatus = 201;
const seen = [];
const runtime = new Miniflare(convertV4MiniflareOptions({
  modules: true, script: runtimeScript, compatibilityDate: compat.compatibility_date,
  bindings: { PUSH_CONTACT: "mailto:fixture@example.invalid",
    PUSH_PRIVATE_JWK: JSON.stringify(await crypto.subtle.exportKey("jwk", vapid.privateKey)),
    PUSH_PUBLIC_KEY: Buffer.from(await crypto.subtle.exportKey("raw", vapid.publicKey)).toString("base64url") },
  outboundService(request) {
    seen.push(request.url);
    return new Response(null, {status: providerStatus, headers: {Location: "https://elsewhere.invalid/"}});
  },
}));
try {
  for (providerStatus of [201, 307]) {
    assert.equal(await (await runtime.dispatchFetch("https://fixture.invalid/")).text(), String(providerStatus));
  }
  assert.deepEqual(seen, Array(2).fill("https://web.push.apple.com/fixture"));
} finally {
  await runtime.dispose();
}
const events = {},
  shown = [],
  opened = [];
const scope = "https://journal.test/travel/";
const self = {
  registration: { scope, showNotification: (...args) => shown.push(args) },
  clients: { matchAll: async () => [], openWindow: (url) => opened.push(url) },
  addEventListener: (name, cb) => (events[name] = cb),
};
vm.runInNewContext(readFileSync("scripts/service_worker.js", "utf8"), { self, files: [], URL });
let done;
events.push({ waitUntil: (p) => (done = p) });
await done;
events.push({ waitUntil: (p) => (done = p) });
await done;
assert.equal(shown.length, 2);
assert.equal(shown[0][0], "Travel Journal");
assert.equal(shown[0][1].body, "Open the app to see your updates.");
events.notificationclick({ notification: { close() {} }, waitUntil: (p) => (done = p) });
await done;
assert.deepEqual(opened, [scope + "#updates"]);
console.log(
  "Passed consent, owner/trip isolation, quiet hours, mute, dedupe, retry cap, revocation, unsubscribe, VAPID, generic display and click routing.",
);
