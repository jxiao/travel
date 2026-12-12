import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import { accountKey, createSession, sessionIdentity, type Account } from "./auth.js";
import { ApiError, loadCatalog } from "./store.js";

const minute = 60_000;
const rejected = () => new ApiError(401, "Passkey verification failed. Try again.");
interface StoredKey { id: string; owner: string; public_key: string; counter: number }

export async function passkeys(db: D1Database, accounts: Account[], authorization: string | null,
  origin: string, route: string, data: Record<string, unknown>) {
  const rpID = new URL(origin).hostname;
  const login = route === "login/start" || route === "login/finish";
  const session = login ? undefined : await sessionIdentity(db, authorization, accounts);
  if (!login && !session) throw rejected();
  if (session && route === "list") {
    const keys = await db.prepare("SELECT id, created_at FROM passkey_credentials WHERE owner=? ORDER BY created_at")
      .bind(session.owner).all();
    return { keys: keys.results };
  }
  if (session && Date.now() - session.issuedAt >= 5 * minute) {
    throw new ApiError(403, "Sign out and sign in again to manage passkeys.");
  }
  if (session && route === "remove") {
    if (typeof data.id !== "string") throw rejected();
    const result = await db.prepare("DELETE FROM passkey_credentials WHERE id=? AND owner=?").bind(data.id, session.owner).run();
    if (!result.meta.changes) throw rejected();
    return { ok: true };
  }
  const ceremony = login ? "login" : "register";
  const binding = session?.hash ?? "";
  if (route === ceremony + "/start") {
    const options = session ? await generateRegistrationOptions({
      rpID, rpName: "Travel Journal", userName: session.account.username, userID: Uint8Array.from(new TextEncoder().encode(session.owner)),
      authenticatorSelection: { residentKey: "required", userVerification: "required" }, attestationType: "none",
      excludeCredentials: (await db.prepare("SELECT id FROM passkey_credentials WHERE owner=?").bind(session.owner).all<{ id: string }>()).results,
    }) : await generateAuthenticationOptions({ rpID, userVerification: "required" });
    const flow = crypto.randomUUID();
    const now = Date.now();
    await db.batch([
      db.prepare("DELETE FROM passkey_challenges WHERE expires_at <= ?").bind(now),
      db.prepare("INSERT INTO passkey_challenges (flow, ceremony, session_hash, challenge, expires_at) VALUES (?,?,?,?,?)").bind(flow, ceremony, binding, options.challenge, now + 2 * minute),
    ]);
    return { flow, options };
  }
  if (route !== ceremony + "/finish" || typeof data.flow !== "string") throw rejected();
  const challenge = await db.prepare("DELETE FROM passkey_challenges WHERE flow=? AND ceremony=? AND session_hash=? AND expires_at>? RETURNING challenge")
    .bind(data.flow, ceremony, binding, Date.now()).first<{ challenge: string }>();
  if (!challenge) throw rejected();
  const expected = { expectedChallenge: challenge.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true };
  if (session) {
    const result = await verifyRegistrationResponse({ ...expected, response: data.response as RegistrationResponseJSON }).catch(() => undefined);
    if (!result?.verified || !result.registrationInfo) throw rejected();
    const { credential } = result.registrationInfo;
    const saved = await db.prepare("INSERT OR IGNORE INTO passkey_credentials (id, owner, public_key, counter, created_at) VALUES (?,?,?,?,?)")
      .bind(credential.id, session.owner, isoBase64URL.fromBuffer(credential.publicKey), credential.counter, Date.now()).run();
    if (!saved.meta.changes) throw rejected();
    return { ok: true };
  }
  const response = data.response as AuthenticationResponseJSON | undefined;
  if (typeof response?.id !== "string") throw rejected();
  const key = await db.prepare("SELECT * FROM passkey_credentials WHERE id=?").bind(response.id).first<StoredKey>();
  if (!key || response.response?.userHandle !== isoBase64URL.fromUTF8String(key.owner)) throw rejected();
  const account = accounts[(await Promise.all(accounts.map(accountKey))).indexOf(key.owner)];
  if (!account) throw rejected();
  const result = await verifyAuthenticationResponse({ ...expected, response, credential: {
    id: key.id, publicKey: isoBase64URL.toBuffer(key.public_key), counter: key.counter,
  } }).catch(() => undefined);
  if (!result?.verified) throw rejected();
  const advanced = await db.prepare("UPDATE passkey_credentials SET counter=? WHERE id=? AND owner=? AND counter=?")
    .bind(result.authenticationInfo.newCounter, key.id, key.owner, key.counter).run();
  if (!advanced.meta.changes) throw rejected();
  const catalog = await loadCatalog(db);
  return { ...await createSession(db, account), catalog };
}
