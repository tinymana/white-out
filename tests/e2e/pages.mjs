/**
 * Serves the repository exactly as GitHub Pages does when it publishes from the branch (plain files, under
 * /white-out/) and checks that the public link reaches a running game.
 *   npm run release && npm run e2e:pages
 */
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff' };
const server = createServer((q, r) => {
  const path = decodeURIComponent(new URL(q.url, 'http://x').pathname);
  let f = path.startsWith('/white-out/') ? normalize(join('.', path.slice(11))) : '';
  if (path === '/white-out/' || (f && existsSync(f) && statSync(f).isDirectory())) f = join(f || '.', 'index.html');
  if (!f || f.startsWith('..') || !existsSync(f)) return r.writeHead(404).end();
  r.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f));
}).listen(4182);
const exe = process.env.CHROME ?? ['/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => existsSync(p));
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let failed = 0;
const check = (ok, name, extra = '') => {
  console.log(`${ok ? 'pass' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`);
  if (!ok) failed++;
};
try {
  const page = await browser.newPage({ viewport: { width: 594, height: 368 } });
  const lost = [];
  page.on('response', (r) => r.status() >= 400 && lost.push(new URL(r.url()).pathname));
  await page.goto('http://localhost:4182/white-out/?dev');
  await page.waitForURL('**/white-out/play/**', { timeout: 15_000 });
  check(true, 'the public link hands over to the built game');
  lost.length = 0;
  await page.getByRole('button', { name: 'Free ride' }).click();
  await page.locator('[data-ride]').waitFor({ timeout: 90_000 });
  await page.locator('[data-ride]').click();
  await page.waitForFunction(() => window.game.phase === 'run', null, { timeout: 180_000 });
  check(true, 'a run starts from the public link');
  check(lost.length === 0, 'every file it asks for is there', lost.join(', '));
} catch (e) {
  check(false, 'public link playtest completed', e instanceof Error ? e.message.split('\n')[0] : String(e));
} finally {
  await browser.close();
  server.close();
}
process.exit(failed ? 1 : 0);
