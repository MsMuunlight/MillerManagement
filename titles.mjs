// Titles are single-line values. Existing single-title records need no migration.
export function employeeRow(row) {
  const [title, ...additionalTitles] = row.title.split('\n');
  return {...row, title, additionalTitles};
}

export function employeeFields(input, available, previous = '') {
  const {character, discord, title, additionalTitles = []} = input;
  if (!Array.isArray(additionalTitles)) return null;
  const values = [character, discord, title, ...additionalTitles];
  if (!values.every(v => typeof v === 'string' && v.trim() && v.length <= 100 && !/[\x00-\x1f\x7f]/.test(v))) return null;
  const [name, handle, ...titles] = values.map(v => v.trim());
  const allowed = new Set([...available, ...previous.split('\n')]);
  if (new Set(titles).size !== titles.length || !titles.every(t => allowed.has(t))) return null;
  return [name, handle, titles.join('\n')];
}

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
