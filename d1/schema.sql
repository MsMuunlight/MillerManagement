CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  character TEXT NOT NULL,
  discord TEXT NOT NULL,
  title TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  materials TEXT NOT NULL,
  image TEXT NOT NULL DEFAULT '',
  completed INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE IF NOT EXISTS role_grants (
  discord_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('researcher','roster_editor','roster_add')),
  PRIMARY KEY(discord_id,role)
) STRICT;
