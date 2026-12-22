import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { setImmediate as settle } from 'node:timers/promises';
import { JSDOM } from 'jsdom';

const html = readFileSync('index.html', 'utf8');
const script = readFileSync('assets/js/main.js', 'utf8');
const employee = { id: 7, character: 'River', discord: 'river', title: 'Lead' };
const project = { id: 3, title: 'Bridge', description: '<b>Repair</b>',
  materials: ' Wood \n\n Nails ', image: 'https://example.org/photo.jpg' };

function page(t, hash = '') {
  const { window } = new JSDOM(html, { url: 'https://example.org/' });
  t.after(() => window.close());
  const { document, FormData, Option } = window;
  const $ = selector => document.querySelector(selector);
  const all = selector => [...document.querySelectorAll(selector)];
  const events = {};
  const redirects = [], posts = [], alerts = [], timers = new Map();
  const data = {
    session: { user: { id: '42', name: 'Alex', username: 'alex' }, remaining: 5000, admin: true },
    access: { rows: [] },
    admins: { rows: [] },
    titles: { rows: ['Boss'] },
    roster: { rows: [employee], titles: ['Lead'], canAdd: true, canEdit: true },
    projects: { rows: [project], canAdd: true, canEdit: true }
  };
  const state = { data, $, all, posts, alerts, timers, redirects, document, confirmed: true,
    status: {}, events, location: { hash, replace: url => redirects.push(url) } };
  // Drive lifecycle events and session time independently of jsdom's own page load.
  for (const dialog of all('dialog')) {
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; };
  }
  async function fetch(url, options = {}) {
    const key = url.slice('/api/'.length);
    if (options.method === 'POST') posts.push([url, JSON.parse(options.body)]);
    const status = state.status[options.method === 'POST' ? 'post' : key] ?? 200;
    return { status, ok: status === 200, json: () => data[key] };
  }
  runInNewContext(script, {
    URL,
    document, FormData, Option, fetch, location: state.location,
    window: { addEventListener: (name, fn) => { events[name] = fn; }, scrollTo() {} },
    confirm: () => state.confirmed, alert: message => alerts.push(message),
    setTimeout: (fn, ms) => { timers.set(fn, ms); return fn; }, clearTimeout: fn => timers.delete(fn)
  }, { filename: fileURLToPath(new URL('./assets/js/main.js', import.meta.url)) });
  state.start = async () => { await events.pageshow(); await settle(); };
  state.go = async hash => { state.location.hash = hash; events.hashchange(); await settle(); };
  state.click = async selector => {
    const target = $(selector);
    const toggle = target.matches('summary') && once(target.parentElement, 'toggle');
    target.click();
    if (toggle) await toggle;
    await settle();
  };
  state.fill = (selector, values) => {
    for (const [name, value] of Object.entries(values))
      $(selector + ' [name="' + name + '"]').value = value;
  };
  return state;
}

test('Projects verifies identity, controls admin visibility and expires the session', async t => {
  const p = page(t, '#unknown');
  const { $, events, timers } = p;
  assert.ok(p.document.body.hidden);
  await p.start();
  assert.equal($('#status').textContent, 'Signed in as Alex (@alex)');
  assert.equal($('#identity').textContent, 'Discord ID: 42');
  assert.equal($('#access').hidden, false);
  assert.equal($('nav [aria-current=page]').hash, '#projects');
  assert.equal($('#home'),null);
  assert.deepEqual(p.all('nav a').map(link=>link.textContent),['Projects','Roster','Signed-in Users','Admin']);
  assert.equal($('#sign-out').method, 'post');
  assert.equal($('#sign-out').getAttribute('action'), '/logout');
  p.data.session.admin = false;
  p.data.session.remaining = 100;
  await events.focus();
  assert.ok($('#access').hidden);
  assert.deepEqual([...timers.values()], [100]);
  timers.keys().next().value();
  assert.ok(p.document.body.hidden);
  assert.deepEqual(p.redirects, ['/']);
});

