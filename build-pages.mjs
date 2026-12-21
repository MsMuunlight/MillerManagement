import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';

// Always stage a fresh, explicit allowlist. Never publish the project root.
mkdirSync('dist',{recursive:true});
const dir = mkdtempSync('dist/pages-');
let html = readFileSync('index.html','utf8');
for (const file of ['assets/css/styles.css','assets/js/main.js',
                    'assets/images/miller-icon.svg','assets/images/ridges.svg']) {
  const target = join(dir,file);
  mkdirSync(dirname(target),{recursive:true});
  copyFileSync(file,target);
  if (file.endsWith('.css') || file.endsWith('.js')) {
    const version = createHash('sha256').update(readFileSync(target)).digest('hex').slice(0,16);
    html = html.replace('"' + file + '"', '"' + file + '?v=' + version + '"');
  }
}
writeFileSync(join(dir,'index.html'),html);
console.log('Static Pages artifact:', dir);
