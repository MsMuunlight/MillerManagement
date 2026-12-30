export const createNotes = `CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, description TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1
) STRICT;`;
export const listNotes = 'SELECT * FROM notes ORDER BY archived, title COLLATE NOCASE, id';

export function noteRights(admin, roles) {
  const canEdit = admin || roles.includes('notes_edit');
  return {canView: canEdit || roles.includes('notes_view'), canEdit, canDelete: admin};
}

export function noteWrite(data, rights) {
  const {action,id,version,title,description} = data;
  if (!rights.canEdit || (action === 'delete' && !rights.canDelete)) return {status:403};
  if (action !== 'add' && !(id > 0 && version > 0)) return {status:400};
  const where = ' WHERE id=? AND version=?';
  if (action === 'delete') return {sql:'DELETE FROM notes'+where, args:[id,version]};
  if (action === 'archive' || action === 'restore')
    return {sql:'UPDATE notes SET archived=?, version=version+1'+where, args:[Number(action === 'archive'),id,version]};
  if (!title?.trim() || title.length > 150 || !description?.trim() || description.length > 25000)
    return {status:400};
  const args = [title.trim(),description];
  if (action === 'add') return {sql:'INSERT INTO notes(title,description) VALUES (?,?)',args};
  if (action === 'edit') return {sql:'UPDATE notes SET title=?, description=?, version=version+1'+where,
    args:[...args,id,version]};
  return {status:400};
}
