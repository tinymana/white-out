/**
 * Packs the production build into one HTML file that runs by double-clicking it.
 *   npm run build:single   ->  dist-single/whiteout.html
 */
import { build } from 'vite';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = 'dist-single';
await build({
  logLevel: 'warn',
  build: { outDir: out, emptyOutDir: true, assetsInlineLimit: 1e8, cssCodeSplit: false, copyPublicDir: false, rollupOptions: { output: { codeSplitting: false } } },
});
const assets = readdirSync(join(out, 'assets'));
const read = (ext) => readFileSync(join(out, 'assets', assets.find((f) => f.endsWith(ext))), 'utf8');
const art = Object.fromEntries(readdirSync('public/art').map((f) => [`art/${f}`, `data:image/webp;base64,${readFileSync(join('public/art', f)).toString('base64')}`]));

// Art is referenced by path in script and styles; register it once and resolve at runtime.
let js = read('.js').replaceAll('</script', '<\\/script');
let css = read('.css');
for (const [k, v] of Object.entries(art)) {
  css = css.replace(new RegExp(`url\\((["']?)[./]*${k.replace('.', '\\.')}\\1\\)`, 'g'), `url(${v})`);
  js = js.replaceAll(new RegExp(`(["'\`])${k.replace('.', '\\.')}\\1`, 'g'), `__art[${JSON.stringify(k)}]`);
}
const icon = `data:image/svg+xml;base64,${readFileSync('public/icon.svg').toString('base64')}`;
const html = readFileSync('index.html', 'utf8')
  .replace(/<link rel="icon"[^>]*>/, () => `<link rel="icon" href="${icon}">`)
  .replace(/<link rel="preload"[^>]*>\s*/, '')
  .replace('</head>', () => `<style>${css}</style></head>`)
  .replace(/<script type="module"[^>]*><\/script>/, () => `<script>window.__art=${JSON.stringify(art)}</script><script type="module">${js}</script>`);
rmSync(out, { recursive: true });
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'whiteout.html'), html);
console.log(`dist-single/whiteout.html  ${(html.length / 1e6).toFixed(1)} MB`);
