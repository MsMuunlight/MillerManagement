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
