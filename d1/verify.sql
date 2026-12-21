SELECT name, sql FROM sqlite_schema WHERE name IN ('employees', 'projects', 'role_grants', 'web_sessions', 'session_expiry') ORDER BY name;
