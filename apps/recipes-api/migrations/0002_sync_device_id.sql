-- The app's own device ID, so a device that joins the same space again replaces its old entry.
ALTER TABLE sync_devices ADD COLUMN device_id TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX sync_devices_once_per_space ON sync_devices (space_id, device_id);
