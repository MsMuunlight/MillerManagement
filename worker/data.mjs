import { assignMember, listProjects, listMembers, projectRow, projectWrites } from '../projects.mjs';
import { validChange } from '../security.mjs';
import { listSignIns, listGrants } from '../signins.mjs';
import { employeeFields, employeeRow, listChanges, saveTitle, titleChange, titleList } from '../titles.mjs';
import { adminChange, adminRights, checkAdmin, listAdmins, listRevokers, permits } from '../admins.mjs';

const queries = {
  signins: listSignIns,
  admins: listAdmins,
  titles: listChanges,
  roster: 'SELECT * FROM employees ORDER BY character COLLATE NOCASE, id',
  projects: listProjects,
  access: listGrants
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
        !/^[1-9]\d{16,19}$/.test(id) || !Array.isArray(roles) || !roles.length || roles.length > 4 ||
        !roles.every(r => ['researcher','roster_add','roster_editor','project_assign'].includes(r))) return 400;
    const sql = action === 'grant' ? 'INSERT OR IGNORE INTO role_grants(discord_id,role) VALUES (?,?)'
      : 'DELETE FROM role_grants WHERE discord_id=? AND role=?';
    await db.batch(roles.map(role => db.prepare(sql).bind(id,role)));
    return 204;
  }
  if (action !== 'add' && (!Number.isSafeInteger(id) || id < 1)) return 400;
  if (page === 'roster') {
    if (action === 'remove') return run('DELETE FROM employees WHERE id=?',id);
    const previous = action === 'edit' ? await db.prepare('SELECT title FROM employees WHERE id=?').bind(id).first('title') : null;
    const fields = employeeFields(data, titles, previous ?? '');
    if (!fields) return 400;
    if (action === 'add')
      return run('INSERT INTO employees(character,discord,title) VALUES (?,?,?)',...fields);
    if (action !== 'edit') return 400;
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
  const ids = data.memberIds ?? (data.memberId == null ? [] : [data.memberId]);
  if (ids.length && await db.prepare('SELECT count(*) FROM employees WHERE id IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(ids)).first('count(*)') !== ids.length) return 400;
  const writes = projectWrites(action, id, [title.trim(),description.trim(),materials.trim(),link], ids);
  const results = await db.batch(writes.map(([sql, ...args]) => db.prepare(sql).bind(...args)));
  return results[0].meta.changes ? 204 : 404;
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
  const canAssign = admin || roles.includes('project_assign');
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
    const rows = page === 'roster' ? results.map(employeeRow) :
      page === 'projects' ? results.map(projectRow) : ['access','admins'].includes(page) ? results.filter(row => row.id !== adminId) : results;
    const members = page === 'projects' && (canAdd || canAssign) ? (await db.prepare(listMembers).all()).results : undefined;
    return Response.json({rows,canAdd,canEdit,canAssign,members,titles:page === 'roster' && (canAdd || canEdit) ? titles : undefined});
  }
  if (page === 'projects' && data.action === 'assign') {
    if (!canAssign) return empty(403);
    const result = await db.prepare(assignMember).bind(data.memberId,data.id).run();
    return empty(result.meta.changes ? 204 : 409);
  }
  if (!(data?.action === 'add' ? canAdd : canEdit)) return empty(403);
  return empty(await change(db,page,data,titles,adminId));
}
