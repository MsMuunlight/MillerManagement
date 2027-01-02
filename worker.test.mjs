import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getPlatformProxy } from 'wrangler';
import { handle } from './worker/router.mjs';
import { recordSignIn } from './signins.mjs';

test('Worker with local D1: sign in, grants, projects, roster and logout',async t => {
  const proxy = await getPlatformProxy({persist:false, remoteBindings:false, envFiles:[]});
  t.after(() => proxy.dispose());
  const env = {DB:proxy.env.DB,DISCORD_CLIENT_ID:'123',DISCORD_CLIENT_SECRET:'fake',
    ROSTER_ADMIN_ID:'111111111111111111',PAGES_BASE:'https://example.org/MillerManagement/'};
  for (const file of ['schema','title-access','sessions','titles','admins','signins']) {
    const sql = readFileSync('d1/'+file+'.sql','utf8');
    for (const statement of sql.split(';').filter(s=>s.trim())) await env.DB.prepare(statement).run();
  }
  let id = env.ROSTER_ADMIN_ID;
  let displayName = 'Original';
  const resources = {login:readFileSync('login.html','utf8'),titles:['Boss','Director','Other'],fetch:async (url,options) => {
    assert.equal(options.redirect,'manual');
    if(url.endsWith('/token')) return Response.json({access_token:'fake'});
    if(url.endsWith('/@me')) return Response.json({id,username:'tester',global_name:displayName});
    assert.equal(url,env.PAGES_BASE+'index.html?release=36f951c');
    assert.equal(options.headers,undefined);
    return new Response('frontend');
  }};
  const site='https://worker.example.org';
  const visit = (path,cookie='',data,origin=site) => handle(new Request(site+path,{
    method:data?'POST':'GET',headers:{cookie,origin,'content-type':'application/json'},
    body:JSON.stringify(data)
  }),env,resources);
  const login = async () => {
    const start = await visit('/auth/discord');
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    const cookie = start.headers.get('set-cookie').split(';')[0];
    const result = await visit('/auth/discord/callback?code=test&state='+state,cookie);
    assert.equal(result.headers.get('location'),'/#projects');
    return result.headers.getSetCookie().find(c=>c.startsWith('__Host-miller=')).split(';')[0];
  };
  assert.match(await (await visit('/')).text(),/Continue with Discord/);
  assert.equal((await visit('/api/roster')).status,401);
  assert.equal((await visit('/auth/discord/callback?code=test')).headers.get('location'),'/?error=login');
  const admin=await login();
  const versioned = '/assets/js/main.js?v=1234567890abcdef';
  assert.equal((await visit(versioned)).status,401);
  const captured=[];
  for (const path of [versioned+'&other=ignored','/assets/css/styles.css?v=bad']) {
    const result=await handle(new Request(site+path,{headers:{cookie:admin}}),env,{
      ...resources,fetch:async url=>{captured.push(url);return new Response('asset');}
    });
    assert.equal(result.status,200);
  }
  assert.deepEqual(captured,[env.PAGES_BASE+versioned.slice(1)+'&release=36f951c',env.PAGES_BASE+'assets/css/styles.css?release=36f951c']);
  const home = await visit('/',admin);
  const policy = home.headers.get('content-security-policy');
  assert.match(policy, /default-src 'self'/);
  assert.match(policy, /require-trusted-types-for 'script'/);
  assert.match(policy, /trusted-types 'none'/);
  assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval/);
  assert.equal(home.headers.get('x-content-type-options'),'nosniff');
  assert.equal(home.headers.get('referrer-policy'),'same-origin');
  assert.equal(await home.text(),'frontend');
  assert.equal((await visit('/auth/discord')).headers.get('referrer-policy'),'no-referrer');
  id='222222222222222222';
  await env.DB.prepare("INSERT INTO employees VALUES (-1,'Zed',?,'Director')").bind(id).run();
  const member=await login();
  {
    const note = {action:'add',title:'Lab',description:'Observations'};
    const notes = data => visit('/api/notes',member,data);
    const permission = (role,action='grant') => visit('/api/access',admin,{action,role,id:'Director'});
    assert.equal((await notes()).status,403);
    assert.equal((await permission('notes_view')).status,204);
    assert.equal((await notes()).status,200);
    assert.equal((await notes(note)).status,403);
    await permission('notes_view','revoke');
    await permission('notes_edit');
    assert.equal((await notes(note)).status,201);
    const [savedNote] = (await (await notes()).json()).rows;
    assert.equal(savedNote.description,note.description);
    const archive = {action:'archive',id:savedNote.id,version:savedNote.version};
    assert.equal((await notes(archive)).status,204);
    assert.equal((await notes(archive)).status,409);
    const remove = {...archive,action:'delete',version:2};
    assert.equal((await notes(remove)).status,403);
    assert.equal((await visit('/api/notes',admin,remove)).status,204);
    await permission('notes_edit','revoke');
    assert.equal((await notes()).status,403);
  }
  assert.equal((await visit('/api/signins')).status,401);
  assert.equal((await visit('/api/signins',member)).status,403);
  displayName='Updated';
  await login();
  const users=(await (await visit('/api/signins',admin)).json()).rows;
  assert.equal(users.length,2);
  assert.deepEqual(users[1],{id,name:'Updated',username:'tester'});
  const repeat = await env.DB.prepare(recordSignIn).bind(id,'Updated','tester').run();
  assert.equal(repeat.meta.changes,0);
  assert.equal(repeat.meta.rows_written,0);
  assert.equal((await visit('/api/signins',admin,{})).status,405);
  const add={action:'add',character:'Example',discord:'tester',title:'Boss'};
  const project={action:'add',title:'Build',description:'Example',materials:'Wood'};
  const access={action:'grant',id:'Director',roles:['roster_add','researcher']};
  assert.equal((await visit('/api/access',member,access)).status,403);
  assert.equal((await visit('/api/roster',member,add)).status,403);
  assert.equal((await visit('/api/access',admin,access,'https://wrong.test')).status,403);
  assert.equal((await visit('/api/access',admin,access)).status,204);
  const assigned = await (await visit('/api/access',admin)).json();
  assert.deepEqual(assigned.rows.find(row => row.id === 'Director' && row.role === 'researcher'),
    {id:'Director',role:'researcher'});
  assert.equal((await visit('/api/roster',member,{...add,character:'Test\0suffix'})).status,400);
  assert.equal((await visit('/api/roster',member,{...add,extra:true})).status,400);
  for (const key of ['character','discord'])
    assert.equal((await visit('/api/roster',member,{...add,[key]:'<script>example</script>'})).status,400);
  assert.equal((await visit('/api/roster',member,add)).status,204);
  assert.equal((await visit('/api/roster',member,{...add,title:'Director'})).status,403);
  const title = {action:'add',title:'Lead'};
  assert.equal((await visit('/api/titles',member,title)).status,403);
  assert.equal((await visit('/api/titles',admin,title)).status,204);
  const multi = {...add,action:'edit',id:1,additionalTitles:['Lead']};
  assert.equal((await visit('/api/roster',member,multi)).status,403);
  assert.equal((await visit('/api/roster',admin,multi)).status,204);
  assert.equal((await visit('/api/titles',admin,{action:'add',title:' lead '})).status,409);
  assert.equal((await visit('/api/titles',admin,{action:'remove',title:'Boss'})).status,204);
  const roster = await (await visit('/api/roster',member)).json();
  assert.deepEqual(roster.titles,['Director','Other','Lead']);
  assert.equal(roster.rows[0].title,'Boss');
  assert.deepEqual(roster.rows[0].additionalTitles,['Lead']);
  assert.equal((await visit('/api/roster',member,add)).status,400);
  assert.equal((await visit('/api/roster',member,{...add,title:'Lead',discord:id})).status,204);
  const payload = {...project,id:0,image:'https://example.org/image.jpg',memberIds:[1,2],
    description:"O'Brien's notes; SELECT 42; -- draft"};
  assert.equal((await visit('/api/projects',member,{...payload,memberIds:[1,1]})).status,400);
  assert.equal((await visit('/api/projects',member,payload)).status,204);
  const saved = (await (await visit('/api/projects',member)).json()).rows[0];
  assert.equal(saved.canEditDetails,1);
  const editDetails = {...project,action:'edit',id:saved.id,title:'Updated project'};
  assert.equal((await visit('/api/projects',member,editDetails)).status,204);
  assert.equal((await visit('/api/projects',member,{...editDetails,memberIds:[]})).status,403);
  const updated = (await (await visit('/api/projects',member)).json()).rows[0];
  assert.equal(updated.title,editDetails.title);
  assert.deepEqual(updated.assigned,saved.assigned);
  assert.equal(saved.description,payload.description);
  assert.deepEqual(saved.assigned.map(m=>m.id),[1,2]);
  assert.equal((await visit('/api/projects',admin,{...payload,action:'edit',id:saved.id,memberIds:[]})).status,204);
  assert.deepEqual((await (await visit('/api/projects',member)).json()).rows[0].assigned,[]);
  assert.equal((await visit('/api/projects',member,editDetails)).status,403);
  assert.equal((await (await visit('/api/roster',member)).json()).rows[0].character,'Example');
  const assignment = {action:'assign',id:saved.id,memberId:1};
  const grantAssignment = {action:'grant',id:'Director',role:'project_assign'};
  assert.equal((await visit('/api/projects',member,assignment)).status,403);
  assert.equal((await visit('/api/access',admin,grantAssignment)).status,204);
  assert.equal((await (await visit('/api/roster',member)).json()).canAssign,true);
  assert.equal((await visit('/api/projects',member,assignment)).status,204);
  assert.equal((await visit('/api/projects',member,assignment)).status,409);
  assert.equal((await visit('/api/projects',member,{...assignment,memberId:2})).status,204);
  assert.equal((await (await visit('/api/projects',member)).json()).rows[0].assigned.length,2);
  assert.equal((await visit('/api/access',admin,{...grantAssignment,action:'revoke'})).status,204);
  assert.equal((await visit('/api/projects',member,assignment)).status,403);
  const remove={action:'delete',id:1};
  assert.equal((await visit('/api/projects',member,remove)).status,403);
  const promote={action:'grant',id:'Director'};
  assert.equal((await visit('/api/admins',member,promote)).status,403);
  assert.equal((await visit('/api/admins',admin,{action:'revoke',id:env.ROSTER_ADMIN_ID})).status,400);
  assert.equal((await visit('/api/admins',admin,promote)).status,204);
  assert.equal((await visit('/api/admins',admin,promote)).status,409);
  assert.equal((await (await visit('/api/session',member)).json()).admin,true);
  assert.equal((await visit('/api/signins',member)).status,200);
  const third = 'Other';
  const removeAdmin = {action:'revoke',id:third};
  assert.equal((await visit('/api/admins',member,{action:'grant',id:third})).status,204);
  assert.equal((await visit('/api/admins',member,removeAdmin)).status,403);
  assert.equal((await visit('/api/admins',member,{action:'delegate',id:'Director'})).status,403);
  assert.equal((await visit('/api/access',member)).status,200);
  const ownerId=env.ROSTER_ADMIN_ID;
  await env.DB.prepare('INSERT INTO role_grants VALUES (?,?)').bind(ownerId,'researcher').run();
  for (const cookie of [admin,member]) {
    const revoke = {action:'revoke',id:ownerId,roles:['researcher','roster_add','roster_editor']};
    assert.equal((await visit('/api/access',cookie,revoke)).status,400);
    assert.equal((await visit('/api/admins',cookie,revoke)).status,cookie===admin?400:403);
    const grants=await (await visit('/api/access',cookie)).json();
    assert.ok(grants.rows.every(row=>row.id!==ownerId));
  }
  const protectedSession=await (await visit('/api/session',admin)).json();
  assert.ok(protectedSession.owner && protectedSession.admin);
  assert.equal(await env.DB.prepare('SELECT role FROM role_grants WHERE discord_id=?').bind(ownerId).first('role'),'researcher');
  assert.equal((await visit('/api/projects',member,remove)).status,204);
  assert.equal((await visit('/api/admins',admin,{action:'revoke',id:'Director'})).status,204);
  assert.equal((await visit('/api/admins',admin,{action:'delegate',id:'Director'})).status,204);
  const delegated=await (await visit('/api/session',member)).json();
  assert.ok(delegated.canRevoke && !delegated.admin);
  assert.equal((await visit('/api/signins',member)).status,403);
  assert.equal((await visit('/api/admins',member,{action:'revoke',id:ownerId})).status,400);
  assert.equal((await visit('/api/admins',member,promote)).status,403);
  assert.equal((await visit('/api/admins',member,removeAdmin)).status,204);
  assert.equal((await visit('/api/admins',admin,{action:'undelegate',id:'Director'})).status,204);
  assert.equal((await visit('/api/admins',member,removeAdmin)).status,403);
  assert.equal((await visit('/api/access',member)).status,403);
  assert.equal((await visit('/api/projects',member,project)).status,204);
  const latest = async () => (await (await visit('/api/projects',member)).json()).rows[0];
  const requestItem = {action:'material',id:(await latest()).id,index:0,materials:'Wood',previous:'needed',state:'requested'};
  assert.equal((await visit('/api/projects',member,requestItem)).status,204);
  const gather = {...requestItem,previous:'requested',state:'gathered'};
  assert.equal((await visit('/api/projects',member,gather)).status,403);
  assert.equal((await visit('/api/projects',admin,gather)).status,204);
  assert.deepEqual((await latest()).materialStates,['gathered']);
  assert.equal((await visit('/api/access',admin,{action:'revoke',role:'researcher',id:'Director'})).status,204);
  assert.equal((await visit('/api/projects',member,project)).status,403);
  // An extra roster title can grant access without assigning this project.
  const editProject = {...project,action:'edit',id:(await latest()).id};
  const changeTitle = title => env.DB.prepare("UPDATE employees SET title=? WHERE id=-1").bind('Director\n'+title).run();
  for (const [title,canEdit,projectEdit] of [['Research Assistant',false,false],['Researcher',true,false],['Architect',true,true]]) {
    await changeTitle(title);
    const response = await visit('/api/notes',member);
    assert.equal(response.status,200);
    const notes = await response.json();
    assert.equal(notes.canEdit,canEdit);
    assert.equal(notes.canDelete,false);
    assert.equal((await visit('/api/notes',member,{action:'add',title:'Test',description:'Draft'})).status,canEdit ? 201 : 403);
    assert.equal(Boolean((await latest()).canEditDetails),projectEdit);
    assert.equal((await visit('/api/projects',member,editProject)).status,projectEdit ? 204 : 403);
  }
  assert.equal((await visit('/api/projects',member,{...editProject,memberIds:[]})).status,403);
  assert.equal((await visit('/api/projects',member,{action:'delete',id:editProject.id})).status,403);
  await changeTitle('Other');
  assert.equal((await visit('/api/projects',member,editProject)).status,403);
  assert.equal((await visit('/api/notes',member)).status,403);
  for (const origin of ['null','https://wrong.test'])
    assert.equal((await visit('/logout',member,{},origin)).status,403);
  assert.equal((await visit('/api/session',member)).status,200);
  const logout = await visit('/logout',member,{});
  assert.equal(logout.status,303);
  assert.equal(logout.headers.get('location'),'/');
  assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);
  assert.equal((await visit('/api/session',member)).status,401);
});
