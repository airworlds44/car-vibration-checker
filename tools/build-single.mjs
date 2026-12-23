// Optional: packs the whole app into one HTML file, for looking at the screens and the demo where only one file fits.
// It has no offline support and cannot be installed. Usage: node tools/build-single.mjs out.html
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { mkdirSync } from 'node:fs';

const app = new URL('../app/', import.meta.url);
const read = (f) => readFileSync(new URL(f, app), 'utf8');
const order = ['settings', 'tyre', 'dsp', 'analysis', 'demo', 'worker', 'csv', 'storage', 'recorder', 'run-analysis', 'results', 'app'];

function wrap(name) {
  const names = [];
  let s = read(`js/${name}.js`)
    .replace(/^import \{([^}]+)\} from '\.\/([\w-]+)\.js';/gm, (_, n, m) => `const {${n}} = need('${m}');`)
    .replace(/^import \* as (\w+) from '\.\/([\w-]+)\.js';/gm, (_, n, m) => `const ${n} = need('${m}');`)
    .replace(/import\('\.\/([\w-]+)\.js'\)/g, (_, m) => `Promise.resolve(need('${m}'))`)
    .replace(/new URL\('\.\/worker\.js', import\.meta\.url\)/g, "''")
    .replace(/^export ((?:async )?(?:const|function|class)) (\w+)/gm, (_, k, n) => { names.push(n); return `${k} ${n}`; });
  if (/^\s*(import|export)\b/m.test(s)) throw new Error(`cannot pack ${name}.js`);
  return `'${name}': function () {\n${s}\nreturn { ${names.join(', ')} };\n},\n`;
}
const packed = `const parts = {\n${order.map(wrap).join('')}};\nconst made = {};\nfunction need(n) { return made[n] || (made[n] = parts[n]()); }\n`;
const page = `"use strict";
const packed = document.getElementById('packed').textContent;
globalThis.SINGLE_FILE_WORKER = () => new Worker(URL.createObjectURL(new Blob([packed + "\\nneed('worker');"], { type: 'text/javascript' })));
new Function(packed + "\\nneed('app');")();`;

const icon = `data:image/svg+xml,${encodeURIComponent(read('icons/icon.svg'))}`;
const html = read('index.html')
  .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n/, '')
  .replace(/<link rel="(manifest|apple-touch-icon)"[^>]*>\n/g, '')
  .replace(/<link rel="icon"[^>]*>/, `<link rel="icon" href="${icon}">`)
  .replace('<link rel="stylesheet" href="css/style.css">', () => `<style>\n${read('css/style.css')}</style>`)
  .replace('<script type="module" src="js/app.js"></script>', () => `<script type="text/plain" id="packed">\n${packed.replace(/<\/script/gi, '<\\/script')}</script>\n<script>\n${page}\n</script>`);
const out = process.argv[2] || 'car-vibration-checker-preview.html';
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`${out}: ${Math.round(html.length / 1024)} KB`);
