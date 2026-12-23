// Drives the real screens, recorder and storage in a simulated page (jsdom), with a simulated phone and a virtual clock.
// This is not a browser: it checks behaviour and wording, not layout, real sensors or real browser quirks.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { makeDrive } from './synth.js';

const html = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
const real = { setTimeout, clearTimeout, setInterval, clearInterval, setImmediate, now: performance.now.bind(performance) };
const settle = async (n = 12) => { for (let i = 0; i < n; i++) await new Promise((r) => real.setImmediate(r)); };
let copy = 0;

/** A page with a phone behind it. opts: { motion: 'granted'|'denied'|'none', wakeLock, rotation } */
async function openApp(opts = {}, keep = {}) {
  const dom = new JSDOM(html, { url: 'https://example.test/some/folder/index.html', pretendToBeVisual: false });
  const w = dom.window;
  const clock = { t: 1000, jobs: new Map(), id: 1 };
  const phone = { dom, w, clock, watchers: new Map(), asked: [], order: [], locks: 0, vis: 'visible', errors: [] };
  const nav = {
    geolocation: opts.noLocation ? undefined : {
      watchPosition: (ok, bad, o) => { phone.order.push('location'); phone.geoOptions = o; const id = clock.id++; phone.watchers.set(id, { ok, bad }); if (opts.locationDenied) queueMicrotask(() => bad({ code: 1 })); return id; },
      clearWatch: (id) => phone.watchers.delete(id),
    },
    permissions: { query: async () => ({ state: opts.permission ?? 'prompt' }) },
  };
  if (opts.noLocation) delete nav.geolocation;
  if (opts.wakeLock !== false) {
    nav.wakeLock = { request: async () => { phone.locks++; const l = new w.EventTarget(); l.released = false; l.release = async () => { l.released = true; l.dispatchEvent(new w.Event('release')); }; phone.lock = l; return l; } };
  }
  class DME {}
  if (opts.motion) DME.requestPermission = () => { phone.order.push('motion'); return Promise.resolve(opts.motion); };
  const put = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  put('window', w); put('document', w.document); put('navigator', nav); put('location', w.location); put('history', w.history);
  put('localStorage', keep.localStorage ?? w.localStorage); put('indexedDB', keep.indexedDB ?? new IDBFactory()); put('IDBKeyRange', IDBKeyRange);
  put('isSecureContext', opts.insecure ? false : true);
  put('scrollTo', () => {}); put('File', w.File);
  put('addEventListener', w.addEventListener.bind(w)); put('removeEventListener', w.removeEventListener.bind(w));
  if (opts.motion === 'none') delete globalThis.DeviceMotionEvent; else put('DeviceMotionEvent', DME);
  put('Worker', undefined);
  performance.now = () => clock.t;
  Object.defineProperty(performance, 'timeOrigin', { value: 1.7e12, configurable: true });
  const add = (f, ms, every) => { const id = clock.id++; clock.jobs.set(id, { f, at: clock.t + (ms || 0), every }); return id; };
  globalThis.setTimeout = (f, ms) => add(f, ms); globalThis.setInterval = (f, ms) => add(f, ms, ms);
  globalThis.clearTimeout = globalThis.clearInterval = (id) => clock.jobs.delete(id);
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; }; w.HTMLDialogElement.prototype.close = function () { this.open = false; };
  Object.defineProperty(w.document, 'visibilityState', { get: () => phone.vis, configurable: true });
  phone.keep = { localStorage: globalThis.localStorage, indexedDB: globalThis.indexedDB };

  phone.$ = (id) => w.document.getElementById(id);
  phone.screen = () => [...w.document.querySelectorAll('.screen')].filter((s) => !s.hidden).map((s) => s.id.slice(2)).join();
  phone.text = () => { const s = [...w.document.querySelectorAll('.screen')].find((x) => !x.hidden).cloneNode(true); s.querySelectorAll('[hidden]').forEach((x) => x.remove()); return s.textContent.replace(/\s+/g, ' ').trim(); };
  phone.tap = async (id) => { const b = typeof id === 'string' ? phone.$(id) : id; assert.ok(b && !b.disabled && !b.closest('[hidden]'), `cannot tap ${id} on ${phone.screen()}`); b.click(); await settle(); };
  phone.go = async (to) => { await phone.tap([...w.document.querySelectorAll('.screen:not([hidden]) [data-go]')].find((b) => b.dataset.go === to)); };
  phone.type = async (id, v) => { phone.$(id).value = v; phone.$(id).dispatchEvent(new w.Event('input', { bubbles: true })); await settle(); };
  phone.submit = async (id) => { phone.$(id).dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true })); await settle(); };
  phone.motion = (a, r, stamp) => { const e = new w.Event('devicemotion'); Object.defineProperty(e, 'timeStamp', { value: stamp ?? clock.t }); e.accelerationIncludingGravity = a; e.rotationRate = r; w.dispatchEvent(e); };
  phone.fix = (speed, accuracy = 6, stamp = clock.t) => { for (const { ok } of [...phone.watchers.values()]) ok({ timestamp: 1.7e12 + stamp, coords: { latitude: 51.123456, longitude: 4.654321, accuracy, speed } }); };
  phone.see = async (v) => { phone.vis = v; w.document.dispatchEvent(new w.Event('visibilitychange')); await settle(); };
  const jobs = async (until) => {
    for (;;) {
      let next = null; for (const [id, j] of clock.jobs) if (j.at <= until && (!next || j.at < next.j.at)) next = { id, j };
      if (!next) break;
      clock.t = Math.max(clock.t, next.j.at);
      if (next.j.every) next.j.at += next.j.every; else clock.jobs.delete(next.id);
      next.j.f(); await settle(2);
    }
    clock.t = until;
  };
  /** Let time pass while the phone sits still or drives. */
  phone.wait = async (seconds, { hz = 60, speed = 0, accuracy = 6 } = {}) => {
    const t0 = clock.t; let k = 0; let g = 0;
    for (let ms = 50; ms <= seconds * 1000; ms += 50) {
      while (hz && (k * 1000) / hz < ms) { const s = t0 + (k * 1000) / hz; clock.t = Math.max(clock.t, s); phone.motion({ x: 0.1 * Math.sin(k), y: 9.7, z: 1 + 0.05 * Math.cos(k * 1.7) }, { alpha: 0.1, beta: 0, gamma: 0 }, s); k++; }
      if (speed !== null && g * 1000 < ms) { phone.fix(speed, accuracy); g++; }
      await jobs(t0 + ms);
    }
    await settle();
  };
  /** Play back a synthetic drive. */
  phone.play = async (rec) => {
    const t0 = clock.t; let m = 0; let g = 0; const M = rec.motion; const G = rec.gps; const end = M.t[M.t.length - 1];
    for (let ms = 250; ms < end + 250; ms += 250) {
      for (; m < M.t.length && M.t[m] < ms; m++) { clock.t = Math.max(clock.t, t0 + M.t[m]); phone.motion({ x: M.ax[m], y: M.ay[m], z: M.az[m] }, { alpha: M.ra[m], beta: M.rb[m], gamma: M.rg[m] }, t0 + M.t[m]); }
      for (; g < G.t.length && G.t[g] < ms; g++) phone.fix(G.speed[g], G.acc[g], t0 + G.t[g]);
      await jobs(t0 + ms);
      phone.during?.(ms);
    }
    await settle();
  };
  // A fresh copy of the app for every page. Query strings give each import its own module.
  await loadFresh(`run${copy++}`);
  await settle();
  return phone;
}

