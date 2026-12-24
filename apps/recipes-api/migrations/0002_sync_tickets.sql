-- Short-lived, single-use tickets that let a device open the sync WebSocket without its token in the URL.
CREATE TABLE sync_tickets (
  ticket_hash TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
