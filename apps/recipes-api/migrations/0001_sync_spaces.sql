-- Sync spaces (decision 0024). A code or a device leads to a space; neither is its id.
-- Codes and tokens are secrets: only their SHA-256 hashes are stored.
CREATE TABLE sync_spaces (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);

-- A separate table because a space can have no code (Google only) or several (after a merge).
CREATE TABLE sync_codes (
  code_hash TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES sync_spaces (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
CREATE INDEX sync_codes_by_space ON sync_codes (space_id);

CREATE TABLE sync_devices (
  id TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES sync_spaces (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE INDEX sync_devices_by_space ON sync_devices (space_id);
