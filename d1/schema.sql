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
