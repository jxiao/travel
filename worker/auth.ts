interface Account {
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

export async function authenticates(header: string | null, accounts: Account[]): Promise<boolean> {
  if (!header || !/^Basic [A-Za-z0-9+/=]{1,256}$/i.test(header)) return false;
  let credentials: string;
  try {
    credentials = decoder.decode(Uint8Array.from(atob(header.slice(6)), (char) => char.charCodeAt(0)));
  } catch {
    return false;
  }
  const separator = credentials.indexOf(":");
  if (separator < 1) return false;
  const username = credentials.slice(0, separator);
  const password = credentials.slice(separator + 1);
  if (!usernamePattern.test(username) || !/^[A-Za-z0-9_-]{32}$/.test(password)) return false;

  // The setup utility generates 192-bit random passcodes. The Worker stores only their SHA-256 digests.
  const actual = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(password)));
  let authorized = false;
  for (const account of accounts) {
    const expected = Uint8Array.from(account.digest.match(/.{2}/g) ?? [], (byte) => Number.parseInt(byte, 16));
    const matches = crypto.subtle.timingSafeEqual(actual, expected);
    if (matches && username === account.username) authorized = true;
  }
  return authorized;
}
