CREATE TABLE IF NOT EXISTS web_sessions (
  digest TEXT PRIMARY KEY,
  profile TEXT NOT NULL,
  expires INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS session_expiry ON web_sessions(expires);
