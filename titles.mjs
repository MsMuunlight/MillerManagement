export const listChanges = 'SELECT name,title,active FROM roster_title_changes ORDER BY rowid';
export const saveTitle = `INSERT INTO roster_title_changes(name,title,active) VALUES (?,?,?)
  ON CONFLICT(name) DO UPDATE SET title=excluded.title, active=excluded.active`;

export function titleList(defaults, changes) {
  const names = new Map(defaults.map(title => [title.toLowerCase(),title]));
  for (const row of changes) {
    if (row.active) names.set(row.name,row.title);
    else names.delete(row.name);
  }
  return [...names.values()];
}

export function titleChange(input, current) {
  const {action,title} = input ?? {};
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 100 ||
      !['add','remove'].includes(action)) return {status:400};
  const name = title.trim().toLowerCase();
  const exists = current.some(t => t.toLowerCase() === name);
  if (action === 'add' && exists) return {status:409};
  if (action === 'remove' && !exists) return {status:404};
  return {status:204, values:[name,title.trim(),Number(action === 'add')]};
}