// app.js keeps its state in the module, so each page needs its own copy of app.js. The other modules hold little state;
// storage.js caches its database connection, so a fresh copy of the folder is made for each page.
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const temp = mkdtempSync(join(tmpdir(), 'shake-ui-'));
process.on('exit', () => rmSync(temp, { recursive: true, force: true }));
async function loadFresh(name) {
  const dir = join(temp, name);
  cpSync(new URL('../app', import.meta.url), dir, { recursive: true });
  cpSync(new URL('../package.json', import.meta.url), join(dir, 'package.json'));
  await import(pathToFileURL(join(dir, 'js/app.js')).href);
}

async function toMount(p, size = '205/55 R16', unit = 'kmh') {
  await p.type('tyre', size);
  if (unit === 'mph') p.w.document.querySelector('[value=mph]').click();
  await p.submit('tyre-form'); assert.equal(p.screen(), 'plan');
  await p.go('mount'); assert.equal(p.screen(), 'mount');
}
async function toReady(p) {
  await toMount(p);
  for (const id of ['p1', 'p2', 'p3']) p.$(id).click();
  await p.tap('start'); assert.equal(p.screen(), 'check');
  await p.wait(8);
  assert.equal(p.$('h-check').textContent, 'Ready to drive');
}
const legs = (hold) => [{ from: 0, kmh: 0, seconds: 5 }, { kmh: 95, seconds: hold + 40 }, { kmh: 107, seconds: hold + 12 }, { kmh: 0, seconds: 45 }];
const tyre = ['205/55 R16', 631.9];

