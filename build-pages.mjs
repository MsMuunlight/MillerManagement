import { copyFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { dirname, join } from 'node:path';

// Always stage a fresh, explicit allowlist. Never publish the project root.
mkdirSync('dist',{recursive:true});
const dir = mkdtempSync('dist/pages-');
for (const file of ['index.html','assets/css/styles.css','assets/js/main.js',
                    'assets/images/miller-icon.svg','assets/images/ridges.svg']) {
  const target = join(dir,file);
  mkdirSync(dirname(target),{recursive:true});
  copyFileSync(file,target);
}
console.log('Static Pages artifact:', dir);
