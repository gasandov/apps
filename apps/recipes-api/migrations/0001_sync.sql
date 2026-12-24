-- Sync spaces, their current code, and the devices allowed in (docs/decisions/0024).
-- Codes and tokens are stored only as SHA-256 hashes.
CREATE TABLE spaces (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);

-- One current code per space; replacing the code deletes the old row.
CREATE TABLE space_codes (
  code_hash TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX space_codes_space ON space_codes (space_id);

CREATE TABLE devices (
  token_hash TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX devices_space ON devices (space_id);

-- Counts per key (device or IP) and time window, for the rate limits.
CREATE TABLE rate_hits (
  key TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  hits INTEGER NOT NULL,
  PRIMARY KEY (key, window_start)
);
