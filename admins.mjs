export const listAdmins = 'SELECT discord_id AS id FROM administrators ORDER BY discord_id';
export const listRevokers = 'SELECT discord_id AS id FROM admin_revokers ORDER BY discord_id';
export const checkAdmin = `SELECT
  EXISTS(SELECT 1 FROM administrators WHERE discord_id=actor.id) AS administrator,
  EXISTS(SELECT 1 FROM admin_revokers WHERE discord_id=actor.id) AS revoker
  FROM (SELECT ? AS id) AS actor`;

export function adminRights(owner,row) {
  return {owner,admin:owner || Boolean(row?.administrator),canRevoke:owner || Boolean(row?.revoker)};
}

export function permits(rights,action) {
  if (action === 'grant') return rights.admin;
  if (action === 'revoke') return rights.canRevoke;
  return rights.owner;
}

export function adminChange(input, ownerId) {
  const {action,id} = input ?? {};
  if (typeof id !== 'string' || !/^[1-9]\d{16,19}$/.test(id) || id === ownerId ||
      BigInt(id) > 18446744073709551615n) return null;
  if (action === 'grant') return 'INSERT OR IGNORE INTO administrators(discord_id) VALUES (?)';
  if (action === 'revoke') return 'DELETE FROM administrators WHERE discord_id=?';
  if (action === 'delegate') return 'INSERT OR IGNORE INTO admin_revokers(discord_id) VALUES (?)';
  if (action === 'undelegate') return 'DELETE FROM admin_revokers WHERE discord_id=?';
  return null;
}
