// Optional browser regression tests. Run with Playwright available on Node's module path.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');
const { chromium, webkit } = require('playwright');

const root = path.join(__dirname, '..');
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const relative = new URL(req.url, 'http://localhost').pathname.slice('/pineapple/'.length) || 'index.html';
  const file = path.resolve(root, relative);
  const type = mime[path.extname(file)];
  if (!file.startsWith(root + path.sep) || !type || !fs.existsSync(file)) return res.writeHead(404).end();
  res.setHeader('Content-Type', type);
  res.end(fs.readFileSync(file));
});

async function play(page, mode) {
  const click = selector => page.locator(selector).click();
  assert.equal(await page.locator('#sortHand').count(), 0);
  await click('#menu');
  await click('[data-level="' + mode + '"]');
  await page.check('#fast');
  await page.check('#four');
  await click('#close');
  await click('#me .slots >> nth=1');
  await click('#hand .card >> nth=2');
  const snapshot = () => page.evaluate(() => JSON.parse(localStorage.getItem('pineapple.v1')));
  const state = await snapshot();
  assert.equal(state.level, mode);
  assert.equal(state.draft.cards.length, 1);
  await page.reload();
  await page.waitForSelector('#me .pend');
  assert.deepEqual((await snapshot()).draft, state.draft);
  assert.equal(await page.locator('.sel').getAttribute('data-hand'), String(state.draft.selected));
  await click('#undo');
  await click('#hint');
  await click('#undo:enabled');
  assert.equal(await page.locator('.pend').count(), 0);
  for (let i = 0; i < 5; i++) {
    await click('#hint:enabled');
    await click('#act:enabled');
    if (!i) {
      // Resume during or immediately after the opponent's move.
      await page.reload();
      await page.waitForSelector('#hint:enabled');
      await click('#menu');
      await click('[data-level="' + (mode === 'easy' ? 'hard' : 'easy') + '"]');
      await click('#close');
    }
  }
  await click('#details');
  await click('#close');
  const end = await snapshot();
  assert.equal(end.stats[mode].h, 1);
  assert.equal(end.stats[mode].history.length, 1);
  assert.equal(end.stats[mode].rating, 1000 + 12 * Math.sign(end.st.result.total));
  assert.equal(end.stats[mode].p, end.st.result.total);
  assert.equal(end.st.players[0].discards.length, 4);
  await page.reload();
  assert.deepEqual((await snapshot()).stats, end.stats);
  await page.tap('#score');
  assert.equal(await page.locator('.plot input').getAttribute('max'), '1');
  await page.tap('[data-metric="Points"]');
  assert.equal(await page.locator('#trendValue b').textContent(), String(end.st.result.total));
  await page.tap('[data-mode="' + end.nextLevel + '"]');
  assert(await page.locator('.empty').isVisible());
  await page.tap('#close');
  assert.equal((await snapshot()).level, mode);
  await click('#act');
  assert.equal((await snapshot()).level, end.nextLevel);
  console.log(mode, 'passed');
}

