import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getPlatformProxy } from 'wrangler';
import { handle } from './worker/router.mjs';

test('Worker with local D1: sign in, grants, projects, roster and logout',async t => {
  const proxy = await getPlatformProxy({persist:false, remoteBindings:false, envFiles:[]});
  t.after(() => proxy.dispose());
  const env = {DB:proxy.env.DB,DISCORD_CLIENT_ID:'123',DISCORD_CLIENT_SECRET:'fake',
    ROSTER_ADMIN_ID:'111111111111111111',PAGES_BASE:'https://example.org/MillerManagement/'};
  for (const file of ['schema','sessions']) {
    const sql = readFileSync('d1/'+file+'.sql','utf8');
    for (const statement of sql.split(';').filter(s=>s.trim())) await env.DB.prepare(statement).run();
  }
  let id = env.ROSTER_ADMIN_ID;
  const resources = {login:readFileSync('login.html','utf8'),titles:['Boss'],fetch:async (url,options) => {
    assert.equal(options.redirect,'manual');
    if(url.endsWith('/token')) return Response.json({access_token:'fake'});
    if(url.endsWith('/@me')) return Response.json({id,username:'tester'});
    assert.equal(url,env.PAGES_BASE+'index.html');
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
    assert.equal(result.headers.get('location'),'/');
    return result.headers.getSetCookie().find(c=>c.startsWith('__Host-miller=')).split(';')[0];
  };
  assert.match(await (await visit('/')).text(),/Continue with Discord/);
  assert.equal((await visit('/api/roster')).status,401);
  assert.equal((await visit('/auth/discord/callback?code=test')).headers.get('location'),'/?error=login');
  const admin=await login();
  assert.equal(await (await visit('/',admin)).text(),'frontend');
  id='222222222222222222';
  const member=await login();
  const add={action:'add',character:'Example',discord:'tester',title:'Boss'};
  const project={action:'add',title:'Build',description:'Example',materials:'Wood'};
  const access={action:'grant',id,roles:['roster_add','researcher']};
  assert.equal((await visit('/api/access',member,access)).status,403);
  assert.equal((await visit('/api/roster',member,add)).status,403);
  assert.equal((await visit('/api/access',admin,access,'https://wrong.test')).status,403);
  assert.equal((await visit('/api/access',admin,access)).status,204);
  assert.equal((await visit('/api/roster',member,add)).status,204);
  assert.equal((await visit('/api/projects',member,project)).status,204);
  assert.equal((await (await visit('/api/roster',member)).json()).rows[0].character,'Example');
  const remove={action:'delete',id:1};
  assert.equal((await visit('/api/projects',member,remove)).status,403);
  assert.equal((await visit('/api/projects',admin,remove)).status,204);
  assert.equal((await visit('/api/access',admin,{action:'revoke',role:'researcher',id})).status,204);
  assert.equal((await visit('/api/projects',member,project)).status,403);
  assert.equal((await visit('/logout',member,{})).status,303);
  assert.equal((await visit('/api/session',member)).status,401);
});