test('tyre screen: wrong size is explained and focused, good size goes on', async () => {
  const p = await openApp();
  assert.equal(p.screen(), 'tyre'); assert.equal(p.$('missing').hidden, true);
  await p.type('tyre', '55/205 R16'); await p.submit('tyre-form');
  assert.equal(p.screen(), 'tyre'); assert.match(p.$('tyre-error').textContent, /swapped/);
  assert.equal(p.$('tyre').getAttribute('aria-invalid'), 'true'); assert.equal(p.w.document.activeElement.id, 'tyre');
  await p.type('tyre', '205/55ZR16 91W'); await p.submit('tyre-form');
  assert.equal(p.screen(), 'plan'); assert.equal(p.w.document.activeElement.id, 'h-plan');
});

test('plan screen: helper follows the 10% rule and the unit', async () => {
  const p = await openApp(); await p.type('tyre', '205/55 R16'); p.w.document.querySelector('[value=mph]').click(); await p.submit('tyre-form');
  assert.match(p.text(), /60 and 66 mph/);
  await p.type('feel', '70'); assert.match(p.$('feel-answer').textContent, /78 mph or more.*63 mph or less/);
  await p.type('feel', '30'); assert.match(p.$('feel-answer').textContent, /above 37 mph/);
});

test('safety: Start does nothing until all three promises are ticked', async () => {
  const p = await openApp(); await toMount(p); p.$('p1').click(); p.$('p3').click();
  await p.tap('start'); assert.equal(p.screen(), 'mount'); assert.match(p.$('promise-error').textContent, /all three/); assert.equal(p.w.document.activeElement.id, 'p2');
  assert.equal(p.order.length, 0);
});

test('iPhone style permission: motion is asked inside the tap, location after it', async () => {
  const p = await openApp({ motion: 'granted' }); await toMount(p); for (const id of ['p1', 'p2', 'p3']) p.$(id).click();
  p.$('start').click(); assert.deepEqual(p.order, ['motion'], 'asked before the tap handler returned');
  await settle(); assert.deepEqual(p.order, ['motion', 'location']);
  assert.equal(p.geoOptions.enableHighAccuracy, true); assert.equal(p.geoOptions.maximumAge, 0);
});

