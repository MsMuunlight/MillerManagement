CREATE TABLE IF NOT EXISTS roster_title_changes (
  name TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  active INTEGER NOT NULL CHECK(active IN (0,1))
) STRICT;
