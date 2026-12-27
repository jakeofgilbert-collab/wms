const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = process.argv[2], SHOTS = path.join(__dirname, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const EXE = process.env.HOME + '/Library/Caches/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const results = []; let fails = 0;
const ok = (name, cond, extra) => { results.push((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  [' + extra + ']' : '')); if (!cond) fails++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const srv = http.createServer((q, s) => { const f = path.join(ROOT, q.url.split('?')[0] === '/' ? 'index.html' : q.url.split('?')[0]); fs.readFile(f, (e, d) => { if (e) { s.writeHead(404); s.end(); } else { s.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'image/png' }); s.end(d); } }); });
  await new Promise(r => srv.listen(8765, r));
  const URL = 'http://localhost:8765/';
  const browser = await chromium.launch({ executablePath: EXE });
  const phone = async (w, h) => { const c = await browser.newContext({ viewport: { width: w || 390, height: h || 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }); const p = await c.newPage(); p.on('pageerror', e => { ok('no page error: ' + e.message, false); }); return { c, p }; };
  const settle = async p => { for (let i = 0; i < 80; i++) { const busy = await p.evaluate(() => syncBusy || Object.keys(sync.meta).some(id => sync.meta[id].d)); if (!busy) return true; await sleep(250); } return false; };
  const pull = async p => { await p.evaluate(() => doSync()); await sleep(300); return settle(p); };
  const wide = p => p.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, bw: document.body.scrollWidth }));

  // ---- Phone A starts sharing ----
  const A = await phone(); await A.p.goto(URL); await sleep(400);
  ok('A: sharing entry shows in Settings', await A.p.isVisible('#shareBtn'));
  ok('A: sheet closed on a normal open', !(await A.p.evaluate(() => document.getElementById('shareSheet').classList.contains('open'))));
  await A.p.click('#shareBtn');
  await A.p.screenshot({ path: SHOTS + '/A-390-share-off.png' });
  await A.p.click('#shStart');
  ok('A: start refused with no name', (await A.p.textContent('#shErr')).includes('first name') && await A.p.evaluate(() => !sync.house));
  await A.p.fill('#shName', 'Isaac'); await A.p.click('#shStart');
  await A.p.waitForFunction(() => !!sync.house, null, { timeout: 20000 });
  ok('A: everything sent', await settle(A.p));
  const code = await A.p.evaluate(() => sync.house);
  const link = await A.p.inputValue('#shLink');
  ok('A: link carries the code', link === URL + '?h=' + code, link.replace(code, '<code>'));
  ok('A: status says in sync', (await A.p.textContent('#shStatus')).startsWith('In sync'), await A.p.textContent('#shStatus'));
  ok('A: status uses 12-hour time', /\d{1,2}:\d{2}\s?(AM|PM)/i.test(await A.p.textContent('#shStatus')));
  await A.p.screenshot({ path: SHOTS + '/A-390-share-on.png' });
  const nA = await A.p.evaluate(() => livePlants().length);

  // ---- Phone B joins from the link ----
  const B = await phone(); await B.p.goto(link); await sleep(500);
  ok('B: link opens the sharing sheet', await B.p.evaluate(() => document.getElementById('shareSheet').classList.contains('open')));
  ok('B: code is already filled in', (await B.p.inputValue('#shCode')) === code);
  await B.p.screenshot({ path: SHOTS + '/B-390-join.png' });
  await B.p.click('#shJoin');
  ok('B: join refused with no name', (await B.p.textContent('#shErr')).includes('first name') && await B.p.evaluate(() => !sync.house));
  await B.p.fill('#shName', 'Kinsey');
  // junk link is refused and nothing changes
  await B.p.fill('#shCode', 'https://example.com/?h=abc'); await B.p.click('#shJoin');
  ok('B: junk link refused', (await B.p.textContent('#shErr')).includes('not a sharing link') && await B.p.evaluate(() => !sync.house));
  await B.p.fill('#shCode', code + 'a'); await B.p.click('#shJoin');
  ok('B: code one letter too long refused', (await B.p.textContent('#shErr')).includes('not a sharing link') && await B.p.evaluate(() => !sync.house));
  await B.p.fill('#shCode', code.slice(1)); await B.p.click('#shJoin');
  ok('B: code one letter too short refused', (await B.p.textContent('#shErr')).includes('not a sharing link') && await B.p.evaluate(() => !sync.house));
  await B.p.fill('#shCode', 'zzzzzzzzzzzzzzzzzzzzzzzzzz'); await B.p.click('#shJoin'); await sleep(2500);
  ok('B: unknown house refused, nothing changed', (await B.p.textContent('#shErr')).includes('does not match') && await B.p.evaluate(() => !sync.house && livePlants().length === 6), await B.p.textContent('#shErr'));
  await B.p.fill('#shCode', link); await B.p.click('#shJoin');
  await B.p.waitForFunction(() => !!sync.house, null, { timeout: 20000 }); await settle(B.p);
  ok('B: has the same plants as A', (await B.p.evaluate(() => livePlants().length)) === nA);
  ok('B: same plant ids', await B.p.evaluate(() => livePlants().map(p => p.id).sort().join()) === await A.p.evaluate(() => livePlants().map(p => p.id).sort().join()));
  ok('B: nothing waiting to send after joining', await B.p.evaluate(() => !Object.keys(sync.meta).some(id => sync.meta[id].d)));
  ok('B: sheet closes after joining, plants show', !(await B.p.evaluate(() => document.getElementById('shareSheet').classList.contains('open'))));

  // ---- B waters; A sees who ----
  const target = await B.p.evaluate(() => { const p = livePlants().find(p => p.last !== todayStr()); select(p.id); return p.id; });
  await B.p.click('#waterBtn'); await settle(B.p);
  await A.p.click('#shBack'); await pull(A.p);
  ok('A: sees the watering', await A.p.evaluate(id => state.plants.find(p => p.id === id).last === todayStr(), target));
  await A.p.evaluate(id => select(id), target);
  ok('A: card says "by Kinsey"', (await A.p.textContent('#dStatus')).includes('Last watered today by Kinsey'), await A.p.textContent('#dStatus'));
  ok('B: own card has no "by"', !(await B.p.textContent('#dStatus')).includes(' by '));
  await A.p.screenshot({ path: SHOTS + '/A-390-by-kinsey.png' });

  // ---- B undoes; A sees it undone ----
  await B.p.click('#dLinks button:has-text("Undo")'); await settle(B.p); await pull(A.p);
  ok('A: sees the undo', await A.p.evaluate(id => state.plants.find(p => p.id === id).last !== todayStr(), target));

  // ---- season, rooms, a new plant, a removed plant ----
  await A.p.selectOption('#season', 'summer'); await settle(A.p); await pull(B.p);
  ok('B: season follows', await B.p.evaluate(() => state.season === 'summer'));
  await B.p.evaluate(() => { state.rooms.down[0].name = 'Sun room'; save(); renderAll(); }); await settle(B.p); await pull(A.p);
  ok('A: room rename follows', await A.p.evaluate(() => state.rooms.down[0].name === 'Sun room'));
  await A.p.evaluate(() => { state.plants.push({ id: 'pnew1', name: 'Hall fig', kind: '', floor: 'down', every: 9, last: todayStr(), light: 'medium', pot: 'medium', log: [todayStr()] }); ensureSpots(); save(); renderAll(); }); await settle(A.p); await pull(B.p);
  ok('B: new plant arrives', await B.p.evaluate(() => !!state.plants.find(p => p.id === 'pnew1' && p.name === 'Hall fig')));
  await B.p.evaluate(() => { state.plants = state.plants.filter(p => p.id !== 'pnew1'); save(); renderAll(); }); await settle(B.p); await pull(A.p);
  ok('A: removed plant is gone', await A.p.evaluate(() => !state.plants.find(p => p.id === 'pnew1')));

  // ---- both change the same plant while B has no signal: the watering survives ----
  const t2 = await A.p.evaluate(() => livePlants().find(p => p.last !== todayStr()).id);
  await B.c.setOffline(true);
  await B.p.evaluate(id => { select(id); }, t2); await B.p.click('#waterBtn'); await sleep(1500);
  ok('B: offline change waits', await B.p.evaluate(id => !!sync.meta[id].d, t2));
  await B.p.evaluate(() => doSync()); await sleep(1200);
  ok('B: says it cannot reach the shared plants', (await B.p.textContent('#shareMsg')).startsWith('Cannot reach'), await B.p.textContent('#shareMsg'));
  await sleep(50);
  await A.p.evaluate(id => { const p = state.plants.find(p => p.id === id); p.name = p.name + ' (renamed)'; save(); renderAll(); }, t2); await settle(A.p);
  await B.c.setOffline(false); await pull(B.p); await pull(A.p); await pull(B.p);
  const a2 = await A.p.evaluate(id => { const p = state.plants.find(p => p.id === id); return { name: p.name, last: p.last, log0: p.log[0], by: p.lastBy }; }, t2);
  const b2 = await B.p.evaluate(id => { const p = state.plants.find(p => p.id === id); return { name: p.name, last: p.last, log0: p.log[0], by: p.lastBy }; }, t2);
  const today = await A.p.evaluate(() => todayStr());
  ok('conflict: A keeps its rename AND gets B\'s watering', a2.name.endsWith('(renamed)') && a2.last === today && a2.log0 === today && a2.by === 'Kinsey', JSON.stringify(a2));
  ok('conflict: both phones match', JSON.stringify(a2) === JSON.stringify(b2), JSON.stringify(b2));

  // ---- growth photo travels ----
  const PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  await A.p.evaluate(async ([id, px]) => { const p = state.plants.find(p => p.id === id); const e = { id: 'gtest1', date: todayStr(), note: 'first' }; photoCache[e.id] = px; await idbPut(e.id, px); p.growth = [e].concat(p.growth || []); save(); renderAll(); }, [t2, PX]);
  await settle(A.p); await pull(A.p); await pull(B.p); await pull(B.p);
  ok('B: growth entry arrives', await B.p.evaluate(id => (state.plants.find(p => p.id === id).growth || []).some(g => g.id === 'gtest1' && g.note === 'first'), t2));
  ok('B: growth photo arrives', await B.p.evaluate(px => photoCache.gtest1 === px, PX));
  await B.p.evaluate(id => { select(id); }, t2); await B.p.click('#growBtn'); await sleep(200);
  await B.p.click('#grItems .btn.danger'); await B.p.click('#grItems .btn.danger'); await B.p.click('#grBack'); await settle(B.p); await pull(A.p);
  ok('A: removed growth photo is gone', await A.p.evaluate(id => !(state.plants.find(p => p.id === id).growth || []).length && !photoCache.gtest1, t2));

  // ---- close and reopen B: still shared, no sheet, nothing lost ----
  await B.p.goto(link); await sleep(600); await settle(B.p);
  ok('B reopened: still shared, sheet stays closed', await B.p.evaluate(c => sync.house === c && sync.name === 'Kinsey' && !document.getElementById('shareSheet').classList.contains('open'), code));
  const canon = p => p.evaluate(() => { const srt = v => Array.isArray(v) ? v.map(srt) : (v && typeof v === 'object') ? Object.keys(v).sort().reduce((o, k) => { o[k] = srt(v[k]); return o; }, {}) : v; const o = sharedNow(); return JSON.stringify(srt(Object.keys(o).reduce((a, k) => { a[k] = JSON.parse(o[k]); return a; }, {}))); });
  const cA = await canon(A.p), cB = await canon(B.p);
  ok('B reopened: plants match A', cA === cB, cA === cB ? '' : cA.slice(0, 600) + ' VS ' + cB.slice(0, 600));
  ok('B reopened: footer words match state', (await B.p.textContent('#saveNote')).includes('shared with your household'));

  // ---- taps do not move the page ----
  await B.p.click('#shareBtn'); await sleep(200);
  const pos = () => B.p.evaluate(() => ['shName', 'shLink', 'shSend', 'shCopy', 'shStop', 'shBack'].map(i => { const r = document.getElementById(i).getBoundingClientRect(); return [Math.round(r.top), Math.round(r.left), Math.round(r.height)]; }).join('|') + '/' + document.querySelector('#shareSheet .panel').scrollTop + '/' + window.scrollY);
  await B.p.evaluate(() => { const pn = document.querySelector('#shareSheet .panel'); pn.scrollTop = pn.scrollHeight; }); await sleep(100);
  const p0 = await pos(); await B.p.click('#shCopy'); await sleep(150); const p1 = await pos();
  ok('no shift: Copy the link', p0 === p1, p0 + ' -> ' + p1);
  await B.p.click('#shStop'); await sleep(150); const p2 = await pos();
  ok('no shift: first tap on Stop sharing', p0 === p2, p0 + ' -> ' + p2);
  ok('stop sharing needs a second tap', await B.p.evaluate(() => !!sync.house));
  await B.p.screenshot({ path: SHOTS + '/B-390-stop-armed.png' });
  await B.p.click('#shBack');

  // ---- widths: nothing sticks out ----
  for (const [w, h] of [[320, 568], [390, 844], [820, 1180], [1180, 820]]) {
    await B.p.setViewportSize({ width: w, height: h }); await sleep(200);
    let m = await wide(B.p); ok('width ' + w + ': page fits', m.sw === m.iw && m.bw <= m.iw, JSON.stringify(m));
    await B.p.evaluate(id => select(id), target);
    await B.p.click('#shareBtn'); await sleep(200);
    m = await wide(B.p); const over = await B.p.evaluate(() => { const W = window.innerWidth; return [...document.querySelectorAll('#shareSheet *')].filter(e => { const r = e.getBoundingClientRect(); return r.width && (r.right > W + 0.5 || r.left < -0.5); }).map(e => e.id || e.tagName).join(','); });
    ok('width ' + w + ': sharing sheet fits', m.sw === m.iw && !over, JSON.stringify(m) + ' ' + over);
    const pan = await B.p.evaluate(() => { const r = document.querySelector('#shareSheet .panel').getBoundingClientRect(); return Math.abs(r.left - (window.innerWidth - r.right)); });
    ok('width ' + w + ': sheet centered', pan < 1, String(pan));
    const fs16 = await B.p.evaluate(() => ['shName', 'shCode', 'shLink'].every(i => parseFloat(getComputedStyle(document.getElementById(i)).fontSize) >= 16));
    ok('width ' + w + ': inputs 16px or more', fs16);
    await B.p.screenshot({ path: SHOTS + '/B-' + w + '-share-on.png' });
    await B.p.click('#shBack');
    await B.p.evaluate(() => document.querySelector('.settings').scrollIntoView()); await sleep(100);
    await B.p.screenshot({ path: SHOTS + '/B-' + w + '-settings.png' });
  }
  await B.p.setViewportSize({ width: 320, height: 568 });
  // not-shared sheet at 320
  const C = await phone(320, 568); await C.p.goto(URL + '?h=' + code); await sleep(500);
  let m = await wide(C.p); ok('width 320: join sheet fits', m.sw === m.iw, JSON.stringify(m));
  await C.p.screenshot({ path: SHOTS + '/C-320-join.png' });
  // a phone with its own plants must tap twice
  await C.p.evaluate(() => { state.plants.forEach(p => { delete p.example; }); saveLocal(); renderShare(); });
  await C.p.fill('#shName', 'Guest'); await C.p.click('#shJoin');
  ok('own plants: first tap only warns', await C.p.evaluate(() => !sync.house) && (await C.p.textContent('#shErr')).includes('replaces the 6 plants'), await C.p.textContent('#shErr'));
  await C.p.screenshot({ path: SHOTS + '/C-320-join-armed.png' });
  // damaged link
  const D = await phone(); await D.p.goto(URL + '?h=not-a-code'); await sleep(400);
  ok('damaged link: says so', (await D.p.textContent('#shIntro')).includes('damaged') && await D.p.evaluate(() => !sync.house));
  // different house link on a shared phone
  await B.p.goto(URL + '?h=zzzzzzzzzzzzzzzzzzzzzzzzzz'); await sleep(800); await settle(B.p);
  ok('other link on a shared phone: stays put and says why', await B.p.evaluate(c => sync.house === c, code) && (await B.p.textContent('#shareMsg')).includes('different shared plants'));

  // ---- stop sharing keeps the plants ----
  await B.p.goto(URL); await sleep(500); await settle(B.p);
  const nB = await B.p.evaluate(() => livePlants().length);
  await B.p.click('#shareBtn'); await B.p.click('#shStop'); await B.p.click('#shStop');
  ok('stop sharing: off, plants kept', await B.p.evaluate(n => !sync.house && livePlants().length === n && localStorage.getItem('plantwater.sync.v1') === null, nB));
  ok('stop sharing: footer words match state', (await B.p.textContent('#saveNote')).includes('Everything saves on this phone'));

  // ---- off-host copy (the Claude page) hides sharing ----
  const E = await phone(); await E.p.route('http://plants.test/**', r => r.fulfill({ status: 200, contentType: 'text/html', body: fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8') })); await E.p.goto('http://plants.test/?h=' + code).catch(() => {}); await sleep(400);
  ok('other host: no sheet, no sharing state', await E.p.evaluate(() => !document.getElementById('shareSheet').classList.contains('open') && !sync.house).catch(() => false));
  const hid = await E.p.evaluate(() => document.getElementById('shareField') ? document.getElementById('shareField').hidden : null).catch(() => null);
  ok('other host: sharing hidden', hid === true, String(hid));

  console.log(results.join('\n')); console.log('\nHOUSE ' + code); console.log(fails ? fails + ' FAILED' : 'ALL ' + results.length + ' PASSED');
  await browser.close(); srv.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.log(results.join('\n')); console.error('CRASH', e); process.exit(2); });