test('page restore closes dialogs and rejects a different account', async t => {
  const p = page(t, '#roster');
  await p.start();
  await p.click('#add');
  assert.ok(p.$('dialog').open);
  p.events.pagehide();
  assert.ok(p.document.body.hidden);
  assert.equal(p.$('dialog').open, false);
  p.data.session.user.id = '99';
  await p.start();
  assert.deepEqual(p.redirects, ['/']);
});

for (const [key, hash, selector, error] of [
  ['session', '#home', 'body', /verify your session/],
  ['access', '#admin', '#access-status', /load access/],
  ['roster', '#roster', '#notice', /load the roster/],
  ['projects', '#projects', '#project-status', /load projects/]
]) {
  for (const status of [401, 500]) test(key + ' handles HTTP ' + status, async t => {
    const p = page(t, hash);
    p.status[key] = status;
    await p.start();
    if (key === 'access') await p.click('#access summary');
    if (status === 401) assert.deepEqual(p.redirects, ['/']);
    else assert.match(p.$(selector).textContent, error);
  });
}

test('owner confirms granting and removing additional administrators', async t => {
  const p=page(t,'#admin');
  const id='123456789012345678';
  p.data.session.owner=true;
  await p.start();
  assert.equal(p.$('#admins').hidden,false);
  assert.equal(p.$('#owner-badge').hidden,false);
  assert.equal(p.$('#owner-status').hidden,false);
  await p.click('#admins summary');
  p.fill('#admin-form',{id});
  p.confirmed=false;
  await p.click('#admin-form button');
  assert.equal(p.posts.length,0);
  p.confirmed=true;
  p.data.admins.rows=[{id}];
  await p.click('#admin-form button');
  assert.deepEqual(p.posts.pop(),['/api/admins',{action:'grant',id}]);
  p.data.admins.rows=[];
  await p.click('#admin-list button');
  assert.deepEqual(p.posts.pop(),['/api/admins',{action:'revoke',id}]);
  p.fill('#delegate-form',{id});
  p.data.admins.revokers=[{id}];
  await p.click('#delegate-form button');
  assert.deepEqual(p.posts.pop(),['/api/admins',{action:'delegate',id}]);
  await p.click('#revokers button');
  assert.deepEqual(p.posts.pop(),['/api/admins',{action:'undelegate',id}]);
  assert.equal(p.$('#admin-list').childElementCount,0);
});

test('admin manages titles and cancels removal', async t => {
  const p = page(t,'#admin');
  await p.start();
  assert.equal(p.$('#admin').hidden,false);
  assert.equal(p.$('#admins').hidden,false);
  assert.ok(p.$('#delegation').hidden);
  p.data.admins.rows=[{id:'333333333333333333'}];
  await p.click('#admins summary');
  assert.equal(p.$('#admin-form').hidden,false);
  assert.equal(p.$('#admin-list button'),null);
  assert.ok(p.$('#owner-badge').hidden);
  assert.equal(p.$('#admin-link').getAttribute('aria-current'),'page');
  p.fill('#title-form',{title:' Lead '});
  p.data.titles.rows.push('Lead');
  await p.click('#title-form button');
  assert.deepEqual(p.posts.pop(),['/api/titles',{action:'add',title:'Lead'}]);
  assert.equal(p.all('#title-list li').length,2);
  p.confirmed=false;
  await p.click('#title-list button');
  assert.equal(p.posts.length,0);
  p.confirmed=true;
  await p.click('#title-list button');
  assert.deepEqual(p.posts.pop(),['/api/titles',{action:'remove',title:'Boss'}]);
});

test('empty title list disables new hires but preserves editing', async t => {
  const p=page(t,'#roster');
  p.data.roster.titles=[];
  await p.start();
  assert.ok(p.$('#add').disabled);
  assert.match(p.$('#notice').textContent,/admin must add a title/);
  await p.click('td button');
  assert.equal(p.$('#editor select').value,'Lead');
});

