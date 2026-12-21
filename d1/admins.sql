CREATE TABLE IF NOT EXISTS administrators (
  discord_id TEXT PRIMARY KEY
) STRICT;
CREATE TABLE IF NOT EXISTS admin_revokers (
  discord_id TEXT PRIMARY KEY
) STRICT;
