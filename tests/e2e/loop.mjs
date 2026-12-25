/**
 * End-to-end playtest of the M1 loop in a real browser, through the real UI.
 *   npm run build && npm run e2e
 * Set SHOTS=dir to keep screenshots, URL=... to test a deployed copy.
 * The demo rider steers most of the descent; time is stepped so slow machines get the same result.
 */
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { existsSync, mkdirSync } from 'node:fs';

const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = process.env.URL ? null : await preview({ preview: { port: 4179, strictPort: true } });
const url = process.env.URL ?? 'http://localhost:4179/';
const exe = process.env.CHROME ?? ['/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => existsSync(p));
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: Number(process.env.W ?? 1280), height: Number(process.env.H ?? 720) } });
const page = await ctx.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') problems.push(`console: ${m.text()}`);
});
page.on('requestfailed', (r) => problems.push(`request failed: ${r.url()}`));

let failed = 0;
const check = (ok, name, extra = '') => {
  console.log(`${ok ? 'pass' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`);
  if (!ok) failed++;
};
const snap = async (name) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};
const click = (name) => page.getByRole('button', { name, exact: false }).first().click();
const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('whiteout.save') ?? 'null'));
const step = (secs, draw = false) =>
  page.evaluate(([s, d]) => {
    const g = window.game;
    for (let t = 0; t < s && (g.phase === 'run' || g.phase === 'ending'); t += 1 / 30) g.advance(1 / 30, false);
    if (d && g.run) g.view.render();
    const r = g.run?.rider;
    return { phase: g.phase, speed: r?.speed ?? 0, z: r?.p.z ?? 0, time: g.run?.time ?? 0, crashed: r?.crashed ?? false };
  }, [secs, draw]);
const rideOut = async (route) => {
  await page.locator(`[data-route="${route}"]`).click();
  await snap(`map-${route}`);
  await page.locator('[data-ride]').click();
  await page.waitForFunction(() => window.game.phase === 'run', null, { timeout: 180_000 });
  await page.evaluate(() => {
    window.game.manual = true;
  });
};