async function gestures(page, touch) {
  const session = touch && await page.context().newCDPSession(page);
  async function drag(from, to, cancel = false) {
    const center = async selector => {
      const r = await page.locator(selector).first().boundingBox();
      return {x: r.x + r.width / 2, y: r.y + r.height / 2};
    };
    const a = await center(from), b = await center(to);
    if (touch) {
      const send = (type, point) => session.send('Input.dispatchTouchEvent', {type, touchPoints: point ? [point] : []});
      await send('touchStart', a);
      for (let i = 1; i <= 6; i++) await send('touchMove', {x:a.x+(b.x-a.x)*i/6, y:a.y+(b.y-a.y)*i/6});
      await send(cancel ? 'touchCancel' : 'touchEnd');
    } else {
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, {steps: 6});
      await page.mouse.up();
    }
    await page.waitForTimeout(80);
    assert.equal(await page.locator('.floating,.dragSource,.dropTarget').count(), 0);
  }
  for (const [width, height] of [[820,1180], [1180,820]]) {
    await page.setViewportSize({width,height});
    await page.waitForTimeout(200);
    const card = '#hand .card:nth-child(2)', top = '#me .row:first-child .slot', mid = '#me .row:nth-child(2) .slot';
    const id = await page.getAttribute(card, 'data-hand');
    await drag(card, '#opp .slot');
    if (touch) await drag(card, top, true);
    assert.equal(await page.locator('.pend').count(), 0);
    await drag(card, top);
    assert.equal(await page.getAttribute('#me .row:first-child .pend', 'data-pend'), id);
    await drag('.pend', mid);
    assert.equal(await page.getAttribute('#me .row:nth-child(2) .pend', 'data-pend'), id);
    await drag('.pend', '#hand .ghost');
    assert.equal(await page.getAttribute('.sel', 'data-hand'), id);
    await page.tap(mid);
    assert.equal(await page.locator('.pend').count(), 1);
    await page.tap('.pend');
    assert.equal(await page.locator('.pend').count(), 0);
  }
  if (session) await session.detach();
  console.log(touch ? 'Touch drags passed' : 'Mouse drags passed');
}

async function trends(page) {
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('pineapple.v1'));
    for (let i = 0; i < 75; i++) PokerStats.record(saved.stats.normal, i % 2 ? -1 : 3, false, false);
    localStorage.setItem('pineapple.v1', JSON.stringify(saved));
  });
  await page.reload();
  await page.tap('#menu');
  await page.tap('#viewStats');
  await page.tap('[data-range="10"]');
  assert.equal(await page.locator('.plot input').getAttribute('max'), '10');
  await page.fill('#range', '37');
  await page.press('#range', 'Enter');
  assert.equal(await page.locator('.plot input').getAttribute('max'), '37');
  await page.tap('[data-metric="Points"]');
  assert.equal(await page.locator('#trendValue b').textContent(), '77');
  await page.focus('.plot input');
  await page.keyboard.press('ArrowLeft');
  assert.match(await page.locator('output').textContent(), /Hand 74/);
  await page.tap('#close');
  await page.reload();
  await page.tap('#score');
  assert.equal(await page.inputValue('#range'), '37');
  await page.tap('#close');
  console.log('Mode history, custom chart window and inspection passed');
}

async function checkFoul(page) {
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('pineapple.v1'));
    s.st = OFC.newHand(0, [true, false], Array.from({length: 52}, (_, i) => i));
    // Three twos on top outrank a middle row of two pair.
    s.draft = { cards: [0,1,2,4,5,8,9,12,3,6,7,10,11].map((card, i) =>
      ({card, row: i < 3 ? 0 : i < 8 ? 1 : 2})) };
    localStorage.setItem('pineapple.v1', JSON.stringify(s));
  });
  await page.reload();
  assert.equal(await page.locator('#act').textContent(), 'Confirm foul');
  await page.click('#me .pend >> nth=1');
  assert(await page.locator('#act').isDisabled());
  assert.equal(await page.locator('.sel').getAttribute('data-hand'), '1');
}

