import { createNotes, listNotes, noteWrite } from './notes.mjs';
import { DatabaseSync } from 'node:sqlite';
import { recordSignIn, listSignIns, listGrants } from './signins.mjs';
import { adminChange, adminRights, checkAdmin, listAdmins, listRevokers } from './admins.mjs';
import { projects } from './projects.mjs';
import { employeeFields, employeeRow, listChanges, saveTitle, titleChange, titleList } from './titles.mjs';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

if (import.meta.main) openRoster().close();

function readTitles() {
  const lines = readFileSync(new URL('./roster-titles.txt', import.meta.url), 'utf8').split('\n');
  const titles = [...new Set(lines.map(line => line.trim()).filter(Boolean))];
  if (!titles.length || titles.some(title => title.length > 100))
    throw Error('Provide at least one title in roster-titles.txt, up to 100 characters per title.');
  return titles;
}

export function openRoster(path, titles = readTitles()) {
  if (!path) {
    mkdirSync(new URL('./data/', import.meta.url), {recursive: true});
    path = fileURLToPath(new URL('./data/roster.sqlite', import.meta.url));
  }
  const db = new DatabaseSync(path);
  db.exec(readFileSync(new URL('./d1/signins.sql', import.meta.url),'utf8'));
  if (db.prepare('PRAGMA table_info(signed_in_users)').all().some(column => column.name === 'last_sign_in'))
    db.exec('ALTER TABLE signed_in_users DROP COLUMN last_sign_in');
  db.exec(readFileSync(new URL('./d1/admins.sql', import.meta.url),'utf8'));
  const isAdmin = db.prepare(checkAdmin);
  db.exec(readFileSync(new URL('./d1/titles.sql', import.meta.url),'utf8'));
  const changes = db.prepare(listChanges);
  const updateTitle = db.prepare(saveTitle);
  const getTitles = () => titleList(titles,changes.all());
  const schema = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='role_grants'").get();
  const createGrants = `CREATE TABLE IF NOT EXISTS role_grants (
    discord_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('researcher','roster_editor','roster_add','project_assign','notes_view','notes_edit')),
    PRIMARY KEY(discord_id,role)
  ) STRICT`;
  if (schema && !schema.sql.includes("'notes_edit'")) {
    db.exec(`BEGIN IMMEDIATE;
      ALTER TABLE role_grants RENAME TO previous_grants;
      ${createGrants};
      INSERT INTO role_grants SELECT discord_id, role FROM previous_grants;
      ${schema.sql.includes("'roster_add'") ? '' :
        "INSERT INTO role_grants SELECT discord_id, 'roster_add' FROM previous_grants WHERE role='roster_editor';"}
      DROP TABLE previous_grants;
      COMMIT;`);
  } else db.exec(createGrants);
  db.exec(createNotes);
  const grants = db.prepare(listGrants);
  const roles = db.prepare('SELECT role FROM role_grants WHERE discord_id=?');
  const grant = db.prepare('INSERT OR IGNORE INTO role_grants VALUES (?,?)');
  const revoke = db.prepare('DELETE FROM role_grants WHERE discord_id=? AND role=?');
  db.exec(`CREATE TABLE IF NOT EXISTS employees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    character TEXT NOT NULL, discord TEXT NOT NULL, title TEXT NOT NULL
  ) STRICT`);
  const list = db.prepare('SELECT * FROM employees ORDER BY character COLLATE NOCASE, id');
  const add = db.prepare('INSERT INTO employees(character, discord, title) VALUES (?, ?, ?)');
  const edit = db.prepare('UPDATE employees SET character=?, discord=?, title=? WHERE id=?');
  const remove = db.prepare('DELETE FROM employees WHERE id=?');
  const current = db.prepare('SELECT title FROM employees WHERE id=?');
  return {
    notes: {
      list: () => db.prepare(listNotes).all(),
      change(data, rights) {
        const {status,sql,args} = noteWrite(data, rights);
        if (status) return status;
        const result = db.prepare(sql).run(...args);
        if (data.action === 'add') return {id:result.lastInsertRowid};
        return result.changes ? 204 : 409;
      }
    },
    projects: projects(db),
    signIns: {
      record: user => db.prepare(recordSignIn).run(user.id,user.name,user.username),
      list: () => db.prepare(listSignIns).all()
    },
    admins: {
      rights: (id,owner) => adminRights(owner,owner ? null : isAdmin.get(id)),
      revokers: () => db.prepare(listRevokers).all(),
      list: () => db.prepare(listAdmins).all(),
      change(input,ownerId) {
        const sql = adminChange(input,ownerId);
        if (!sql) return 400;
        return db.prepare(sql).run(input.id).changes ? 204 : 409;
      }
    },
    access: {
      list: () => grants.all(),
      roles: id => roles.all(id).map(row => row.role),
      change(input) {
        const {action, id, role, roles: selected = [role]} = input ?? {};
        if (typeof id !== 'string' || !/^[1-9]\d{16,19}$/.test(id) ||
            !Array.isArray(selected) || !selected.length || selected.length > 6 ||
            !selected.every(value => ['researcher','roster_editor','roster_add','project_assign','notes_view','notes_edit'].includes(value)) ||
            !['grant','revoke'].includes(action)) return 400;
        db.exec('BEGIN');
        try {
          for (const value of selected) (action === 'grant' ? grant : revoke).run(id, value);
          db.exec('COMMIT');
        } catch (error) { db.exec('ROLLBACK'); throw error; }
        return 204;
      }
    },
    get titles() { return getTitles(); },
    titleStore: {
      list: getTitles,
      change(input) {
        const {status,values} = titleChange(input,getTitles());
        if (values) updateTitle.run(...values);
        return status;
      }
    },
    list: () => list.all().map(employeeRow),
    close: () => db.close(),
    change(input) {
      if (!input || typeof input !== 'object') return 400;
      const {action, id} = input;
      if (action !== 'add' && (!Number.isSafeInteger(id) || id < 1)) return 400;
      if (action === 'remove') return remove.run(id).changes ? 204 : 404;
      const fields = employeeFields(input, getTitles(), action === 'edit' ? current.get(id)?.title : undefined);
      if (!fields) return 400;
      if (action === 'edit') return edit.run(...fields, id).changes ? 204 : 404;
      if (action !== 'add') return 400;
      add.run(...fields);
      return 204;
    }
  };
}
