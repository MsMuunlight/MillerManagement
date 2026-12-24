// Add one roster member without rewriting the other assignments.
export const assignMember = `INSERT OR IGNORE INTO project_members(projectId, employeeId)
  SELECT p.id, e.id FROM projects p JOIN employees e ON e.id=?
  WHERE p.id=? AND p.completed=0 AND p.memberId IS NOT e.id`;

export const listProjects = `SELECT p.*, e.character AS memberName,
  (SELECT json_group_array(json_object('id', m.id, 'name', m.character))
   FROM project_members pm JOIN employees m ON m.id=pm.employeeId
   WHERE pm.projectId=p.id) AS extras
  FROM projects p LEFT JOIN employees e ON e.id=p.memberId ORDER BY p.id DESC`;

export function projectRow({extras, ...row}) {
  const assigned = JSON.parse(extras);
  if (row.memberId != null) assigned.unshift({id:row.memberId, name:row.memberName});
  return {...row, assigned};
}

// Keep the original member column for existing projects. Replace additional
// assignments in the same transaction as the project write.
export function projectWrites(action, id, fields, ids) {
  const values = [...fields, ids[0] ?? null];
  const writes = action === 'add' ? [[addProject, ...values]] :
    [[editProject, ...values, id], ['DELETE FROM project_members WHERE projectId=?', id]];
  if (ids.length > 1) {
    const sql = 'INSERT INTO project_members SELECT p.id, j.value FROM projects p, json_each(?) j WHERE p.id=';
    writes.push(action === 'add' ? [sql + 'last_insert_rowid()', JSON.stringify(ids.slice(1))]
      : [sql + '?', JSON.stringify(ids.slice(1)), id]);
  }
  return writes;
}
export const listMembers = 'SELECT id, character, discord FROM employees ORDER BY character COLLATE NOCASE, id';
export const addProject = 'INSERT INTO projects(title,description,materials,image,memberId) VALUES (?,?,?,?,?)';
export const editProject = 'UPDATE projects SET title=?,description=?,materials=?,image=?,memberId=? WHERE id=?';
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
  const list = db.prepare(listProjects);
  const status = db.prepare('UPDATE projects SET completed=? WHERE id=?');
  const remove = db.prepare('DELETE FROM projects WHERE id=?');
  return {
    members: () => db.prepare(listMembers).all(),
    list: () => list.all().map(projectRow),
    change(input) {
      const {action, id, title, description, materials, image = ''} = input ?? {};
      if (action !== 'add' && (!Number.isSafeInteger(id) || id < 1)) return 400;
      if (action === 'assign') return db.prepare(assignMember).run(input.memberId,id).changes ? 204 : 409;
      if (action === 'delete') return remove.run(id).changes ? 204 : 404;
      if (action === 'complete' || action === 'reopen')
        return status.run(Number(action === 'complete'), id).changes ? 204 : 404;
      if (!['add','edit'].includes(action)) return 400;
      const fields = [title, description, materials];
      if (!fields.every(v => typeof v === 'string' && v.trim() && v.length <= 4000)
          || title.length > 120 || typeof image !== 'string' || image.length > 2048) return 400;
      const url = image.trim() ? URL.parse(image.trim()) : null;
      if (image.trim() && (url?.protocol !== 'https:' || url.username || url.password)) return 400;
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