async function fantasyland(page) {
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('pineapple.v1'));
    s.st = OFC.newHand(0, [true, true], Array.from({length: 52}, (_, i) => (13 + i * 7) % 52));
    delete s.draft;
    localStorage.setItem('pineapple.v1', JSON.stringify(s));
  });
  await page.reload();
  assert.equal(await page.locator('#hand.fl .card').count(), 14);
  const order = () => page.locator('[data-hand]').evaluateAll(cards => cards.map(c => +c.dataset.hand));
  const dealt = await page.evaluate(() => JSON.parse(localStorage.getItem('pineapple.v1')).st.players[0].hand);
  const rank = (a,b) => Math.floor(b / 4) - Math.floor(a / 4);
  const suit = (a,b) => a % 4 - b % 4;
  const ranked = dealt.slice().sort((a,b) => rank(a,b) || suit(a,b));
  const suited = dealt.slice().sort((a,b) => suit(a,b) || rank(a,b));
  assert.deepEqual(await order(), ranked);
  await page.tap('[data-sort=suit]');
  assert.deepEqual(await order(), suited);
  await page.tap('#me .row:first-child .slot >> nth=0');
  await page.tap('#hand .card >> nth=3');
  const draft = () => page.evaluate(() => JSON.parse(localStorage.getItem('pineapple.v1')).draft);
  const before = await draft();
  assert.equal(before.cards[0].card, ranked[0]);
  await page.tap('[data-sort=rank]');
  assert.deepEqual(await order(), ranked.slice(1));
  await page.tap('[data-sort=suit]');
  await page.reload();
  assert.deepEqual(await draft(), before);
  assert.deepEqual(await order(), suited.filter(c => c !== ranked[0]));
  assert.equal(await page.getAttribute('[data-sort=suit]', 'aria-pressed'), 'true');
  assert.equal(await page.getAttribute('#hand .sel', 'data-hand'), String(before.selected));
  await page.tap('#undo');
  assert.deepEqual(await order(), suited);
  for (const [width, height] of [[320,568],[390,800],[844,390],[768,1024],[1366,768]]) {
    await page.setViewportSize({width, height});
    await page.waitForTimeout(100);
    const fits = await page.evaluate(() =>
      [...document.querySelectorAll('.card,.slot,#act,#hint,#menu,[data-sort]')].every(e => {
        const r = e.getBoundingClientRect();
        return r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
      }));
    assert(fits, 'Cards and actions must fit at ' + width + '×' + height);
  }
  await page.click('#hint');
  await page.waitForSelector('#act:enabled');
  assert.equal(await page.locator('#me .pend').count(), 13);
  const hint = await draft();
  await page.tap('[data-sort=rank]');
  assert.deepEqual(await draft(), hint);
  await page.click('#act');
  await page.waitForSelector('#details');
  console.log('Fantasyland passed');
}

async function run() {
  const browser = process.env.BROWSER === 'webkit' ? await webkit.launch() :
    await chromium.launch({channel: process.env.CHANNEL || undefined});
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pineapple-'));
  const errors = [];
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = 'http://127.0.0.1:' + server.address().port + '/pineapple/';
    const context = await browser.newContext({viewport: {width: 390, height: 800}, hasTouch: true});
    context.setDefaultTimeout(7500);
    context.on('weberror', err => errors.push(err.error().message));
    let page = await context.newPage();
    await page.goto(url);
    await page.waitForSelector('#offline.ready');
    await page.evaluate(() => caches.open('other-app'));
    await context.setOffline(true);
    server.close();
    await page.close();
    page = await context.newPage();
    await page.goto(url + '?offline=1');
    await page.waitForSelector('#offline.ready');
    assert(await page.evaluate(() => caches.has('other-app')));
    await gestures(page, false);
    if (browser.browserType() === chromium) await gestures(page, true);
    await trends(page);
    await page.setViewportSize({width: 390, height: 800});
    for (const level of ['easy', 'normal', 'hard']) {
      await page.evaluate(() => localStorage.clear());
      await page.goto(url + 'index.html?mode=' + level);
      await play(page, level);
    }
    await checkFoul(page);
    await fantasyland(page);
    const file = path.join(dir, 'Pineapple.html');
    execFileSync(process.execPath, [path.join(__dirname, 'standalone.js'), file]);
    const local = await context.newPage();
    await local.goto(pathToFileURL(file).href);
    await local.waitForSelector('#offline.ready');
    await play(local, 'normal');
    console.log('Standalone passed');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    if (server.listening) server.close();
    fs.rmSync(dir, {recursive: true, force: true});
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
