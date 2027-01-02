import test from 'node:test';
import assert from 'node:assert/strict';
import { app } from './server.mjs';
import { once } from 'node:events';
import { openRoster } from './roster.mjs';
import { mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

test('legacy IDs are inactive and extra title permissions persist until membership changes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'miller-access-'));
  const file = join(dir, 'test.sqlite');
  const id = '123456789012345678';
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE role_grants(discord_id TEXT, role TEXT CHECK(role IN ('researcher','roster_editor')), PRIMARY KEY(discord_id,role)) STRICT;
    INSERT INTO role_grants VALUES ('${id}','roster_editor'), ('${id}','researcher');`);
  old.close();
  const db = openRoster(file, ['Assistant']);
  assert.deepEqual(db.access.roles(id), []);
  assert.equal(db.access.change({id,action:'grant',role:'researcher'}),400);
  db.titleStore.change({action:'add',title:'Lead'});
  const row = {character:'A',discord:id,title:'Assistant'};
  db.change({...row,action:'add',additionalTitles:['Lead']});
  const other = '222222222222222222';
  db.change({...row,action:'add',discord:other,title:'Lead'});
  db.access.change({id:'Lead',action:'grant',role:'researcher'});
  db.access.change({id:'Assistant',action:'grant',role:'notes_view'});
  db.close();
  const reopened = openRoster(file, ['Assistant']);
  try {
    assert.deepEqual(reopened.access.roles(id).sort(), ['notes_view','researcher']);
    assert.deepEqual(reopened.access.roles(other), ['researcher']);
    reopened.change({...row,action:'edit',id:1});
    assert.deepEqual(reopened.access.roles(id), ['notes_view']);
    assert.deepEqual(reopened.access.roles(other), ['researcher']);
    reopened.access.change({id:'Lead',action:'revoke',role:'researcher'});
    assert.deepEqual(reopened.access.roles(other), []);
  }
  finally { reopened.close(); unlinkSync(file); rmdirSync(dir); }
});

test('primary assignee can edit details until the roster account changes', t => {
  const db = openRoster(':memory:', ['Lead']);
  t.after(() => db.close());
  const discord = '222222222222222222';
  const employee = {character:'River', discord, title:'Lead'};
  db.change({...employee, action:'add'});
  const details = {title:'Build', description:'Repair', materials:'Wood'};
  db.projects.change({...details, action:'add', memberId:1});
  const edit = {...details, action:'edit', id:1, title:'Updated'};
  assert.equal(db.projects.list(discord)[0].canEditDetails, 1);
  assert.equal(db.projects.change(edit, discord), 204);
  assert.equal(db.projects.list()[0].memberId, 1);
  db.change({...employee, action:'edit', id:1, discord:'river'});
  assert.equal(db.projects.change(edit, discord), 403);
});

test('project assignments follow roster changes', t => {
  const db = openRoster(':memory:', ['Lead']);
  t.after(() => db.close());
  const employee = {character:'River', discord:'river', title:'Lead'};
  const project = {action:'add', title:'Build', description:'Repair', materials:'Wood', memberId:1};
  assert.equal(db.projects.change(project), 400);
  db.change({...employee, action:'add'});
  assert.equal(db.projects.change(project), 204);
  assert.equal(db.projects.list()[0].memberName, 'River');
  db.change({...employee, action:'edit', id:1, character:'Brook'});
  assert.equal(db.projects.list()[0].memberName, 'Brook');
  db.change({action:'remove', id:1});
  assert.equal(db.projects.list()[0].memberId, null);
});

test('employee survives database reopen', () => {
  const dir = mkdtempSync(join(tmpdir(), 'miller-test-'));
  const file = join(dir, 'test.sqlite');
  const db = openRoster(file, ['Assistant']);
  assert.equal(db.titleStore.change({action:'add', title:'Director'}),204);
  assert.equal(db.projects.change({action:'add',title:'Build',description:'Test',materials:'Wood'}),204);
  db.change({action:'add',character:'Test',discord:'tester',title:'Assistant'});
  db.close();
  const reopened = openRoster(file, ['Manager']);
  try {
    const employee = reopened.list()[0];
    assert.ok(reopened.titles.includes('Director'));
    assert.equal(reopened.projects.list()[0].title,'Build');
    assert.equal(employee.title, 'Assistant');
    assert.equal(reopened.change({...employee,action:'edit',character:'Updated'}),204);
    assert.equal(reopened.change({...employee,action:'add'}),400);
  }
  finally { reopened.close(); unlinkSync(file); rmdirSync(dir); }
});

test('Discord login, callback validation and logout', async t => {
  let calls = 0;
  const config = {DISCORD_CLIENT_ID:'123', DISCORD_CLIENT_SECRET:'fake', ROSTER_ADMIN_ID:'42'};
  let account = '42';
  const server = app(config, async (url, options) => {
    calls++;
    if (url.endsWith('/token')) {
      assert.equal(options.body.get('code'), 'test');
      return Response.json({access_token:'mock'});
    }
    assert.equal(options.headers.Authorization, 'Bearer mock');
    return Response.json({id:account, username:'tester', email:'private'});
  }, ':memory:', ['Manager','Lead']);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const {request} = await import('node:http');
  function visit(path, cookie='', method='GET', origin='http://localhost:8000', body) {
    return new Promise((resolve,reject) => {
      request({hostname:'127.0.0.1',port:server.address().port,path,method,
        headers:{host:'localhost:8000',cookie,origin,'content-type':'application/json'}}, res => {
        let body = '';
        res.on('data', chunk => body += chunk);
        res.on('end', () => resolve({body,status:res.statusCode,location:res.headers.location,
          cookie:res.headers['set-cookie']?.[0].split(';')[0]}));
      }).on('error',reject).end(JSON.stringify(body));
    });
  }
  assert.equal((await visit('/.env')).status,404);
  const guest = await visit('/');
  assert.ok(guest.body.includes('<a href="/auth/discord">Continue with Discord</a>'));
  assert.match((await visit('/?error=cancelled')).body, /Sign-in cancelled/);
  assert.doesNotMatch(guest.body,/Roster|<nav|editor|main\.js/);
  for (const route of ['/api/session','/api/roster','/api/projects','/assets/js/main.js'])
    assert.equal((await visit(route)).status,401);
  const login = await visit('/auth/discord');
  assert.equal((await visit('/api/session',login.cookie)).status,401);
  const params = new URL(login.location).searchParams;
  assert.equal(params.get('scope'),'identify');
  const callback = '/auth/discord/callback?state=' + params.get('state');
  assert.equal((await visit(callback)).location,'/?error=expired');
  const signed = await visit(callback+'&code=test',login.cookie);
  assert.equal(signed.location,'/#projects');
  assert.match((await visit('/',signed.cookie)).body,/Roster/);
  assert.equal((await visit('/assets/js/main.js',signed.cookie)).status,200);
  assert.notEqual(signed.cookie,login.cookie);
  assert.equal((await visit(callback+'&code=test',login.cookie)).location,'/?error=expired');
  const user = async () => JSON.parse((await visit('/api/session',signed.cookie)).body).user;
  assert.deepEqual(await user(),{id:'42',name:'tester',username:'tester'});
  const path = '/api/roster';
  const add = {action:'add', character:'Test', discord:'@tester', title:'Manager'};
  const post = (data, cookie=signed.cookie, origin) => visit(path,cookie,'POST',origin,data);
  assert.equal((await visit(path)).status,401);
  assert.equal((await post(add,signed.cookie,'https://example.org')).status,403);
  assert.equal((await post({...add,title:' '})).status,400);
  for (const key of ['character','discord'])
    assert.equal((await post({...add,[key]:'<script>example</script>'})).status,400);
  assert.deepEqual(JSON.parse((await visit(path,signed.cookie)).body).titles,['Manager','Lead']);
  assert.equal((await post({...add,title:'Other'})).status,400);
  assert.equal((await post({...add,character:'Test\0suffix'})).status,400);
  assert.equal((await post({...add,extra:true})).status,400);
  assert.equal((await post({...add,additionalTitles:['Manager']})).status,400);
  assert.equal((await post({...add,additionalTitles:['Unknown']})).status,400);
  assert.equal((await post({...add,additionalTitles:['Lead']})).status,204);
  assert.deepEqual(JSON.parse((await visit(path,signed.cookie)).body).rows[0].additionalTitles,['Lead']);
  assert.equal((await post({...add,action:'edit',id:1,title:'Lead'})).status,204);
  account = '123456789012345678';
  const second = await visit('/auth/discord');
  const next = await visit('/auth/discord/callback?code=test&state='+new URL(second.location).searchParams.get('state'),second.cookie);
  assert.equal((await post(add,next.cookie)).status,403);
  const directory=JSON.parse((await visit('/api/signins',signed.cookie)).body).rows;
  assert.equal(directory.length,2);
  assert.equal(directory.find(row=>row.id===account).name,'tester');
  assert.equal((await visit('/api/signins',next.cookie)).status,403);
  assert.equal((await visit('/api/signins')).status,401);
  const project = {action:'add',title:'Workshop',description:'Repair',materials:'Wood\nNails'};
  const update = (change, cookie=signed.cookie) => visit('/api/projects',cookie,'POST',undefined,change);
  const projects = async () => JSON.parse((await visit('/api/projects',next.cookie)).body);
  assert.equal((await update(project,next.cookie)).status,403);
  assert.equal((await update({...project,image:'javascript:alert(1)'})).status,400);
  assert.equal((await update({...project,materials:' '})).status,400);
  const literal = "O'Brien's notes; SELECT 42; -- draft";
  assert.equal((await update({...project,description:literal,id:0,image:'',memberId:null})).status,204);
  assert.equal((await projects()).rows[0].description,literal);
  assert.equal((await projects()).rows[0].image,'');
  const longProject = {action:'edit', id:1, title:'T'.repeat(200),
    description:'"'.repeat(10000), materials:'\\'.repeat(10000)};
  assert.equal((await update(longProject)).status,204);
  assert.equal((await projects()).rows[0].description,longProject.description);
  assert.equal((await update({action:'material',id:1,index:0,materials:longProject.materials,
    previous:'needed',state:'requested'})).status,204);
  for (const field of ['title','description','materials'])
    assert.equal((await update({...longProject,[field]:longProject[field]+'x'})).status,400);
  const image = 'https://example.com/workshop.jpg';
  assert.equal((await update({...project,action:'edit',id:1,image})).status,204);
  assert.equal((await projects()).rows[0].image,image);
  assert.equal((await update({action:'complete',id:1})).status,204);
  assert.equal((await projects()).rows[0].completed,1);
  assert.equal((await update({action:'reopen',id:1})).status,204);
  assert.equal((await projects()).rows[0].completed,0);
  assert.equal((await post({...add,action:'edit',id:1,title:'Lead',discord:account})).status,204);
  const assign = (role, action='grant', cookie=signed.cookie) =>
    visit('/api/access',cookie,'POST',undefined,{id:'Lead',role,action});
  assert.equal((await visit('/api/access',next.cookie)).status,403);
  const admins = (action,id,cookie=signed.cookie) => visit('/api/admins',cookie,'POST',undefined,{action,id});
  assert.equal((await admins('grant','Lead',next.cookie)).status,403);
  assert.equal((await admins('grant','not-an-id')).status,400);
  assert.equal((await admins('grant','Lead')).status,204);
  assert.equal((await admins('grant','Lead')).status,409);
  assert.equal((await visit('/api/access',next.cookie)).status,200);
  assert.equal((await visit('/api/admins',next.cookie)).status,200);
  const third='Manager';
  assert.equal((await admins('grant',third,next.cookie)).status,204);
  assert.equal((await admins('revoke',third,next.cookie)).status,403);
  assert.equal((await admins('delegate','Lead',next.cookie)).status,403);
  for (const cookie of [signed.cookie,next.cookie]) {
    const revoke = {action:'revoke',id:config.ROSTER_ADMIN_ID,roles:['researcher','roster_add','roster_editor']};
    assert.equal((await visit('/api/access',cookie,'POST',undefined,revoke)).status,400);
    assert.equal((await admins('revoke',config.ROSTER_ADMIN_ID,cookie)).status,cookie===signed.cookie?400:403);
  }
  const protectedSession = JSON.parse((await visit('/api/session',signed.cookie)).body);
  assert.ok(protectedSession.owner && protectedSession.admin);
  assert.equal((await admins('revoke','Lead')).status,204);
  assert.equal((await admins('delegate','Lead')).status,204);
  assert.equal((await admins('grant','Lead',next.cookie)).status,403);
  assert.equal((await admins('revoke',config.ROSTER_ADMIN_ID,next.cookie)).status,400);
  assert.equal((await admins('revoke',third,next.cookie)).status,204);
  assert.equal((await admins('undelegate','Lead')).status,204);
  assert.equal((await visit('/api/admins',next.cookie)).status,403);
  assert.equal((await visit('/api/access',next.cookie)).status,403);
  const titleChange = (action,title,cookie=signed.cookie) =>
    visit('/api/titles',cookie,'POST',undefined,{action,title});
  assert.equal((await titleChange('add','Test',next.cookie)).status,403);
  assert.equal((await titleChange('add','  ')).status,400);
  assert.equal((await titleChange('add','Assistant')).status,204);
  assert.equal((await titleChange('add','assistant')).status,409);
  assert.deepEqual(JSON.parse((await visit('/api/titles',signed.cookie)).body).rows,['Manager','Lead','Assistant']);
  assert.equal((await titleChange('remove','Assistant')).status,204);
  assert.equal((await assign('researcher','grant',next.cookie)).status,403);
  assert.equal((await assign('admin')).status,400);
  const noteRequest = data => visit('/api/notes',next.cookie,data ? 'POST' : 'GET',undefined,data);
  assert.equal((await noteRequest()).status,403);
  await assign('notes_edit');
  const created = await noteRequest({action:'add',title:'Field notes',description:'First'});
  assert.equal(created.status,201);
  const noteEdit = {action:'edit',id:JSON.parse(created.body).id,version:1,title:'Field notes',description:'Second'};
  assert.equal((await noteRequest(noteEdit)).status,204);
  assert.equal((await noteRequest(noteEdit)).status,409);
  assert.equal(JSON.parse((await noteRequest()).body).rows[0].description,'Second');
  await assign('notes_edit','revoke');
  assert.equal((await noteRequest()).status,403);
  assert.equal((await assign('researcher')).status,204);
  assert.equal((await projects()).canAdd,true);
  assert.equal((await projects()).canEdit,false);
  assert.equal((await update(project,next.cookie)).status,204);
  for (const action of ['complete','reopen','edit','delete'])
    assert.equal((await update({...project,action,id:1},next.cookie)).status,403);
  assert.equal((await post(add,next.cookie)).status,403);
  assert.equal((await assign('researcher','revoke')).status,204);
  const both = {action:'grant',id:'Lead',roles:['researcher','roster_add']};
  assert.equal((await visit('/api/access',signed.cookie,'POST',undefined,both)).status,204);
  assert.equal((await projects()).canAdd,true);
  const granted = JSON.parse((await visit(path,next.cookie)).body);
  assert.equal(granted.canAdd,true);
  assert.equal(granted.canEdit,false);
  assert.deepEqual(granted.titles,['Manager','Lead']);
  assert.equal((await post(add,next.cookie)).status,204);
  assert.equal((await post({action:'remove',id:2},next.cookie)).status,403);
  assert.equal((await assign('researcher','revoke')).status,204);
  const assignment = {action:'assign', id:1, memberId:2};
  assert.equal((await update(assignment,next.cookie)).status,403);
  assert.equal((await assign('project_assign')).status,204);
  assert.equal((await update(assignment,next.cookie)).status,204);
  assert.equal((await update(assignment,next.cookie)).status,409);
  assert.equal((await update({...project,id:1,action:'edit'},next.cookie)).status,403);
  assert.equal((await assign('project_assign','revoke')).status,204);
  assert.equal((await update(assignment,next.cookie)).status,403);
  const deletion = {action:'delete',id:1};
  assert.equal((await update(deletion,next.cookie)).status,403);
  assert.equal((await update({action:'delete'})).status,400);
  assert.equal((await update(deletion)).status,204);
  assert.equal((await update(deletion)).status,404);
  assert.deepEqual((await projects()).rows.map(row=>row.id),[2]);
  assert.equal((await update({action:'complete',id:2})).status,204);
  assert.equal((await update({action:'delete',id:2})).status,204);
  assert.deepEqual((await projects()).rows,[]);
  assert.equal((await update(project,next.cookie)).status,403);
  assert.equal(JSON.parse((await visit(path,next.cookie)).body).canAdd,true);
  assert.equal((await assign('roster_add','revoke')).status,204);
  assert.equal((await assign('roster_editor')).status,204);
  assert.equal((await post(add,next.cookie)).status,403);
  assert.equal((await post({action:'remove',id:2},next.cookie)).status,204);
  assert.equal((await assign('roster_editor','revoke')).status,204);
  assert.equal((await post(add,next.cookie)).status,403);
  const view = JSON.parse((await visit(path,next.cookie)).body);
  assert.equal(view.canEdit,false);
  assert.equal(view.rows[0].title,'Lead');
  assert.equal((await post({action:'remove',id:1})).status,204);
  assert.deepEqual(JSON.parse((await visit(path,signed.cookie)).body).rows,[]);
  assert.equal((await visit('/logout',signed.cookie,'POST','https://example.org')).status,403);
  await visit('/logout',signed.cookie,'POST');
  assert.equal((await visit('/api/session',signed.cookie)).status,401);
  assert.doesNotMatch((await visit('/',signed.cookie)).body,/Roster/);
  const retry = await visit('/auth/discord');
  const state = new URL(retry.location).searchParams.get('state');
  assert.equal((await visit('/auth/discord/callback?error=access_denied&state='+state,retry.cookie)).location,'/?error=cancelled');
  assert.equal(calls,4);
});

test('material requests survive reordering and reject stale or archived updates', t => {
  const db = openRoster(':memory:', ['Lead']);
  t.after(() => db.close());
  const fields = {title:'Bridge',description:'Repair',materials:'Wood\nNails\nWood'};
  const {change,list} = db.projects;
  assert.equal(change({...fields,action:'add'}),204);
  const request = {action:'material',id:1,index:2,materials:fields.materials,previous:'needed',state:'requested'};
  assert.equal(change(request,'unassigned'),403);
  assert.equal(change(request),204);
  assert.equal(change(request),409);
  assert.deepEqual(list()[0].materialStates,['needed','needed','requested']);
  const materials = 'Wood\nWood\nNails';
  assert.equal(change({...fields,action:'edit',id:1,materials}),204);
  assert.deepEqual(list()[0].materialStates,['needed','requested','needed']);
  assert.equal(change({...request,materials,index:1,previous:'requested',state:'gathered'}),204);
  assert.equal(change({action:'complete',id:1}),204);
  assert.equal(change({...request,materials,index:1,previous:'gathered',state:'needed'}),409);
});
