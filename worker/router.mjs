import { api } from './data.mjs';
import { recordSignIn } from '../signins.mjs';

const assets = new Map([
  ['/assets/css/styles.css','text/css'],
  ['/assets/images/miller-icon.svg','image/svg+xml'],
  ['/assets/images/ridges.svg','image/svg+xml'],
  ['/assets/js/main.js','text/javascript'],
  ['/','text/html']
]);
const hex = bytes => Array.from(bytes,b => b.toString(16).padStart(2,'0')).join('');
const nonce = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const digest = async value => hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))));
const cookie = (name,value,seconds) =>
  '__Host-' + name + '=' + value + '; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + seconds;

async function route(request,env,resources) {
  const {DB:db,DISCORD_CLIENT_ID:client_id,DISCORD_CLIENT_SECRET:client_secret} = env;
  const {origin,pathname:path,searchParams} = new URL(request.url);
  const read = request.method === 'GET';
  const empty = status => new Response(null,{status});
  if (!read && request.method !== 'POST') return empty(405);
  if (!read && request.headers.get('origin') !== origin) return empty(403);
  const cookies = request.headers.get('cookie') || '';
  const key = cookies.match(/(?:^|; *)__Host-miller=([a-f0-9]{64})(?:;|$)/)?.[1];
  const redirect = (location,...values) => {
    const headers = new Headers({location});
    for (const value of values) headers.append('Set-Cookie',value);
    return new Response(null,{status:303,headers});
  };
  const redirect_uri = origin + '/auth/discord/callback';
  const configured = Boolean(client_id && client_secret);
  if (read && path === '/auth/discord') {
    if (!configured) return empty(503);
    const state = nonce();
    const url = 'https://discord.com/oauth2/authorize?' + new URLSearchParams({
      client_id,redirect_uri,response_type:'code',scope:'identify',state
    });
    return redirect(url,cookie('state',state,600));
  }
  if (read && path === '/auth/discord/callback') {
    const state = cookies.match(/(?:^|; *)__Host-state=([a-f0-9]{64})(?:;|$)/)?.[1];
    const clear = cookie('state','',0);
    const code = searchParams.get('code');
    if (!configured || !state || state !== searchParams.get('state') || !code)
      return redirect('/?error=login',clear);
    try {
      const token = await resources.fetch('https://discord.com/api/oauth2/token',{
        method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),
        body:new URLSearchParams({client_id,client_secret,redirect_uri,code,grant_type:'authorization_code'})
      });
      if (!token.ok) throw Error();
      const {access_token} = await token.json();
      if (!access_token) throw Error();
      const profile = await resources.fetch('https://discord.com/api/v10/users/@me',{
        headers:{Authorization:'Bearer '+access_token},redirect:'manual',signal:AbortSignal.timeout(10000)
      });
      if (!profile.ok) throw Error();
      const {id,username,global_name} = await profile.json();
      if (!id || !username) throw Error();
      const secret = nonce();
      const now = Date.now();
      await db.batch([
        db.prepare(recordSignIn).bind(id,global_name || username,username),
        db.prepare('DELETE FROM web_sessions WHERE expires <= ?').bind(now),
        db.prepare('DELETE FROM web_sessions WHERE digest=?').bind(key ? await digest(key) : ''),
        db.prepare('INSERT INTO web_sessions(digest,profile,expires) VALUES (?,?,?)')
          .bind(await digest(secret),JSON.stringify({id,username,name:global_name || username}),now+28800000)
      ]);
      return redirect('/#projects',clear,cookie('miller',secret,28800));
    } catch { return redirect('/?error=login',clear); }
  }
  if (!read && path === '/logout') {
    if (key) await db.prepare('DELETE FROM web_sessions WHERE digest=?').bind(await digest(key)).run();
    return redirect('/',cookie('miller','',0),cookie('state','',0));
  }
  const publicAsset = read && assets.has(path) && path !== '/' && path !== '/assets/js/main.js';
  if (!publicAsset) {
    const session = key && await db.prepare('SELECT profile,expires FROM web_sessions WHERE digest=? AND expires>?')
      .bind(await digest(key),Date.now()).first();
    if (!session) {
      if (!read || path !== '/') return empty(401);
      const message = !configured ? 'Discord sign-in is not configured.' :
        searchParams.has('error') ? 'Sign-in failed or was cancelled. Please try again.' : 'Sign in with your Discord account.';
      const html = resources.login.replace('<!--message-->',message)
        .replace('<!--login-->',configured ? '<a href="/auth/discord">Continue with Discord</a>' : '');
      return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8'}});
    }
    if (path.startsWith('/api/')) return api(request,env,path.slice(5),session,resources.titles);
  }
  if (!read || !assets.has(path)) return empty(404);
  // Use the version from the published HTML, never forward arbitrary query strings.
  const file = path === '/' ? 'index.html' : path.slice(1);
  const upstream = new URL(file,env.PAGES_BASE);
  const version = searchParams.get('v');
  if ((path === '/assets/js/main.js' || path === '/assets/css/styles.css') &&
      /^[a-f0-9]{16}$/.test(version ?? '')) {
    upstream.searchParams.set('v',version);
  } else if (path === '/' || path === '/assets/js/main.js' || path === '/assets/css/styles.css') {
    // Refresh the initial switch to versioned assets, including old open pages.
    upstream.searchParams.set('release','e184872');
  }
  const response = await resources.fetch(upstream.href,{redirect:'manual'});
  if (!response.ok) return empty(502);
  return new Response(response.body,{headers:{'Content-Type':assets.get(path)+'; charset=utf-8'}});
}

export async function handle(request,env,resources) {
  let response;
  try { response = await route(request,env,resources); }
  catch { response = new Response('Service unavailable',{status:503}); }
  response.headers.set('Cache-Control','no-store');
  // A no-referrer form POST can send Origin: null and fail the logout origin check.
  const home = request.method === 'GET' && new URL(request.url).pathname === '/';
  response.headers.set('Referrer-Policy',home ? 'same-origin' : 'no-referrer');
  response.headers.set('X-Content-Type-Options','nosniff');
  response.headers.set('Content-Security-Policy',"default-src 'self'; img-src 'self' https:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  return response;
}
