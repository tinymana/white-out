/**
 * Touch and gamepad playtest, plus layout checks on small screens.
 *   npm run build && npm run e2e:devices
 */
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { existsSync, mkdirSync } from 'node:fs';

const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = await preview({ preview: { port: 4180, strictPort: true } });
const url = 'http://localhost:4180/?dev';
const exe = process.env.CHROME ?? ['/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => existsSync(p));
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let failed = 0;
const check = (ok, name, extra = '') => {
  console.log(`${ok ? 'pass' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`);
  if (!ok) failed++;
};
const advance = (page, secs) => page.evaluate((s) => {
  const g = window.game;
  for (let t = 0; t < s; t += 1 / 30) g.advance(1 / 30, false);
  if (g.run) g.view.render();
  const r = g.run?.rider;
  return r && { yaw: r.yaw, tuck: r.tuck, brake: r.brake, speed: r.speed, air: !r.grounded, boosting: r.boosting };
}, secs);
const visible = (page, sel) => page.evaluate((q) => [...document.querySelectorAll(q)].filter((e) => e.offsetParent).map((e) => {
  const r = e.getBoundingClientRect();
  return { t: e.textContent.trim().slice(0, 24), ok: r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1, h: r.height, w: r.width };
}), sel);

try {
  // Phone, landscape, touch only.
  const phone = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const p = await phone.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  const snap = async (n) => shots && p.screenshot({ path: `${shots}/phone-${n}.png` });
  await p.goto(url);
  await p.getByRole('button', { name: 'New game' }).waitFor();
  await p.waitForTimeout(300);
  await snap('title');
  let v = await visible(p, '.menu-item');
  check(v.length >= 4 && v.every((b) => b.ok), 'phone: every title item is on screen');
  await p.getByRole('button', { name: 'New game' }).tap();
  await p.getByRole('button', { name: 'Skip' }).tap();
  await p.getByRole('heading', { name: 'Frostgate' }).waitFor();
  await snap('frostgate');
  v = await visible(p, '.spot');
  check(v.every((b) => b.ok), 'phone: every hub hotspot is on screen', v.filter((b) => !b.ok).map((b) => b.t).join(', '));
  await p.getByRole('button', { name: 'Contract terminal' }).tap();
  await snap('contracts');
  v = await visible(p, '.docket .btn');
  check(v[0]?.ok, 'phone: the first contract can be accepted without scrolling');
  await p.getByRole('button', { name: 'Accept contract' }).first().tap();
  await p.getByRole('button', { name: 'Choose a route' }).tap();
  await p.locator('[data-ride]').waitFor({ timeout: 90_000 });
  await snap('map');
  v = await visible(p, '[data-ride]');
  check(v[0]?.ok, 'phone: Ride out is on screen without scrolling');
  await p.locator('[data-ride]').tap();
  await p.waitForFunction(() => window.game.phase === 'run', null, { timeout: 180_000 });
  await p.evaluate(() => { window.game.manual = true; });
  await advance(p, 3);
  await snap('run');
  const cdp = await phone.newCDPSession(p);
  // Touch moves are delivered with the next frame, so give the page one before stepping time.
  const touch = async (type, pts) => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    await p.waitForTimeout(90);
  };
  await touch('touchStart', [{ x: 200, y: 250, id: 1 }]);
  await touch('touchMove', [{ x: 262, y: 250, id: 1 }]);
  const right = await advance(p, 1);
  await touch('touchMove', [{ x: 138, y: 250, id: 1 }]);
  const left = await advance(p, 1.1);
  check(right.yaw > 0.12 && left.yaw < right.yaw - 0.25, 'phone: dragging the pad steers both ways', `${right.yaw.toFixed(2)} then ${left.yaw.toFixed(2)}`);
  await touch('touchMove', [{ x: 200, y: 185, id: 1 }]);
  const tuck = await advance(p, 0.8);
  check(tuck.tuck > 0.7, 'phone: pushing up tucks');
  await snap('run-tuck');
  // Second finger while the first still holds the pad.
  const j = await p.locator('.tbtn.jump').boundingBox();
  const jp = { x: j.x + j.width / 2, y: j.y + j.height / 2, id: 2 };
  await touch('touchStart', [{ x: 200, y: 185, id: 1 }, jp]);
  await advance(p, 0.35);
  await touch('touchEnd', [jp]);
  const jump = await advance(p, 0.1);
  check(jump.air, 'phone: jump works while steering with the other thumb');
  await touch('touchEnd', []);
  v = await visible(p, '.tbtn, .tsmall button');
  check(v.every((b) => b.ok && b.h >= 40), 'phone: touch buttons are on screen and thumb sized', v.map((b) => `${b.t} ${Math.round(b.h)}`).join(', '));
  await p.locator('.tpause').tap();
  await p.getByRole('heading', { name: 'Paused' }).waitFor();
  await snap('pause');
  await p.getByRole('button', { name: 'Settings' }).tap();
  await snap('settings');
  check(errs.length === 0, 'phone: no script errors', errs[0]);
  await p.setViewportSize({ width: 390, height: 844 });
  await p.reload();
  await p.getByRole('button', { name: 'Continue' }).waitFor();
  await p.waitForTimeout(300);
  await snap('portrait-title');
  await p.getByRole('button', { name: 'Continue' }).tap();
  await snap('portrait-hub');
  v = await visible(p, '.spot');
  check(v.length === 5 && v.every((b) => b.ok), 'phone: hub is usable in portrait');
  await phone.close();

  // Folding phone, open and closed, both ways up: nothing cut off, nothing overlapping, mid-trick.
  for (const [name, width, height] of [['closed, sideways', 594, 368], ['open, sideways', 951, 585], ['open, upright', 669, 867], ['closed, upright', 382, 580]]) {
    const c = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const q = await c.newPage();
    const off = async (sel) => (await visible(q, sel)).filter((b) => !b.ok).map((b) => b.t);
    const cut = [];
    await q.goto(url);
    await q.getByRole('button', { name: 'New game' }).waitFor();
    cut.push(...await off('.menu-item'));
    await q.getByRole('button', { name: 'New game' }).tap();
    await q.getByRole('button', { name: 'Skip' }).tap();
    cut.push(...await off('.spot'));
    await q.getByRole('button', { name: 'Contract terminal' }).tap();
    cut.push(...await off('.docket:first-child .btn'));
    await q.getByRole('button', { name: 'Accept contract' }).first().tap();
    await q.getByRole('button', { name: 'Choose a route' }).tap();
    await q.locator('[data-ride]').waitFor({ timeout: 90_000 });
    cut.push(...await off('[data-ride]'));
    await q.locator('[data-ride]').tap();
    await q.waitForFunction(() => window.game.phase === 'run', null, { timeout: 180_000 });
    await q.evaluate(() => {
      const g = window.game;
      g.manual = true;
      g.input.use('touch');
      const e = g.world.graph.edge('pilgrim-upper');
      const o = e.offset(e.length * 0.474 - 8, -6);
      g.run.rider.place(o.x, o.z, o.yaw, 17);
      g.run.started = true;
      g.run.edgeId = 'pilgrim-upper';
      g.view.cut(g.run);
      for (let i = 0; i < 140; i++) {
        g.input.touch.x = i >= 75 && i < 100 ? 1 : 0;
        g.advance(1 / 60, false);
      }
      g.view.render();
    });
    if (shots) await q.screenshot({ path: `${shots}/duo-${width}x${height}.png` });
    const parts = '.combo.show, .hud-style, .hud-cargo, .hud-cold, .hud-speed, .hud-nav, .coach.show, .voice p.show, .tbtn, .tsmall';
    cut.push(...await off(parts));
    const over = await q.evaluate((sel) => {
      const r = [...document.querySelectorAll(sel)].filter((e) => e.offsetParent).map((e) => [e.className || e.tagName, e.getBoundingClientRect()]);
      const hit = [];
      r.forEach(([a, p1], i) => r.slice(i + 1).forEach(([b, p2]) => {
        if (p1.left < p2.right - 2 && p2.left < p1.right - 2 && p1.top < p2.bottom - 2 && p2.top < p1.bottom - 2) hit.push(`${a} / ${b}`);
      }));
      return hit;
    }, parts);
    check(cut.length === 0, `folding phone ${name}: nothing is cut off`, cut.join(', '));
    check(over.length === 0, `folding phone ${name}: nothing overlaps mid-trick`, over.join(', '));
    check(await q.evaluate(() => window.game.run.tricks.pending > 0), `folding phone ${name}: the rail scores`);
    await c.close();
  }

  // Emulated standard gamepad on desktop.
  const desk = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const g = await desk.newPage();
  await g.addInitScript(() => {
    const pad = { connected: true, mapping: 'standard', index: 0, id: 'Test pad', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) };
    window.pad = pad;
    navigator.getGamepads = () => [pad, null, null, null];
  });
  await g.goto(url);
  await g.getByRole('button', { name: 'New game' }).waitFor();
  const press = async (i) => {
    await g.evaluate((n) => { Object.assign(window.pad.buttons[n], { pressed: true, value: 1 }); }, i);
    await g.waitForTimeout(120);
    await g.evaluate((n) => { Object.assign(window.pad.buttons[n], { pressed: false, value: 0 }); }, i);
    await g.waitForTimeout(120);
  };
  await press(13);
  await press(0);
  await g.locator('[data-ride]').waitFor({ timeout: 90_000 });
  check(true, 'gamepad: D-pad and A navigate the title into free ride');
  await g.locator('[data-ride]').focus();
  await press(0);
  await g.waitForFunction(() => window.game.phase === 'run', null, { timeout: 180_000 });
  await g.evaluate(() => { window.game.manual = true; });
  await advance(g, 2.5);
  await g.evaluate(() => { window.pad.axes[0] = 0.9; window.pad.buttons[7].value = 1; window.pad.buttons[7].pressed = true; });
  const pr = await advance(g, 0.9);
  await g.evaluate(() => { window.pad.axes[0] = -0.9; });
  const pl = await advance(g, 1.5);
  check(pr.yaw > 0.15 && pl.yaw < pr.yaw - 0.25 && pr.tuck > 0.7, 'gamepad: stick steers and RT tucks', `${pr.yaw.toFixed(2)} then ${pl.yaw.toFixed(2)}`);
  await g.evaluate(() => { window.pad.axes[0] = 0; window.pad.buttons[7].value = 0; window.pad.buttons[5].pressed = true; });
  check((await advance(g, 0.3)).boosting, 'gamepad: RB boosts');
  await g.evaluate(() => { window.pad.buttons[5].pressed = false; window.pad.buttons[0].pressed = true; });
  await advance(g, 0.4);
  await g.evaluate(() => { window.pad.buttons[0].pressed = false; });
  check((await advance(g, 0.1)).air, 'gamepad: A jumps');
  await g.evaluate(() => { window.pad.axes[2] = 1; });
  await advance(g, 0.5);
  check(await g.evaluate(() => window.game.input.lookX > 1), 'gamepad: right stick looks around');
  await desk.close();
} catch (e) {
  check(false, 'device playtest completed', e instanceof Error ? e.message.split('\n').slice(0, 3).join(' ') : String(e));
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
