-- What S6.2 needs to know of a space with two ways in (decision 0024). Both columns have a default, so
-- the API from before this goes on working.

-- 1 if the device got in with the Google account that the space has now, or linked it. Whoever replaces
-- the code from such a device keeps the link; from any other, the link goes too.
ALTER TABLE sync_devices ADD COLUMN by_google INTEGER NOT NULL DEFAULT 0;
-- When (ms) a device last left this space for the one of a Google account, to tell the others.
ALTER TABLE sync_spaces ADD COLUMN moved_at INTEGER;
