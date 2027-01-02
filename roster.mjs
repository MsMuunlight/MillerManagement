import { createNotes, listNotes, noteWrite } from './notes.mjs';
import { DatabaseSync } from 'node:sqlite';
import { recordSignIn, listSignIns } from './signins.mjs';
import { effectiveRoles, listGrants, validTarget, canChangeMember, adminChange, adminRights, checkAdmin, listAdmins, listRevokers } from './admins.mjs';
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
  db.exec(readFileSync(new URL('./d1/title-access.sql', import.meta.url),'utf8'));
  db.exec(readFileSync(new URL('./d1/titles.sql', import.meta.url),'utf8'));
  const changes = db.prepare(listChanges);
  const updateTitle = db.prepare(saveTitle);
  const getTitles = () => titleList(titles,changes.all());
  db.exec(createNotes);
  const grants = db.prepare(listGrants);
  const grant = db.prepare('INSERT OR IGNORE INTO title_permissions VALUES (?,?)');
  const revoke = db.prepare('DELETE FROM title_permissions WHERE title=? AND role=?');
  db.exec(`CREATE TABLE IF NOT EXISTS employees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    character TEXT NOT NULL, discord TEXT NOT NULL, title TEXT NOT NULL
  ) STRICT`);
  const roles = db.prepare(effectiveRoles);
  const isAdmin = db.prepare(checkAdmin);
  const list = db.prepare('SELECT * FROM employees ORDER BY character COLLATE NOCASE, id');
  const add = db.prepare('INSERT INTO employees(character, discord, title) VALUES (?, ?, ?)');
  const edit = db.prepare('UPDATE employees SET character=?, discord=?, title=? WHERE id=?');
  const remove = db.prepare('DELETE FROM employees WHERE id=?');
  const current = db.prepare('SELECT title,discord FROM employees WHERE id=?');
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
      change(input) {
        const sql = adminChange(input,getTitles());
        if (!sql) return 400;
        return db.prepare(sql).run(input.id).changes ? 204 : 409;
      }
    },
    access: {
      list: () => grants.all(),
      roles: id => roles.all(id).map(row => row.role),
      change(input) {
        const {action, id, role, roles: selected = [role]} = input ?? {};
        if (!validTarget(id,getTitles(),action === 'revoke') ||
            !Array.isArray(selected) || !selected.length || selected.length > 7 ||
            !selected.every(value => ['researcher','roster_editor','roster_add','project_assign','notes_view','notes_edit','project_edit'].includes(value)) ||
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
    change(input, rights = {owner:true}) {
      if (!input || typeof input !== 'object') return 400;
      const {action, id} = input;
      if (action !== 'add' && (!Number.isSafeInteger(id) || id < 1)) return 400;
      const previous = action === 'add' ? null : current.get(id);
      const fields = action === 'remove' ? null : employeeFields(input, getTitles(), previous?.title);
      if (action !== 'remove' && !fields) return 400;
      if (!rights.owner && !canChangeMember(rights,previous,fields,
        db.prepare('SELECT title AS id,role FROM title_permissions').all())) return 403;
      if (action === 'remove') return remove.run(id).changes ? 204 : 404;
      if (action === 'edit') return edit.run(...fields, id).changes ? 204 : 404;
      if (action !== 'add') return 400;
      add.run(...fields);
      return 204;
    }
  };
}