for (const [name, opts, run, title] of [
  ['motion refused', { motion: 'denied' }, {}, /Motion was not allowed/],
  ['location refused', { locationDenied: true }, { speed: null }, /Location was not allowed/],
  ['no movement readings, as on a computer', {}, { hz: 0 }, /no movement readings/],
  ['too few readings', {}, { hz: 30 }, /too slow/],
  ['weak GPS', {}, { accuracy: 60, s: 50 }, /too weak/],
  ['no GPS', {}, { speed: null, s: 50 }, /no GPS signal/],
  ['already moving', {}, { speed: 15 }, /seems to be moving/],
]) {
  test(`parked check explains the problem before the drive: ${name}`, async () => {
    const p = await openApp(opts); await toMount(p); for (const id of ['p1', 'p2', 'p3']) p.$(id).click();
    await p.tap('start'); await p.wait(run.s ?? 9, run);
    assert.equal(p.$('h-check').textContent, 'Not ready yet'); assert.match(p.$('check-lead').textContent, title);
    assert.equal(p.$('check-go').hidden, true); assert.equal(p.$('check-again').hidden, false); assert.ok(p.$('check-more').querySelectorAll('li').length >= 1);
  });
}

test('a failed or cancelled parked check leaves no drive behind, and keeps the drive saved before', async () => {
  const p = await openApp(); await toReady(p); await p.tap('check-go'); await p.wait(5, { speed: 20 }); await p.wait(3); await p.tap('stop'); await p.wait(2); await p.tap('felt-yes'); await p.wait(2);
  const old = (await dump(globalThis.indexedDB)).drives[0].id;
  const q = await openApp({}, p.keep); await toMount(q); for (const id of ['p1', 'p2', 'p3']) q.$(id).click();
  await q.tap('start'); await q.wait(9, { hz: 0 }); assert.equal(q.$('h-check').textContent, 'Not ready yet'); await settle(40);
  assert.deepEqual((await dump(globalThis.indexedDB)).drives.map((d) => d.id), [old]); assert.equal(q.watchers.size, 0, 'GPS is off again');
  await q.tap('check-again'); await q.wait(8); assert.equal(q.$('h-check').textContent, 'Ready to drive'); await q.tap('check-cancel'); await settle(40);
  assert.deepEqual((await dump(globalThis.indexedDB)).drives.map((d) => d.id), [old]);
  const r = await openApp({}, p.keep); assert.match(r.text(), /last drive is saved/); assert.doesNotMatch(r.text(), /did not finish properly/);
});

test('without wake lock the driver is told how to keep the screen on, before the drive', async () => {
  const p = await openApp({ wakeLock: false }); await toReady(p); assert.match(p.text(), /Auto-Lock/); assert.match(p.text(), /Screen timeout/);
});

test('wake lock is asked for again when the page comes back', async () => {
  const p = await openApp(); await toReady(p); const n = p.locks; await p.see('hidden'); await p.lock.release(); await p.see('visible'); assert.equal(p.locks, n + 1);
});

