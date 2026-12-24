ALTER TABLE role_grants RENAME TO previous_grants;
CREATE TABLE IF NOT EXISTS role_grants (
  discord_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('researcher','roster_editor','roster_add','project_assign')),
  PRIMARY KEY(discord_id,role)
) STRICT;
INSERT INTO role_grants SELECT discord_id, role FROM previous_grants;
DROP TABLE previous_grants;