test('delegated member can remove admins without admin controls', async t => {
  const p=page(t,'#admin');
  const id='333333333333333333';
  p.data.session.admin=false;
  p.data.session.canRevoke=true;
  p.data.admins.rows=[{id}];
  const opened=once(p.$('#admins'),'toggle');
  await p.start();
  await opened;
  await settle();
  assert.ok(p.$('#admin-form').hidden && p.$('#delegation').hidden);
  assert.ok(p.$('#access').hidden && p.$('.title-panel').hidden);
  await p.click('#admin-list button');
  assert.deepEqual(p.posts.pop(),['/api/admins',{action:'revoke',id}]);
});

test('sign-ins show Discord details as text and clear when admin rights are lost',async t=>{
  const p=page(t,'#signins');
  p.data.signins={rows:[{id:'123456789012345678',name:'<b>River</b>',username:'river'}]};
  await p.start();
  assert.equal(p.$('#signins-link').hidden,false);
  assert.deepEqual(p.all('#signins td').map(cell=>cell.textContent),['<b>River</b>','@river','123456789012345678','Add to roster']);
  p.data.session.admin=false;
  p.data.session.canRevoke=true;
  await p.events.focus();
  assert.ok(p.$('#signins').hidden && p.$('#signins-link').hidden);
  assert.equal(p.$('#signins tbody').childElementCount,0);
  await p.go('#signins');
  assert.equal(p.$('#projects').hidden,false);
});

test('add from signed-in users prefills Discord and saves only after confirmation',async t=>{
  const p=page(t,'#signins');
  p.data.signins={rows:[{id:'123456789012345678',name:'River',username:'river'}]};
  await p.start();
  await p.click('#signins td button');
  assert.equal(p.$('#editor [name=discord]').value,'river');
  assert.equal(p.$('#editor [name=character]').value,'');
  await p.click('#cancel');
  assert.equal(p.posts.length,0);
  await p.click('#signins td button');
  p.fill('#editor',{character:'Riley',title:'Lead'});
  await p.click('#editor button:last-child');
  assert.deepEqual(p.posts.pop(),['/api/roster',{character:'Riley',discord:'river',title:'Lead',action:'add'}]);
  assert.match(p.$('#signin-status').textContent,/Riley added/);
  assert.equal(p.$('#signins').hidden,false);
});

test('direct admin link stays hidden from members', async t => {
  const p=page(t,'#admin');
  p.data.session.admin=false;
  await p.start();
  assert.ok(p.$('#admin-link').hidden && p.$('#admin').hidden);
  assert.equal(p.$('#projects').hidden,false);
});

test('admin validates, grants multiple permissions and confirms individual revocation', async t => {
  const p = page(t,'#admin');
  const { $, click } = p;
  await p.start();
  await click('#access summary');
  assert.match($('#access-status').textContent, /No additional/);
  const id = '123456789012345678';
  p.fill('#grant', { id });
  await click('#grant button');
  assert.match($('#access-status').textContent, /at least one/);
  await click('[value=researcher]');
  await click('[value=roster_add]');
  p.status.post = 400;
  await click('#grant button');
  assert.match($('#access-status').textContent, /valid Discord/);
  p.status.post = 200;
  p.data.access.rows = [{ id, role: 'researcher' }];
  await click('#grant button');
  assert.deepEqual(p.posts.at(-1), ['/api/access', { action: 'grant', id, roles: ['researcher', 'roster_add'] }]);
  assert.match($('#grants li').textContent, /Add projects/);
  assert.equal($('#grant input').value, '');
  p.confirmed = false;
  await click('#grants button');
  assert.equal(p.posts.length, 2);
  p.confirmed = true;
  p.data.access.rows = [];
  await click('#grants button');
  assert.deepEqual(p.posts.at(-1), ['/api/access', { action: 'revoke', id, role: 'researcher' }]);
  assert.equal($('#grants').childElementCount, 0);
});

