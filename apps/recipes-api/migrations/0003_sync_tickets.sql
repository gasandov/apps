-- Single-use tickets that let a device open the sync WebSocket without its token in the URL.
-- `sync_device` is sync_devices.id, not the app's own device ID: removing a device's entry, for
-- whatever reason, removes its tickets too.
CREATE TABLE sync_tickets (
  ticket_hash TEXT PRIMARY KEY,
  sync_device TEXT NOT NULL REFERENCES sync_devices (id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sync_tickets_by_device ON sync_tickets (sync_device);
CREATE INDEX sync_tickets_by_expiry ON sync_tickets (expires_at);
