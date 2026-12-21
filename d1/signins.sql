CREATE TABLE IF NOT EXISTS signed_in_users (
  discord_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  username TEXT NOT NULL
) STRICT;