test('roster supports legacy titles, editing, adding and confirmed removal', async t => {
  const p = page(t, '#roster');
  const { $, click, fill } = p;
  p.data.roster.titles = ['Manager'];
  await p.start();
  assert.deepEqual(p.all('td').slice(0,3).map(cell => cell.textContent), ['River','river','Lead']);
  await click('td button');
  assert.match($('option:checked').textContent, /current only/);
  fill('#editor', { title: 'Manager' });
  await click('#editor button:last-child');
  assert.deepEqual(p.posts.pop(), ['/api/roster', { ...employee, title: 'Manager', action: 'edit' }]);
  await click('#add');
  assert.equal($('select').options.length, 2);
  const fields = { character: 'Sam', discord: 'sam', title: 'Manager' };
  fill('#editor', fields);
  await click('#editor button:last-child');
  assert.deepEqual(p.posts.pop(), ['/api/roster', { ...fields, action: 'add' }]);
  p.confirmed = false;
  await click('td button:last-child');
  assert.equal(p.posts.length, 0);
  p.confirmed = true;
  p.data.roster.rows = [];
  await click('td button:last-child');
  assert.deepEqual(p.posts.pop(), ['/api/roster', { action: 'remove', id: 7 }]);
  assert.ok($('table').hidden);
  assert.match($('#notice').textContent, /No employees/);
});

test('saved project text stays literal and untrusted links are omitted', async t => {
  const p = page(t, '#projects');
  const title = "O'Brien <b>Workshop</b>";
  p.data.projects.rows = ['data:text/plain,photo', 'https://user@example.org/photo', 'invalid']
    .map((image,id) => ({...project,id:id+1,title,image}));
  await p.start();
  assert.equal(p.$('article h3').textContent, title);
  assert.equal(p.$('article b, article a, article img'), null);
});

test('projects render text, materials, image fallback and archive transitions', async t => {
  const p = page(t, '#projects');
  const { $, click } = p;
  await p.start();
  assert.equal($('article p').textContent, project.description);
  assert.deepEqual(p.all('article li').map(li => li.textContent), ['Wood','Nails']);
  assert.equal($('article a').href, project.image);
  assert.equal($('article a').rel, 'noopener noreferrer');
  $('article img').onerror();
  assert.match($('article a').textContent, /Open image/);
  for (const action of ['complete', 'reopen']) {
    p.data.projects.rows = [{ ...project, completed: action === 'complete' }];
    await click('footer button:nth-child(2)');
    assert.deepEqual(p.posts.pop(), ['/api/projects', { id: 3, action }]);
    assert.equal($('#archive').hidden, action === 'reopen');
    assert.equal($('#completed').childElementCount, Number(action === 'complete'));
  }
  p.confirmed = false;
  await click('.delete-project');
  assert.equal(p.posts.length, 0);
  p.confirmed = true;
  p.data.projects.rows = [];
  await click('.delete-project');
  assert.deepEqual(p.posts.pop(), ['/api/projects', { id: 3, action: 'delete' }]);
  assert.match($('#project-status').textContent, /No ongoing/);
});

test('project edit preserves fields and add starts with a blank form', async t => {
  const p = page(t, '#projects');
  await p.start();
  await p.click('footer button');
  p.fill('#project-form', { title: 'Road' });
  await p.click('#project-form [type=submit]');
  assert.deepEqual(p.posts.pop(), ['/api/projects', { ...project, title: 'Road', action: 'edit' }]);
  await p.click('#new-project');
  assert.equal(p.$('#project-form input').value, '');
  const fields = { title: 'Roof', description: 'Fix', materials: 'Tiles', image: '' };
  p.fill('#project-form', fields);
  await p.click('#project-form [type=submit]');
  assert.deepEqual(p.posts.pop(), ['/api/projects', { ...fields, id: 0, action: 'add' }]);
  assert.equal(p.$('#project-dialog').open, false);
});

