export const listGrants = `SELECT g.discord_id AS id, g.role, u.display_name AS name, u.username
  FROM role_grants g LEFT JOIN signed_in_users u ON u.discord_id = g.discord_id
  ORDER BY g.discord_id, g.role`;

export const recordSignIn = `INSERT INTO signed_in_users(discord_id,display_name,username)
  VALUES (?,?,?) ON CONFLICT(discord_id) DO UPDATE SET
  display_name=excluded.display_name, username=excluded.username
  WHERE excluded.display_name <> signed_in_users.display_name
     OR excluded.username <> signed_in_users.username`;

export const listSignIns = `SELECT discord_id AS id, display_name AS name, username
  FROM signed_in_users ORDER BY display_name COLLATE NOCASE, username, discord_id`;
