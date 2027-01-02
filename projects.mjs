import { matchesTitle } from './admins.mjs';

// Add one roster member without rewriting the other assignments.
export const assignMember = `INSERT OR IGNORE INTO project_members(projectId, employeeId)
  SELECT p.id, e.id FROM projects p JOIN employees e ON e.id=?
  WHERE p.id=? AND p.completed=0 AND p.memberId IS NOT e.id`;

const detailEditor = `EXISTS (
  SELECT 1 FROM employees a WHERE a.discord=? AND
  (EXISTS (SELECT 1 FROM title_permissions g WHERE g.role='project_edit' AND ${matchesTitle('a','g')})
   OR a.id=p.memberId OR EXISTS (SELECT 1 FROM project_members pm
    WHERE pm.projectId=p.id AND pm.employeeId=a.id))
)`;
const keepStates = 'materialStates=(SELECT json_group_object(key,value) FROM json_each(materialStates) WHERE key IN (SELECT value FROM json_each(?)))';
export const editAssigned = `UPDATE projects AS p SET title=?,description=?,materials=?,image=?, ${keepStates}
  WHERE p.id=? AND ${detailEditor}`;

export const listProjects = `SELECT p.*, ${detailEditor} AS canEditDetails, e.character AS memberName,
  (SELECT json_group_array(json_object('id', m.id, 'name', m.character))
   FROM project_members pm JOIN employees m ON m.id=pm.employeeId
   WHERE pm.projectId=p.id) AS extras
  FROM projects p LEFT JOIN employees e ON e.id=p.memberId ORDER BY p.id DESC`;

export function materialKeys(text) {
  const counts = new Map();
  return text.split("\n").map(s => s.trim()).filter(Boolean).map(line => {
    const n = counts.get(line) || 0;
    counts.set(line, n + 1);
    return JSON.stringify([line, n]);
  });
}

export function materialWrite({id, materials, index, state, previous}, account = null) {
  const key = materialKeys(materials)[index];
  if (!key) return null;
  return [`UPDATE projects AS p SET materialStates=json_patch(materialStates,json_object(?,?))
    WHERE id=? AND completed=0 AND materials=? AND
    COALESCE((SELECT value FROM json_each(materialStates) WHERE key=?),'needed')=?` + (account ? ' AND ' + detailEditor : ''),
    key, state === 'needed' ? null : state, id, materials, key, previous, ...(account ? [account] : [])];
}

export function projectRow({extras, materialStates, ...row}) {
  const states = JSON.parse(materialStates);
  row.materialStates = materialKeys(row.materials).map(key => states[key] || 'needed');
  const assigned = JSON.parse(extras);
  if (row.memberId != null) assigned.unshift({id:row.memberId, name:row.memberName});
  return {...row, assigned};
}

// Keep the original member column for existing projects. Replace additional
// assignments in the same transaction as the project write.
export function projectWrites(action, id, fields, ids) {
  const values = [...fields, ids[0] ?? null];
  const writes = action === 'add' ? [[addProject, ...values]] :
    [[editProject, ...values, JSON.stringify(materialKeys(fields[2])), id], ['DELETE FROM project_members WHERE projectId=?', id]];
  if (ids.length > 1) {
    const sql = 'INSERT INTO project_members SELECT p.id, j.value FROM projects p, json_each(?) j WHERE p.id=';
    writes.push(action === 'add' ? [sql + 'last_insert_rowid()', JSON.stringify(ids.slice(1))]
      : [sql + '?', JSON.stringify(ids.slice(1)), id]);
  }
  return writes;
}
export const listMembers = 'SELECT id, character, discord FROM employees ORDER BY character COLLATE NOCASE, id';
export const addProject = 'INSERT INTO projects(title,description,materials,image,memberId) VALUES (?,?,?,?,?)';
export const editProject = 'UPDATE projects SET title=?,description=?,materials=?,image=?,memberId=?, ' +
  keepStates + ' WHERE id=?';
export const findMember = 'SELECT id FROM employees WHERE id=?';

export function projects(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL, description TEXT NOT NULL, materials TEXT NOT NULL,
    image TEXT NOT NULL DEFAULT '', completed INTEGER NOT NULL DEFAULT 0
  ) STRICT`);
  if (!db.prepare('PRAGMA table_info(projects)').all().some(c => c.name === 'memberId'))
    db.exec('ALTER TABLE projects ADD COLUMN memberId INTEGER REFERENCES employees(id) ON DELETE SET NULL;');
  db.exec(`CREATE TABLE IF NOT EXISTS project_members (
  projectId INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  PRIMARY KEY(projectId, employeeId)
) STRICT, WITHOUT ROWID;`);
  if (!db.prepare('PRAGMA table_info(projects)').all().some(c => c.name === 'materialStates'))
    db.exec("ALTER TABLE projects ADD COLUMN materialStates TEXT NOT NULL DEFAULT '{}';");
  const list = db.prepare(listProjects);
  const status = db.prepare('UPDATE projects SET completed=? WHERE id=?');
  const remove = db.prepare('DELETE FROM projects WHERE id=?');
  return {
    members: () => db.prepare(listMembers).all(),
    list: (account = null) => list.all(account).map(projectRow),
    change(input, account = null) {
      const {action, id, title, description, materials, image = ''} = input ?? {};
      if (action !== 'add' && (!Number.isSafeInteger(id) || id < 1)) return 400;
      if (action === 'material') {
        const write = materialWrite(input, account);
        if (!write) return 400;
        const [sql, ...args] = write;
        return db.prepare(sql).run(...args).changes ? 204 : account ? 403 : 409;
      }
      if (action === 'assign') return db.prepare(assignMember).run(input.memberId,id).changes ? 204 : 409;
      if (action === 'delete') return remove.run(id).changes ? 204 : 404;
      if (action === 'complete' || action === 'reopen')
        return status.run(Number(action === 'complete'), id).changes ? 204 : 404;
      if (!['add','edit'].includes(action)) return 400;
      const fields = [title, description, materials];
      if (!fields.every(v => typeof v === 'string' && v.trim() && v.length <= 10000)
          || title.length > 200 || typeof image !== 'string' || image.length > 2048) return 400;
      const url = image.trim() ? URL.parse(image.trim()) : null;
      if (image.trim() && (url?.protocol !== 'https:' || url.username || url.password)) return 400;
      if (account !== null) {
        if ('memberIds' in input || 'memberId' in input) return 403;
        return db.prepare(editAssigned).run(...fields.map(v => v.trim()), url?.href ?? '', JSON.stringify(materialKeys(materials)), id, account).changes ? 204 : 403;
      }
      const ids = input.memberIds ?? (input.memberId == null ? [] : [input.memberId]);
      const member = db.prepare(findMember);
      if (ids.some(id => !Number.isSafeInteger(id) || !member.get(id))) return 400;
      const writes = projectWrites(action, id, [...fields.map(v => v.trim()), url?.href ?? ''], ids);
      db.exec('BEGIN');
      try {
        const results = writes.map(([sql, ...args]) => db.prepare(sql).run(...args));
        db.exec('COMMIT');
        return results[0].changes ? 204 : 404;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
  };
}