test('whole drive: one unchanging screen, results only when parked, then a match; saved, exported, deleted', async () => {
  const p = await openApp(); await toReady(p); await p.tap('check-go'); assert.equal(p.screen(), 'drive');
  const before = p.$('main').innerHTML; let changes = 0;
  const watch = new p.w.MutationObserver((l) => { changes += l.length; }); watch.observe(p.w.document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  const rec = makeDrive(11, { tyre, legs: legs(115), wheel: [{ amp: 0.6 }], phone: { hz: 60, stampJitterMs: 1 } }).recording;
  await p.play(rec);
  assert.equal(changes, 0, 'nothing changed on screen during the drive'); assert.equal(p.$('main').innerHTML, before); watch.disconnect();

  await p.wait(3, { speed: 20 }); // still rolling when Stop is tapped
  await p.tap('stop'); await p.wait(3, { speed: 20 }); assert.equal(p.screen(), 'moving'); assert.doesNotMatch(p.text(), /follows|match|result/i);
  await p.wait(3, { speed: 0 }); assert.equal(p.screen(), 'felt');
  await p.tap('felt-yes'); await p.wait(2, { speed: 0 }); assert.equal(p.screen(), 'result');
  assert.match(p.text(), /follows your wheels/); assert.equal(p.$('demo-flag').hidden, true);
  await p.wait(3, { speed: 12 }); assert.equal(p.screen(), 'moving', 'results hide again if the car sets off');
  await p.wait(3, { speed: 0 }); assert.equal(p.screen(), 'result');

  let saved; p.w.URL.createObjectURL = globalThis.URL.createObjectURL = (f) => { saved = f; return 'blob:x'; }; await p.tap('save-file');
  const csv = await new Promise((r) => { const f = new p.w.FileReader(); f.onload = () => r(f.result); f.readAsText(saved); });
  assert.ok(/^format,car-vibration-checker,1\r\ntyre,205\/55 R16\r\n/.test(csv)); assert.ok(!/51\.12345|4\.65432/.test(csv), 'no coordinates in the file');
  const stored = JSON.stringify(await dump(globalThis.indexedDB)); assert.ok(stored.length > 1000); assert.ok(!/51\.12345|4\.65432|latitude/.test(stored), 'no coordinates in storage');

  // open the saved file again: same answer
  const q = await openApp(); const file = new p.w.File([csv], 'x.csv'); file.text = async () => csv; Object.defineProperty(q.$('file'), 'files', { value: [file] });
  q.$('file').dispatchEvent(new q.w.Event('change')); await settle(40); await q.wait(2, { speed: null, hz: 0 });
  assert.equal(q.screen(), 'result'); assert.equal(q.$('r-data').textContent, p.$('r-data').textContent); assert.equal(q.$('h-result').textContent, p.$('h-result').textContent);

  // come back later: saved result is offered, then deleted
  const r = await openApp({}, p.keep); assert.match(r.text(), /last drive is saved/); await r.tap('saved-open'); await settle(40); await r.wait(2, { speed: null, hz: 0 }); assert.equal(r.screen(), 'result'); assert.match(r.text(), /follows your wheels/);
  await r.tap('again');
  await r.tap('saved-delete'); r.$('confirm-yes').click(); await settle(40); // only the drive goes, so the message must not claim more
  assert.equal(r.$('saved').hidden, true); assert.equal(r.$('offline').textContent, 'The drive is deleted.'); assert.equal(r.$('tyre').value, '205/55 R16'); assert.equal(globalThis.localStorage.length, 1);
  await r.tap('delete'); assert.equal(r.$('confirm').open, true); r.$('confirm-yes').click(); await settle(40);
  assert.equal(r.$('saved').hidden, true); assert.deepEqual(await dump(globalThis.indexedDB), { drives: [], pieces: [] }); assert.equal(globalThis.localStorage.length, 0); assert.match(r.$('offline').textContent, /Nothing is left/);
});

test('answering No never says match and never calls the car fine', async () => {
  const p = await openApp(); await toReady(p); await p.tap('check-go');
  await p.play(makeDrive(12, { tyre, legs: legs(115), wheel: [{ amp: 0.6 }] }).recording); await p.wait(2); await p.tap('stop'); await p.wait(2); await p.tap('felt-no'); await p.wait(2);
  assert.equal(p.$('h-result').textContent, 'No shake this time'); assert.match(p.text(), /does not mean the car is fine/); assert.doesNotMatch(p.text(), /follows your wheels/);
});

test('a crash during the drive loses only the last seconds', async () => {
  const p = await openApp(); await toReady(p); await p.tap('check-go');
  await p.play(makeDrive(13, { tyre, legs: [{ kmh: 95, seconds: 60 }] }).recording); // then the browser dies: no Stop, no goodbye
  const q = await openApp({}, p.keep); assert.match(q.text(), /did not finish properly/); await q.tap('saved-open'); await settle(40); await q.wait(2, { speed: null, hz: 0 });
  assert.equal(q.screen(), 'felt'); await q.tap('felt-yes'); await q.wait(2, { speed: null, hz: 0 }); assert.equal(q.$('h-result').textContent, 'Not enough good data');
  const len = [...q.$('r-data').querySelectorAll('div')].find((d) => /Length/.test(d.textContent)).textContent; assert.match(len, /1 min [0-9]+ s/);
});

test('switching apps is flagged', async () => {
  const p = await openApp(); await toReady(p); await p.tap('check-go'); await p.wait(5, { speed: 25 });
  await p.see('hidden'); await p.wait(20, { hz: 0, speed: null }); await p.see('visible'); await p.wait(5, { speed: 25 }); await p.wait(3); await p.tap('stop'); await p.wait(2); await p.tap('felt-yes'); await p.wait(2);
  assert.match(p.$('r-data').textContent, /Interruptions1/);
});

test('no GPS after the drive: ask whether the driver is parked before showing anything', async () => {
  const p = await openApp(); await toReady(p); await p.tap('check-go'); await p.wait(3, { speed: 10 }); await p.wait(15, { speed: null }); await p.tap('stop'); await p.wait(1, { speed: null });
  assert.equal(p.screen(), 'parked'); await p.tap('parked-yes'); assert.equal(p.screen(), 'felt');
});

test('if the driver sets off without tapping Begin, the calm screen appears by itself', async () => {
  const p = await openApp(); await toReady(p); await p.wait(4, { speed: 9 }); assert.equal(p.screen(), 'drive');
});

test('back button cannot leave the driving screen', async () => {
  const p = await openApp(); await toReady(p); await p.tap('check-go');
  p.w.dispatchEvent(Object.assign(new p.w.Event('popstate'), { state: { screen: 'tyre' } })); await settle(); assert.equal(p.screen(), 'drive');
});

test('no sensors: plain explanation, demo and file import still work', async () => {
  const p = await openApp({ motion: 'none', noLocation: true, insecure: true });
  assert.match(p.$('missing').textContent, /secure \(https\)/); assert.match(p.$('missing').textContent, /cannot feel movement/); assert.match(p.$('missing').textContent, /cannot measure speed/); assert.match(p.$('missing').textContent, /demo or open a saved recording/);
  const demos = [...p.$('demos').querySelectorAll('button')]; assert.equal(demos.length, 3); const titles = [];
  for (const b of demos) { await p.tap(b); await p.wait(2, { hz: 0, speed: null }); assert.equal(p.screen(), 'result'); assert.equal(p.$('demo-flag').hidden, false); assert.match(p.text(), /^Demo/); assert.equal(p.$('save-file').hidden, true); titles.push(p.$('h-result').textContent); await p.tap('again'); }
  assert.deepEqual(titles, ['The shake follows your wheels', 'Shake felt, but no clear match', 'Not enough good data']);
  const bad = { size: 10, text: async () => 'hello' }; Object.defineProperty(p.$('file'), 'files', { value: [bad] }); p.$('file').dispatchEvent(new p.w.Event('change')); await settle(); assert.match(p.$('import-error').textContent, /not saved by this app/);
});

test('page structure: every control has a name, every screen has one heading, ids are unique', async () => {
  const p = await openApp(); const d = p.w.document;
  const ids = [...d.querySelectorAll('[id]')].map((e) => e.id); assert.equal(new Set(ids).size, ids.length);
  for (const s of d.querySelectorAll('.screen')) assert.equal(s.querySelectorAll('h1').length, 1, s.id);
  for (const b of d.querySelectorAll('button')) { assert.ok(b.textContent.trim(), b.id); assert.ok(b.type); }
  for (const i of d.querySelectorAll('input')) assert.ok(i.labels?.length || i.getAttribute('aria-label'), i.id || i.name);
  for (const a of d.querySelectorAll('[aria-labelledby],[aria-describedby]')) for (const id of `${a.getAttribute('aria-labelledby') ?? ''} ${a.getAttribute('aria-describedby') ?? ''}`.trim().split(/\s+/)) assert.ok(d.getElementById(id), id);
});

async function dump(factory) {
  const db = await new Promise((r, x) => { const q = factory.open('car-vibration-checker', 1); q.onsuccess = () => r(q.result); q.onerror = x; });
  const all = (s) => new Promise((r) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result.map((x) => JSON.parse(JSON.stringify(x, (k, v) => (ArrayBuffer.isView(v) ? [...v.slice(0, 5)] : v))))); });
  const out = { drives: await all('drives'), pieces: await all('pieces') }; db.close(); return out;
}
