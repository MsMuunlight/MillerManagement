export const listAdmins = "SELECT title AS id FROM title_permissions WHERE role='administrator' ORDER BY title";
export const listRevokers = "SELECT title AS id FROM title_permissions WHERE role='revoker' ORDER BY title";
export const listGrants = "SELECT title AS id, role FROM title_permissions WHERE role NOT IN ('administrator','revoker') ORDER BY title,role";
// Compare whole lines, including extra titles.
export const matchesTitle = (employee, grant) =>
  `instr(char(10)||${employee}.title||char(10), char(10)||${grant}.title||char(10)) > 0`;
export const effectiveRoles = `SELECT DISTINCT p.role FROM employees e JOIN title_permissions p
  ON ${matchesTitle('e','p')}
  WHERE e.discord=?`;
export const checkAdmin = `SELECT max(role='administrator') AS administrator,
  max(role='revoker') AS revoker FROM (${effectiveRoles})`;

export function validTarget(id, titles, removing) {
  return typeof id === 'string' && !!id.trim() && id.length <= 100 &&
    !/[\x00-\x1f\x7f]/.test(id) && !/^\d{17,20}$/.test(id) && (removing || titles.includes(id));
}

// Roster membership changes must not bypass grant or removal permissions.
export function canChangeMember(rights, previous, fields, grants) {
  if (rights.owner) return true;
  const before = previous?.title.split('\n') ?? [];
  const after = fields?.[2].split('\n') ?? [];
  return grants.every(({id,role}) => {
    const had = before.includes(id), has = after.includes(id);
    if (!had && !has || had && has && previous.discord === fields[1]) return true;
    if (role === 'revoker') return false;
    if (role === 'administrator' && had && !rights.canRevoke) return false;
    return rights.admin;
  });
}

export function adminRights(owner,row) {
  return {owner,admin:owner || Boolean(row?.administrator),canRevoke:owner || Boolean(row?.revoker)};
}

export function permits(rights,action) {
  if (action === 'grant') return rights.admin;
  if (action === 'revoke') return rights.canRevoke;
  return rights.owner;
}

export function adminChange(input, titles) {
  const {action,id} = input ?? {};
  if (!validTarget(id,titles,['revoke','undelegate'].includes(action))) return null;
  if (action === 'grant') return "INSERT OR IGNORE INTO title_permissions VALUES (?,'administrator')";
  if (action === 'revoke') return "DELETE FROM title_permissions WHERE title=? AND role='administrator'";
  if (action === 'delegate') return "INSERT OR IGNORE INTO title_permissions VALUES (?,'revoker')";
  if (action === 'undelegate') return "DELETE FROM title_permissions WHERE title=? AND role='revoker'";
  return null;
}
