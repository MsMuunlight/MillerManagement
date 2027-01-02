import { noteRights } from './notes.mjs';
import { contentSecurityPolicy, validChange } from './security.mjs';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { openRoster } from './roster.mjs';
import { permits } from './admins.mjs';

const origin = 'http://localhost:8000';
const redirect_uri = origin + '/auth/discord/callback';
const login = readFileSync(new URL('./login.html', import.meta.url), 'utf8');
const errors = new Map([
  ['expired', 'This sign-in link is invalid or expired. Please try again.'],
  ['cancelled', 'Sign-in cancelled. You can try again whenever you’re ready.'],
  ['failed', 'Discord sign-in failed. Please try again.']
]);
const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/assets/images/ridges.svg', ['assets/images/ridges.svg', 'image/svg+xml']],
  ['/assets/images/miller-icon.svg', ['assets/images/miller-icon.svg', 'image/svg+xml']],
  ['/assets/css/styles.css', ['assets/css/styles.css', 'text/css']],
  ['/assets/js/main.js', ['assets/js/main.js', 'text/javascript']]
].map(([path, [name, type]]) => [path, [readFileSync(new URL(name, import.meta.url)), type]]));

export function app({ DISCORD_CLIENT_ID: client_id, DISCORD_CLIENT_SECRET: client_secret, ROSTER_ADMIN_ID }, request = fetch, database, titles) {
  const roster = openRoster(database, titles);
  const sessions = new Map();
  const configured = Boolean(client_id && client_secret);
  const timer = setInterval(() => {
    for (const [key, value] of sessions)
      if (value.until <= Date.now()) sessions.delete(key);
  }, 60000).unref();

  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', req.method === 'GET' && req.url.split('?')[0] === '/' ? 'same-origin' : 'no-referrer');
    res.setHeader('Content-Security-Policy', contentSecurityPolicy);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const send = (status, body = '', type = 'text/plain') => {
      res.writeHead(status, {'Content-Type': type + '; charset=utf-8'});
      res.end(body);
    };
    if (req.headers.host !== 'localhost:8000' || !req.url.startsWith('/')) return send(400);
    const {pathname, searchParams} = new URL(origin + req.url);
    const key = req.headers.cookie?.match(/(?:^|; *)miller=([a-f0-9]{64})(?:;|$)/)?.[1];
    const current = sessions.get(key);
    const session = current?.until > Date.now() ? current : null;
    function replace(data, seconds) {
      sessions.delete(key);
      const id = seconds ? randomBytes(32).toString('hex') : '';
      if (seconds) sessions.set(id, {...data, until: Date.now() + seconds * 1000});
      res.setHeader('Set-Cookie', 'miller=' + id + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + seconds);
    }
    function redirect(location) {
      res.writeHead(303, {Location: location});
      res.end();
    }
    if (!session?.user) {
      if (req.method === 'GET' && pathname === '/') {
        const message = configured
          ? errors.get(searchParams.get('error')) ?? 'Sign in with your Discord account.'
          : 'Discord login needs setup. Add the credentials to .env and restart the server.';
        return send(200, login.replace('<!--message-->', message)
          .replace('<!--login-->', configured ? '<a href="/auth/discord">Continue with Discord</a>' : ''), 'text/html');
      }
      if (!['/auth/discord', '/auth/discord/callback', '/assets/css/styles.css', '/assets/images/miller-icon.svg', '/assets/images/ridges.svg'].includes(pathname))
        return send(files.has(pathname) || pathname.startsWith('/api/') || pathname === '/logout' ? 401 : 404);
    }
    if (req.method === 'POST' && pathname === '/logout') {
      if (req.headers.origin !== origin) return send(403);
      replace({}, 0);
      return redirect('/');
    }
    const owner = Boolean(session?.user && session.user.id === ROSTER_ADMIN_ID);
    const currentRights = () => roster.admins.rights(session.user.id,owner);
    if (pathname === '/api/signins') {
      if (!currentRights().admin) return send(403);
      if (req.method !== 'GET') return send(405);
      return send(200,JSON.stringify({rows:roster.signIns.list()}),'application/json');
    }
    if (['/api/notes','/api/roster','/api/projects','/api/access','/api/titles','/api/admins'].includes(pathname)) {
      const {admin,canRevoke} = currentRights();
      if (pathname === '/api/admins' && !admin && !canRevoke) return send(403);
      if (['/api/access','/api/titles'].includes(pathname) && !admin) return send(403);
      const store = pathname === '/api/notes' ? roster.notes : pathname === '/api/projects' ? roster.projects :
        pathname === '/api/admins' ? roster.admins :
        pathname === '/api/titles' ? roster.titleStore :
        pathname === '/api/access' ? roster.access : roster;
      function permissions() {
        const roles = roster.access.roles(session.user.id);
        if (store === roster.notes) return noteRights(admin, roles);
        const canEdit = admin || (store === roster && roles.includes('roster_editor'));
        const canAdd = admin || (store === roster && roles.includes('roster_add')) ||
          (store === roster.projects && roles.includes('researcher'));
        return {canEdit, canAdd, canAssign: admin || roles.includes('project_assign')};
      }
      try {
        if (req.method === 'GET') {
          if (store === roster.admins) return send(200,JSON.stringify({
            rows:store.list().filter(row=>row.id!==ROSTER_ADMIN_ID),
            revokers:owner ? store.revokers().filter(row=>row.id!==ROSTER_ADMIN_ID) : undefined
          }),'application/json');
          const rights = permissions();
          if (store === roster.notes && !rights.canView) return send(403);
          const rows = store === roster.projects ? store.list(session.user.id) : store === roster.access
            ? store.list().filter(row => row.id !== ROSTER_ADMIN_ID) : store.list();
          const members = store === roster.projects && (rights.canAdd || rights.canAssign) ? store.members() : undefined;
          return send(200, JSON.stringify({...rights, rows, members, titles: rights.canEdit || rights.canAdd ? store.titles : undefined}), 'application/json');
        }
        if (req.headers.origin !== origin) return send(403);
        if (req.method !== 'POST') return send(405);
        if (req.headers['content-type'] !== 'application/json') return send(415);
        let body = '';
        req.setEncoding('utf8');
        for await (const chunk of req) {
          body += chunk;
          if (body.length > (['/api/projects','/api/notes'].includes(pathname) ? 65536 : 32768)) return send(413);
        }
        const change = JSON.parse(body);
        if (store === roster.admins) {
          if (!permits(currentRights(),change?.action)) return send(403);
          if (change?.id === ROSTER_ADMIN_ID || !validChange('admins', change)) return send(400);
          return send(store.change(change,ROSTER_ADMIN_ID));
        }
        if (admin && !currentRights().admin) return send(403);
        const rights = permissions();
        if (store === roster.notes) {
          if (!rights.canEdit) return send(403);
          if (!validChange('notes',change)) return send(400);
          const result = store.change(change,rights);
          return result.id ? send(201,JSON.stringify(result),'application/json') : send(result);
        }
        const allowed = store === roster.projects && change?.action === 'assign' ? rights.canAssign
          : store === roster.projects && change?.action === 'material'
            ? rights.canAssign || (rights.canAdd && change.state !== 'gathered' && change.previous !== 'gathered')
          : change?.action === 'add' ? rights.canAdd : rights.canEdit;
        if (!allowed && store === roster.projects && (change?.action === 'edit' ||
            (change?.action === 'material' && ![change.previous,change.state].includes('gathered')))) {
          if (!validChange('projects', change)) return send(400);
          return send(store.change(change, session.user.id));
        }
        if (!allowed) return send(403);
        if (store === roster.access && change?.id === ROSTER_ADMIN_ID) return send(400);
        if (!validChange(pathname.slice('/api/'.length), change)) return send(400);
        const result = store === roster.projects ? store.change(change) : store.change(change,currentRights());
        return send(result);
      } catch (err) {
        return send(err instanceof SyntaxError ? 400 : 500);
      }
    }
    if (req.method !== 'GET') return send(405);
    if (files.has(pathname)) return send(200, ...files.get(pathname));
    if (pathname === '/api/session')
      return send(200, JSON.stringify({user: session.user, ...currentRights(), notes: noteRights(currentRights().admin, roster.access.roles(session.user.id)), remaining: session.until - Date.now()}), 'application/json');
    if (pathname === '/auth/discord') {
      if (!configured) return redirect('/?error=setup');
      if (session?.user) return redirect('/#projects');
      const state = randomBytes(32).toString('hex');
      replace({state}, 600);
      return redirect('https://discord.com/oauth2/authorize?' + new URLSearchParams({
        client_id, redirect_uri, response_type: 'code', scope: 'identify', state
      }));
    }
    if (pathname !== '/auth/discord/callback') return send(404);
    if (!session?.state || session.state !== searchParams.get('state'))
      return redirect('/?error=expired');
    sessions.delete(key);
    if (searchParams.get('error') === 'access_denied') return redirect('/?error=cancelled');
    const code = searchParams.get('code');
    if (!code) return redirect('/?error=failed');
    try {
      const token = await request('https://discord.com/api/oauth2/token', {
        method: 'POST', signal: AbortSignal.timeout(10000), redirect: 'error',
        body: new URLSearchParams({client_id, client_secret, grant_type: 'authorization_code', code, redirect_uri})
      });
      if (!token.ok) throw Error();
      const {access_token} = await token.json();
      if (!access_token) throw Error();
      const profile = await request('https://discord.com/api/v10/users/@me', {
        headers: {Authorization: 'Bearer ' + access_token}, signal: AbortSignal.timeout(10000), redirect: 'error'
      });
      if (!profile.ok) throw Error();
      const {id, username, global_name} = await profile.json();
      if (!id || !username) throw Error();
      const user = {id, username, name: global_name || username};
      roster.signIns.record(user);
      replace({user}, 28800);
      return redirect('/#projects');
    } catch {
      return redirect('/?error=failed');
    }
  });
  server.once('close', () => { clearInterval(timer); roster.close(); });
  return server;
}

if (import.meta.main) {
  app(process.env).listen(8000, 'localhost', () => console.log('Open ' + origin));
}
