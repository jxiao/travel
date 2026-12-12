export interface Account {
  username: string;
  digest: string;
}

const usernamePattern = /^[a-z0-9._-]{1,40}$/i;
const digestPattern = /^[0-9a-f]{64}$/;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function isAccount(value: unknown): value is Account {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return typeof record.username === "string" && usernamePattern.test(record.username) &&
    typeof record.digest === "string" && digestPattern.test(record.digest);
}

export function parseAccounts(secret?: string): Account[] {
  if (!secret) return [];
  try {
    const accounts: unknown = JSON.parse(secret);
    if (!Array.isArray(accounts) || accounts.length !== 2 || !accounts.every(isAccount)) return [];
    if (accounts[0].username === accounts[1].username || accounts[0].digest === accounts[1].digest) return [];
    return accounts;
  } catch {
    return [];
  }
}

export async function authenticatePassword(header: string | null, accounts: Account[]): Promise<Account | undefined> {
  if (!header || !/^Basic [A-Za-z0-9+/=]{1,256}$/i.test(header)) return;
  let credentials: string;
  try {
    credentials = decoder.decode(Uint8Array.from(atob(header.slice(6)), (char) => char.charCodeAt(0)));
  } catch {
    return;
  }
  const separator = credentials.indexOf(":");
  if (separator < 1) return;
  const username = credentials.slice(0, separator);
  const password = credentials.slice(separator + 1);
  if (!usernamePattern.test(username) || !/^[A-Za-z0-9_-]{32}$/.test(password)) return;

  // The setup utility generates 192-bit random passcodes. The Worker stores only their SHA-256 digests.
  const actual = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(password)));
  let authorized: Account | undefined;
  for (const account of accounts) {
    const expected = Uint8Array.from(account.digest.match(/.{2}/g) ?? [], (byte) => Number.parseInt(byte, 16));
    const matches = crypto.subtle.timingSafeEqual(actual, expected);
    if (matches && username === account.username) authorized = account;
  }
  return authorized;
}

async function sha256(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const accountKey = ({ username, digest }: Account) => sha256(`travel-session:${username}:${digest}`);

const sessionLifetime = 12 * 60 * 60 * 1000;

export async function createSession(db: D1Database, account: Account) {
  const token = [...crypto.getRandomValues(new Uint8Array(32))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const now = Date.now();
  const expiresAt = now + sessionLifetime;
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
    db.prepare("INSERT INTO sessions (token_hash, account_key, expires_at) VALUES (?, ?, ?)")
      .bind(await sha256(token), await accountKey(account), expiresAt),
  ]);
  return { token, expiresAt };
}

export async function sessionIdentity(db: D1Database, header: string | null, accounts: Account[]) {
  const token = /^Bearer ([0-9a-f]{64})$/i.exec(header ?? "")?.[1];
  if (!token) return;
  const hash = await sha256(token);
  const session = await db.prepare("SELECT account_key, expires_at FROM sessions WHERE token_hash = ? AND expires_at > ?")
    .bind(hash, Date.now()).first<{ account_key: string; expires_at: number }>();
  if (!session) return;
  const index = (await Promise.all(accounts.map(accountKey))).indexOf(session.account_key);
  if (index >= 0) return { hash, account: accounts[index], owner: session.account_key, issuedAt: session.expires_at - sessionLifetime };
}

export async function authenticateSession(db: D1Database, header: string | null, accounts: Account[]) {
  return (await sessionIdentity(db, header, accounts))?.hash;
}
