-- Google as a second way into a sync space (decision 0024). Of the person, only Google's own ID for
-- the account (`sub`) is stored: no name, address, picture or token of Google.
-- The two keys keep an account from having two spaces, and a space from having two accounts.
CREATE TABLE google_links (
  google_sub TEXT PRIMARY KEY,
  space_id TEXT NOT NULL UNIQUE REFERENCES sync_spaces (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
) WITHOUT ROWID;

-- What a sign-in gives to the app: good once, for a few minutes, and only with the secret whose
-- SHA-256 is `challenge`, which never left the device that started. Only its own hash is stored.
CREATE TABLE google_grants (
  grant_hash TEXT PRIMARY KEY,
  -- NULL once it is spent. The row stays until it expires, so the same sign-in can't give another one.
  google_sub TEXT,
  challenge TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;