for (const [key, add, edit, submit, error, cancel, validation] of [
  ['roster', '#add', 'td button', '#editor button:last-child', '#problem', '#cancel', /three fields/],
  ['projects', '#new-project', 'footer button', '#project-form [type=submit]', '#project-error', '#dismiss', /HTTPS/]
]) {
  test(key + ' separates read, add and edit permissions', async t => {
    const p = page(t, '#' + key);
    Object.assign(p.data[key], { canEdit: false, canAdd: false });
    await p.start();
    assert.ok(p.$(add).hidden);
    assert.equal(p.$(edit), null);
    p.data[key].canAdd = true;
    await p.go('#' + key);
    assert.equal(p.$(add).hidden, false);
    assert.equal(p.$(edit), null);
    await p.click(add);
    await p.click(cancel);
    assert.equal(p.$('dialog[open]'), null);
  });

  test(key + ' keeps failed edits open for retry and redirects on expiry', async t => {
    const p = page(t, '#' + key);
    await p.start();
    await p.click(edit);
    for (const status of [400, 500, 401]) {
      p.status.post = status;
      p.$(submit).click();
      assert.ok(p.$(submit).disabled);
      await settle();
      assert.equal(p.$(submit).disabled, false);
      if (status === 401) assert.deepEqual(p.redirects, ['/']);
      else {
        assert.ok(p.$('dialog[open]'));
        assert.match(p.$(error).textContent, status === 400 ? validation : /Could not save/);
      }
    }
  });

  test(key + ' ignores stale results after navigation', async t => {
    const p = page(t);
    await p.start();
    const pending = Promise.withResolvers();
    const original = p.data[key];
    p.data[key] = pending.promise;
    await p.go('#' + key);
    await p.go('#admin');
    pending.resolve(original);
    await settle();
    assert.equal(p.$(edit), null);
    assert.ok(p.$(add).hidden);
    assert.deepEqual(p.all('main section:not([hidden])').map(node => node.id), ['admin']);
  });
}


test('failed project actions restore controls and report the failure', async t => {
  const p = page(t, '#projects');
  p.data.projects.rows = [project, { ...project, id: 4, image: '' }];
  await p.start();
  assert.equal(p.$('#project-status').textContent, '2 ongoing projects');
  p.status.post = 500;
  await p.click('footer button:nth-child(2)');
  assert.match(p.$('#project-status').textContent, /Could not save/);
  await p.click('.delete-project');
  assert.match(p.alerts[0], /confirm deletion/);
  assert.equal(p.$('footer button:disabled'), null);
  assert.equal(p.all('article').length, 2);
});

test('failed removal keeps employees visible', async t => {
  const p = page(t, '#roster');
  p.data.roster.rows = [employee, { ...employee, id: 8, character: 'Sam' }];
  delete p.data.roster.titles;
  await p.start();
  assert.equal(p.$('#notice').textContent, '2 employees');
  p.status.post = 500;
  await p.click('td button:last-child');
  assert.match(p.$('#notice').textContent, /Could not save/);
  assert.equal(p.all('tbody tr').length, 2);
});

test('failed grants retain selections and expired grants redirect', async t => {
  const p = page(t,'#admin');
  await p.start();
  await p.click('#access summary');
  p.fill('#grant', { id: '123456789012345678' });
  await p.click('[value=researcher]');
  p.status.post = 500;
  await p.click('#grant button');
  assert.match(p.$('#access-status').textContent, /Could not load/);
  assert.ok(p.$('[value=researcher]').checked);
  p.status.post = 401;
  await p.click('#grant button');
  assert.deepEqual(p.redirects, ['/']);
});

test('leaving the roster before fetch resolves ignores the obsolete response', async t => {
  const p = page(t);
  await p.start();
  p.status.roster = 401;
  p.location.hash = '#roster';
  p.events.hashchange();
  await p.go('#home');
  assert.deepEqual(p.redirects, []);
  assert.equal(p.$('#projects').hidden, false);
});
