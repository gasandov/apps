-- Single-use tickets that let a device open the sync WebSocket without its token in the URL.
-- `sync_device` is sync_devices.id, not the app's own device ID: removing a device's entry, for
-- whatever reason, removes its ticket too. As the key, it keeps one ticket per device.
CREATE TABLE sync_tickets (
  sync_device TEXT PRIMARY KEY REFERENCES sync_devices (id) ON DELETE CASCADE,
  ticket_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  -- How many the device got on `day` (UTC), for the daily limit.
  day TEXT NOT NULL,
  issued INTEGER NOT NULL
) WITHOUT ROWID;
