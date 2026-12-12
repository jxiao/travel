CREATE TABLE passkey_credentials (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    public_key TEXT NOT NULL,
    counter INTEGER NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE INDEX passkeys_by_owner ON passkey_credentials(owner);
CREATE TABLE passkey_challenges (
    flow TEXT PRIMARY KEY,
    ceremony TEXT NOT NULL,
    session_hash TEXT NOT NULL,
    challenge TEXT NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE INDEX passkeys_by_expiry ON passkey_challenges(expires_at);
