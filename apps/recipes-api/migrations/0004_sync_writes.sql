-- Rows that all sync rooms together reserved on `day` (UTC). A single row: see src/sync/write-budget.ts.
CREATE TABLE sync_writes (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  day TEXT NOT NULL,
  reserved INTEGER NOT NULL
);