try {
  await page.goto(`${url}?dev`);
  await page.getByRole('button', { name: 'New game' }).waitFor();
  check(!(await page.getByRole('button', { name: 'Continue' }).isVisible()), 'title hides Continue without a save');
  await page.waitForTimeout(400);
  await snap('title');

  await click('New game');
  await snap('intro');
  await click('Skip');
  await page.getByRole('heading', { name: 'Frostgate' }).waitFor();
  await snap('frostgate');
  check((await saved())?.credits === 40, 'new save written');

  await click('Contract terminal');
  await snap('contracts');
  check(await page.locator('.docket .btn').first().evaluate((e) => e.getBoundingClientRect().bottom <= innerHeight), 'the first contract can be accepted without scrolling');
  await click('Accept contract');
  check(!!(await saved()).active, 'accepted contract is saved');
  await page.reload();
  await click('Continue');
  await page.getByRole('heading', { name: 'Frostgate' }).waitFor();
  check((await page.locator('.hub-foot').innerText()).startsWith('Carrying'), 'accepted contract survives a refresh');

  await click('Upper hatch');
  await page.locator('[data-ride]').waitFor({ timeout: 60_000 });
  await rideOut('standard');

  // Real keyboard input first: leave the hatch, then carve right and left.
  await step(6, true);
  await snap('run-start');
  await page.keyboard.down('KeyD');
  const a = await step(0.7, true);
  const yawR = await page.evaluate(() => window.game.run.rider.yaw);
  await snap('run-carve');
  await page.keyboard.up('KeyD');
  await page.keyboard.down('KeyA');
  await step(1.2);
  const yawL = await page.evaluate(() => window.game.run.rider.yaw);
  await page.keyboard.up('KeyA');
  check(yawR > 0.15 && yawL < yawR - 0.3, 'keyboard steers both ways', `right ${yawR.toFixed(2)}, left ${yawL.toFixed(2)}`);
  check(a.speed > 5, 'rider gains speed downhill', `${a.speed.toFixed(1)} m/s`);
  await page.keyboard.down('Space');
  await step(0.4);
  await page.keyboard.up('Space');
  await step(0.1);
  check(await page.evaluate(() => !window.game.run.rider.grounded), 'Space jumps');
  await step(1.5);

  await page.keyboard.press('Escape');
  await page.getByRole('heading', { name: 'Paused' }).waitFor();
  await snap('pause');
  await click('Resume');
  check((await page.evaluate(() => window.game.phase)) === 'run', 'pause and resume');

  // Force a crash and check recovery without restarting the run.
  await page.evaluate(() => window.game.run.rider.crash('rock', 12));
  await step(4);
  check(await page.evaluate(() => !window.game.run.rider.crashed && window.game.run.crashes === 1 && window.game.run.integrity < 100), 'crash damages cargo and recovers in place');
  await page.keyboard.press('KeyR');
  check(await page.evaluate(() => window.game.run.resets === 1), 'R returns to the last relay');

  // Tricks with real keys: spin and grab off a jump, watch the points appear, then bank them.
  await page.evaluate(() => {
    const g = window.game;
    const k = g.world.terrain.kickers.filter((q) => g.world.terrain.locate(q.x, q.z)?.edge.id === 'gate-run').sort((a, b) => b.height - a.height)[0];
    g.run.rider.place(k.x - Math.sin(k.yaw) * 14, k.z + Math.cos(k.yaw) * 14, k.yaw, 23);
    g.run.edgeId = 'gate-run';
    g.view.cut(g.run);
  });
  await page.keyboard.down('Space');
  await page.keyboard.down('KeyD');
  await step(0.75);
  await page.keyboard.up('Space');
  await step(0.3);
  await page.keyboard.down('KeyF');
  await step(0.4, true);
  await snap('trick-air');
  const live = Number((await page.locator('.combo.show .combo-pts').innerText()).replace(/\D/g, ''));
  check(live > 0, 'points climb on screen while still in the air', `${await page.locator('.combo-name').innerText()}, ${live}`);
  await page.keyboard.up('KeyF');
  await page.keyboard.up('KeyD');
  for (let i = 0; i < 20 && !(await page.evaluate(() => window.game.run.rider.grounded)); i++) await step(0.1);
  await step(0.1, true);
  await snap('trick-landed');
  check(await page.evaluate(() => window.game.run.tricks.links > 0 && window.game.run.crashes === 1), 'the trick lands and starts a combo', await page.locator('.combo-name').innerText());
  await page.evaluate(() => window.game.demo());
  for (let i = 0; i < 60 && !(await page.evaluate(() => window.game.run.tricks.total)); i++) await step(0.5);
  await step(1, true);
  const style = await page.evaluate(() => window.game.run.tricks.total);
  check(style > 0 && Number((await page.locator('.style-n').innerText()).replace(/\D/g, '')) > 0, 'the combo banks into the style total', String(style));
  let s = await step(1);
  for (let i = 0; i < 40 && s.phase !== 'menu'; i++) {
    s = await step(8, i % 4 === 1);
    if (i === 5 || i === 9 || i === 13) await snap(`run-${i}`);
  }
  await page.getByRole('heading', { name: 'Delivered' }).waitFor({ timeout: 10_000 });
  await snap('debrief');
  check(/style/i.test(await page.locator('.pay-lines').innerText()), 'style is paid in credits', (await page.locator('.pay-lines').innerText()).split('\n').filter((x) => /style|dare/i.test(x)).join(', '));
  const paid = Number(await page.locator('[data-total]').innerText());
  const after = await saved();
  check(after.credits === 40 + paid && paid > 0, 'payout reaches the save', `paid ${paid}, credits ${after.credits}`);
  check(after.active === null && after.stats.deliveries === 1 && after.day === 2, 'contract closed and day advanced');

  await click('Enter Iron Hollow');
  await page.getByRole('heading', { name: 'Iron Hollow' }).waitFor();
  await snap('iron-hollow');
  await click('Dagny Holt');
  await snap('talk');
  await page.locator('.reply').first().click();
  await click('Leave');
  await click('Ore lift');
  await page.getByRole('heading', { name: 'Frostgate' }).waitFor();
  await click("Pike's bench");
  await snap('shop');
  const price = 180;
  if (after.credits >= price) {
    await page.locator('[data-buy="pack-foamcell"]').click();
    const b = await saved();
    check(b.credits === after.credits - price && b.equipped.pack === 'pack-foamcell', 'upgrade bought and fitted', `${b.credits} left`);
  } else check(false, 'first delivery affords an upgrade', `only ${after.credits}`);

  await page.reload();
  await click('Continue');
  await page.getByRole('heading', { name: 'Frostgate' }).waitFor();
  const c = await saved();
  check(c.equipped.pack === 'pack-foamcell' && c.stats.deliveries === 1 && c.location === 'frostgate', 'progress survives a refresh');
  await click('Contract terminal');
  check((await page.locator('.docket').count()) >= 2, 'new contracts are offered');
  await snap('contracts-day2');
  await click('Back');

  await click('Menu');
  await click('Settings');
  await snap('settings');
  await page.getByRole('tab', { name: 'Controls' }).click();
  await page.getByRole('button', { name: 'Change key for Jump' }).click();
  await page.keyboard.press('KeyK');
  check((await page.evaluate(() => window.game.settings.keys.jump[0])) === 'KeyK', 'keys can be remapped');
  await snap('settings-controls');
  await click('Restore default controls');
  await click('Done');
  await click('Quit to title');
  await click('Free ride');
  await page.locator('[data-ride]').waitFor({ timeout: 60_000 });
  await rideOut('dangerous');
  check(await page.evaluate(() => window.game.run.config.mode === 'free' && window.game.run.config.cargo === null), 'free ride starts without cargo');
  await page.evaluate(() => {
    window.game.demo();
  });
  let seen = false;
  s = await step(1);
  for (let i = 0; i < 60 && s.phase !== 'menu'; i++) {
    s = await step(3, true);
    const ph = await page.evaluate(() => window.game.run?.avalanche.phase);
    if (ph === 'active' && !seen) {
      seen = true;
      await snap('avalanche');
    }
  }
  check(seen, "avalanche triggers in Widow's Throat");
  await page.getByRole('heading', { name: 'End of the line' }).waitFor({ timeout: 10_000 });
  await snap('free-summary');
  check(problems.length === 0, 'no console errors or failed requests', problems.slice(0, 4).join(' | '));
} catch (e) {
  check(false, 'playtest completed', e instanceof Error ? e.message.split('\n')[0] : String(e));
  await snap('failure');
  console.log(problems.slice(0, 8).join('\n'));
} finally {
  await browser.close();
  await server?.close();
}
process.exit(failed ? 1 : 0);
