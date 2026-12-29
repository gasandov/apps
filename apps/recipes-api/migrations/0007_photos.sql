-- Photos of the sync spaces (task S8). The pictures are in R2, under `<space>/<photo id>`; here is what
-- they take up. They don't go with their space (no foreign key), because without these rows nobody
-- would know what to delete from R2.
CREATE TABLE photos (
  space_id TEXT NOT NULL,
  photo_id TEXT NOT NULL,
  -- What it counts for, thumbnail included. It never changes.
  bytes INTEGER NOT NULL,
  -- `uploading`, `stored` or `deleting`: see src/photos/ledger.ts.
  state TEXT NOT NULL,
  changed_at INTEGER NOT NULL,
  -- The last upload that took this row, and how many did.
  upload TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (space_id, photo_id)
) WITHOUT ROWID;

-- The bytes of `photos`, and the uploads and downloads of `day` (UTC): one row for each space, and one
-- for all of them, whose owner is `all`.
CREATE TABLE photo_usage (
  owner TEXT PRIMARY KEY,
  bytes INTEGER NOT NULL,
  day TEXT NOT NULL,
  uploads INTEGER NOT NULL,
  downloads INTEGER NOT NULL
) WITHOUT ROWID;
