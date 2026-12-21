export function projects(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL, description TEXT NOT NULL, materials TEXT NOT NULL,
    image TEXT NOT NULL DEFAULT '', completed INTEGER NOT NULL DEFAULT 0
  ) STRICT`);
  const list = db.prepare('SELECT * FROM projects ORDER BY id DESC');
  const add = db.prepare('INSERT INTO projects(title,description,materials,image) VALUES (?,?,?,?)');
  const edit = db.prepare('UPDATE projects SET title=?,description=?,materials=?,image=? WHERE id=?');
  const status = db.prepare('UPDATE projects SET completed=? WHERE id=?');
  const remove = db.prepare('DELETE FROM projects WHERE id=?');
  return {
    list: () => list.all(),
    change(input) {
      const {action, id, title, description, materials, image = ''} = input ?? {};
      if (action !== 'add' && (!Number.isSafeInteger(id) || id < 1)) return 400;
      if (action === 'delete') return remove.run(id).changes ? 204 : 404;
      if (action === 'complete' || action === 'reopen')
        return status.run(Number(action === 'complete'), id).changes ? 204 : 404;
      if (!['add','edit'].includes(action)) return 400;
      const fields = [title, description, materials];
      if (!fields.every(v => typeof v === 'string' && v.trim() && v.length <= 4000)
          || title.length > 120 || typeof image !== 'string' || image.length > 2048) return 400;
      const url = image.trim() ? URL.parse(image.trim()) : null;
      if (image.trim() && (url?.protocol !== 'https:' || url.username || url.password)) return 400;
      const values = [...fields.map(v => v.trim()), url?.href ?? ''];
      if (action === 'edit') return edit.run(...values, id).changes ? 204 : 404;
      add.run(...values);
      return 204;
    }
  };
}
