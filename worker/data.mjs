import { validChange } from '../security.mjs';
import { listSignIns } from '../signins.mjs';
import { listChanges, saveTitle, titleChange, titleList } from '../titles.mjs';
import { adminChange, adminRights, checkAdmin, listAdmins, listRevokers, permits } from '../admins.mjs';

const queries = {
  signins: listSignIns,
  admins: listAdmins,
  titles: listChanges,
  roster: 'SELECT * FROM employees ORDER BY character COLLATE NOCASE, id',
  projects: 'SELECT * FROM projects ORDER BY id DESC',
  access: 'SELECT discord_id AS id, role FROM role_grants ORDER BY discord_id,role'
};
const valid = (v, max) => typeof v === 'string' && v.trim() && v.length <= max;

async function change(db, page, data, titles, adminId) {
  const {action, id, title, character, discord, description, materials, image = ''} = data ?? {};
  const run = async (sql,...args) => {
    const result = await db.prepare(sql).bind(...args).run();
    return result.meta.changes ? 204 : 404;
  };
  if (page === 'access') {
    const roles = data?.roles ?? [data?.role];
    if (!['grant','revoke'].includes(action) || typeof id !== 'string' || id === adminId ||
        !/^[1-9]\d{16,19}$/.test(id) || !Array.isArray(roles) || !roles.length || roles.length > 3 ||
        !roles.every(r => ['researcher','roster_add','roster_editor'].includes(r))) return 400;
    const sql = action === 'grant' ? 'INSERT OR IGNORE INTO role_grants(discord_id,role) VALUES (?,?)'
      : 'DELETE FROM role_grants WHERE discord_id=? AND role=?';
    await db.batch(roles.map(role => db.prepare(sql).bind(id,role)));
    return 204;
  }
  if (action !== 'add' && (!Number.isSafeInteger(id) || id < 1)) return 400;
  if (page === 'roster') {
    if (action === 'remove') return run('DELETE FROM employees WHERE id=?',id);
    if (![character,discord,title].every(v => valid(v,100))) return 400;
    const fields = [character.trim(),discord.trim(),title.trim()];
    if (action === 'add' && titles.includes(fields[2]))
      return run('INSERT INTO employees(character,discord,title) VALUES (?,?,?)',...fields);
    if (action !== 'edit') return 400;
    if (!titles.includes(fields[2]) &&
        await db.prepare('SELECT title FROM employees WHERE id=?').bind(id).first('title') !== fields[2]) return 400;
    return run('UPDATE employees SET character=?,discord=?,title=? WHERE id=?',...fields,id);
  }
  if (action === 'delete') return run('DELETE FROM projects WHERE id=?',id);
  if (action === 'complete' || action === 'reopen')
    return run('UPDATE projects SET completed=? WHERE id=?',Number(action === 'complete'),id);
  if (!['add','edit'].includes(action) || !valid(title,120) || !valid(description,4000) ||
      !valid(materials,4000) || typeof image !== 'string' || image.length > 2048) return 400;
  let link = '';
  if (image.trim()) {
    let url;
    try { url = new URL(image.trim()); } catch { return 400; }
    if (url.protocol !== 'https:' || url.username || url.password) return 400;
    link = url.href;
  }
  const fields = [title.trim(),description.trim(),materials.trim(),link];
  return action === 'edit'
    ? run('UPDATE projects SET title=?,description=?,materials=?,image=? WHERE id=?',...fields,id)
    : run('INSERT INTO projects(title,description,materials,image) VALUES (?,?,?,?)',...fields);
}

export async function api(request, env, page, session, titles) {
  const {DB:db, ROSTER_ADMIN_ID:adminId} = env;
  const user = JSON.parse(session.profile);
  const owner = user.id === adminId;
  const empty = status => new Response(null,{status});
  if (page !== 'session' && !Object.hasOwn(queries,page)) return empty(404);
  let data;
  if (request.method === 'POST') {
    if (request.headers.get('content-type') !== 'application/json') return empty(415);
    const reader = request.body?.getReader();
    if (!reader) return empty(400);
    const decoder = new TextDecoder();
    let body = '';
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      body += decoder.decode(value,{stream:true});
      if (body.length > 32768) { await reader.cancel(); return empty(413); }
    }
    try { data = JSON.parse(body + decoder.decode()); } catch { return empty(400); }
  } else if (request.method !== 'GET') return empty(405);
  const rights = adminRights(owner,owner ? null : await db.prepare(checkAdmin).bind(user.id).first());
  const {admin,canRevoke} = rights;
  if (page === 'signins') {
    if (!admin) return empty(403);
    if (request.method !== 'GET') return empty(405);
    return Response.json({rows:(await db.prepare(listSignIns).all()).results});
  }
  if (page === 'session') return request.method === 'GET'
    ? Response.json({user,...rights,remaining:session.expires-Date.now()}) : empty(405);
  if (page === 'admins') {
    if (!admin && !canRevoke) return empty(403);
    if (request.method === 'POST' && !permits(rights,data?.action)) return empty(403);
    if (request.method === 'GET') {
      const list = async sql => (await db.prepare(sql).all()).results.filter(row=>row.id!==adminId);
      return Response.json({rows:await list(listAdmins),revokers:owner ? await list(listRevokers) : undefined});
    }
  }
  if (['access','titles'].includes(page) && !admin) return empty(403);
  if (request.method === 'POST' && !validChange(page, data)) return empty(400);
  if (['access','admins'].includes(page) && request.method === 'POST' && data?.id === adminId)
    return empty(400);
  if (page === 'admins' && request.method === 'POST') {
    const sql = adminChange(data,adminId);
    if (!sql) return empty(400);
    const result = await db.prepare(sql).bind(data.id).run();
    return empty(result.meta.changes ? 204 : 409);
  }
  const roles = admin ? [] : (await db.prepare('SELECT role FROM role_grants WHERE discord_id=?')
    .bind(user.id).all()).results.map(row => row.role);
  const canAdd = admin || roles.includes(page === 'projects' ? 'researcher' : 'roster_add');
  const canEdit = admin || (page === 'roster' && roles.includes('roster_editor'));
  if (page === 'titles' || (page === 'roster' && (canAdd || canEdit))) {
    titles = titleList(titles,(await db.prepare(listChanges).all()).results);
  }
  if (page === 'titles') {
    if (request.method === 'GET') return Response.json({rows:titles});
    const {status,values} = titleChange(data,titles);
    if (values) await db.prepare(saveTitle).bind(...values).run();
    return empty(status);
  }
  if (request.method === 'GET') {
    const results = (await db.prepare(queries[page]).all()).results;
    const rows = ['access','admins'].includes(page) ? results.filter(row => row.id !== adminId) : results;
    return Response.json({rows,canAdd,canEdit,titles:page === 'roster' && (canAdd || canEdit) ? titles : undefined});
  }
  if (!(data?.action === 'add' ? canAdd : canEdit)) return empty(403);
  return empty(await change(db,page,data,titles,adminId));
}
