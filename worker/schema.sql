CREATE TABLE IF NOT EXISTS polls (
  id             TEXT PRIMARY KEY,
  title          TEXT NOT NULL,
  description    TEXT NOT NULL DEFAULT '',
  max_ranks      INTEGER NOT NULL,
  -- open: voting. closed: no new votes, ballots cast before closed_at still count. final: nothing more is accepted or changed.
  status         TEXT NOT NULL DEFAULT 'open',
  results_public INTEGER NOT NULL DEFAULT 0,
  admin_hash     TEXT NOT NULL,
  created_at     INTEGER NOT NULL,
  closed_at      INTEGER
);

CREATE TABLE IF NOT EXISTS choices (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  poll_id  TEXT NOT NULL REFERENCES polls(id),
  position INTEGER NOT NULL,
  label    TEXT NOT NULL,
  image    TEXT
);

-- A ballot holds the voter's name and the ranking. client_id makes a re-sent ballot harmless.
CREATE TABLE IF NOT EXISTS ballots (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  poll_id    TEXT NOT NULL REFERENCES polls(id),
  client_id  TEXT NOT NULL,
  voter_name TEXT NOT NULL DEFAULT '',
  ranking    TEXT NOT NULL,
  UNIQUE (poll_id, client_id)
);

CREATE INDEX IF NOT EXISTS idx_choices_poll ON choices(poll_id);
CREATE INDEX IF NOT EXISTS idx_ballots_poll ON ballots(poll_id);
