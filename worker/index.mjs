import login from '../login.html';
import rawTitles from '../roster-titles.txt';
import { handle } from './router.mjs';

const titles = [...new Set(rawTitles.split('\n').map(t => t.trim()).filter(Boolean))];
export default {
  fetch(request, env) {
    return handle(request,env,{login,titles,fetch: (url, options) => fetch(url, options)});
  }
};
