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
  materialStates TEXT NOT NULL DEFAULT '{}',
  image TEXT NOT NULL DEFAULT '',
  memberId INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  completed INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE IF NOT EXISTS role_grants (
  discord_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('researcher','roster_editor','roster_add','project_assign','notes_view','notes_edit')),
  PRIMARY KEY(discord_id,role)
) STRICT;

CREATE TABLE IF NOT EXISTS project_members (
  projectId INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  PRIMARY KEY(projectId, employeeId)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, description TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1
) STRICT;

CREATE TABLE IF NOT EXISTS title_permissions (
  title TEXT NOT NULL,
  role TEXT NOT NULL,
  PRIMARY KEY(title, role)
) STRICT;

-- Install defaults once so later changes in Manage access survive restarts.
CREATE TABLE IF NOT EXISTS access_migrations (name TEXT PRIMARY KEY) STRICT;
WITH defaults(title,role) AS (VALUES
  ('Researcher','notes_edit'),
  ('Research Assistant','notes_view'),
  ('Architect','notes_edit'),
  ('Architect','project_edit')
)
INSERT OR IGNORE INTO title_permissions(title,role)
SELECT title,role FROM defaults
WHERE NOT EXISTS (SELECT 1 FROM access_migrations WHERE name='research-and-projects');
INSERT OR IGNORE INTO access_migrations VALUES ('research-and-projects');
