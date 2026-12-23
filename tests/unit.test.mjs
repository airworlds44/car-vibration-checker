import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { parseTyre } from '../app/js/tyre.js';
import { analyse, cleanMotion, decide, measureRate } from '../app/js/analysis.js';
import { makeSincReader } from '../app/js/dsp.js';
import { toCsv, fromCsv, CsvError } from '../app/js/csv.js';
import { describe } from '../app/js/results.js';
import { DEMOS, makeDemo } from '../app/js/demo.js';
import { SpeedMeter } from '../app/js/recorder.js';
import { makeDrive } from './synth.js';
import { STAT_CASES, NOT_ENOUGH_CASES, makeCase } from './cases.js';

const caseBy = (id) => [...STAT_CASES, ...NOT_ENOUGH_CASES].find((c) => c.id === id);
const drive = (id, i = 0) => { const { seed, opts } = makeCase(caseBy(id), i); return makeDrive(seed, opts).recording; };

test('tyre size: accepted forms', () => {
  for (const [text, label] of [
    ['205/55 R16', '205/55 R16'], ['205/55ZR16 91W', '205/55 R16'], ['P205/55R16', '205/55 R16'], ['205/55R16', '205/55 R16'],
    [' 205 / 55 r 16 ', '205/55 R16'], ['205-55-16', '205/55 R16'], ['205 55 16', '205/55 R16'], ['205/55 R16 91V XL', '205/55 R16'],
    ['LT245/75R16', '245/75 R16'], ['195/70R15C 104/102R', '195/70 R15'], ['225/45 ZR17 (94Y)', '225/45 R17'], ['225/40RF18', '225/40 R18'],
    ['205\\55 R16', '205/55 R16'], ['265/70R17 115T M+S', '265/70 R17'], ['155/80R13 79T', '155/80 R13'], ['275/35 R20', '275/35 R20'],
  ]) { const t = parseTyre(text); assert.ok(t.ok, `${text}: ${t.message}`); assert.equal(t.label, label); }
});

test('tyre size: rejected with a helpful message', () => {
  for (const [text, hint] of [
    ['', /Type the size/], ['hello', /three numbers/], ['205', /three numbers/], ['55/205 R16', /swapped/], ['200/55 R16', /ends in 5/],
    ['205/55 R61', /last number/], ['205/57 R16', /second number/], ['205/95 R16', /second number/], ['95/55 R16', /first number/],
    ['31x10.5 R15', /inches/], ['185 R14', /middle number/], ['955/55 R16', /first number/], ['205/55 R160', /three numbers/], ['355/85 R24', /do not make a car tyre/],
  ]) { const t = parseTyre(text); assert.equal(t.ok, false, text); assert.match(t.message, hint, text); }
});

test('tyre size: circumference follows the formula in the specification', () => {
  const t = parseTyre('205/55 R16');
  assert.ok(Math.abs(t.diameterMm - 631.9) < 0.01);
  assert.ok(Math.abs(t.circumferenceM - 0.97 * Math.PI * 0.6319) < 1e-6);
});

test('rate is measured from timestamps, with duplicates and gaps found', () => {
  const t = []; for (let i = 0; i < 600; i++) if (i < 200 || i > 260) { t.push(i * 20); if (i % 50 === 0) t.push(i * 20); }
  const col = t.map((_, i) => i % 7);
  const m = cleanMotion({ t, ax: col, ay: col, az: col, ra: [], rb: [], rg: [] });
  assert.equal(m.duplicates, 10);
  const r = measureRate(m.t);
  assert.ok(Math.abs(r.hz - 50) < 0.5); assert.equal(r.gaps, 1); assert.ok(r.longestGapS > 1.1);
});

test('a slow sensor hidden behind a fast browser is noticed', () => {
  const r = drive('wheel-clean');
  for (const k of ['ax', 'ay', 'az', 'ra', 'rb', 'rg']) for (let i = 0; i < r.motion.t.length; i++) if (i % 2) r.motion[k][i] = r.motion[k][i - 1];
  const a = analyse(r);
  assert.ok(a.sampleRateHz < 40); assert.deepEqual(a.problems, ['rateLow']); assert.equal(a.match, false);
});

test('waiting in a parked car with rounded readings, as in Chrome, does not look like a slow sensor', () => {
  const legs = [{ from: 0, kmh: 0, seconds: 400 }, { kmh: 95, seconds: 150 }, { kmh: 108, seconds: 130 }];
  const a = analyse(makeDrive(3, { legs, tyre: ['205/55 R16', 631.9], phone: { hz: 60, step: 0.1, rotation: false }, wheel: [{ amp: 0.6 }] }).recording);
  assert.equal(a.match, true); assert.ok(a.sampleRateHz > 58);
});

test('the filter removes what would fold: a fast tone does not appear as a slow one', () => {
  const rate = 1000; const x = Float64Array.from({ length: 8000 }, (_, i) => Math.sin((2 * Math.PI * 190 * i) / rate));
  const reader = makeSincReader(60 / rate); let worst = 0;
  for (let i = 500; i < 7500; i += 7.3) worst = Math.max(worst, Math.abs(reader.read(x, i)));
  assert.ok(worst < 0.001, `leak ${worst}`);
});

test('fast phones: engine tone at 187 Hz from a 400 Hz sensor is filtered, wheel shake is still found', () => {
  const legs = [{ kmh: 95, seconds: 120 }, { kmh: 110, seconds: 130 }];
  const phone = { hz: 400 };
  const eng = { ratios: [6.8, 6.8], lines: [{ order: 2, amp: 3 }] };
  assert.equal(analyse(makeDrive(5, { legs, phone, engine: eng }).recording).match, false);
  assert.equal(analyse(makeDrive(5, { legs, phone, engine: eng, wheel: [{ amp: 0.5 }] }).recording).match, true);
});

test('CSV: the same recording gives exactly the same result', () => {
  for (const id of ['wheel-clean', 'wheel-uneven', 'road', 'mount', 'engine-unlucky', 'fixed-one-speed', 'one-speed', 'gps-dropouts', 'wheel-no-gps-speed']) {
    for (let i = 0; i < 3; i++) {
      const rec = { ...drive(id, i), unit: 'mph', felt: i % 2 === 0, breaks: i ? [{ start: 70000.5, end: 71000.25 }] : [] };
      const back = fromCsv(toCsv(rec));
      assert.equal(back.felt, rec.felt); assert.equal(back.unit, 'mph'); assert.deepEqual(back.breaks, rec.breaks);
      const a = analyse(rec); const b = analyse(back);
      assert.deepEqual(b, a, id);
      assert.deepEqual(describe(b, back.felt, back.unit), describe(a, rec.felt, rec.unit));
    }
  }
});

test('CSV: survives a spreadsheet that uses semicolons and decimal commas', () => {
  const rec = drive('wheel-clean');
  const text = toCsv(rec).replace(/,/g, ';').replace(/(\d)\.(\d)/g, '$1,$2');
  assert.deepEqual(analyse(fromCsv(text)), analyse(rec));
});

test('CSV: other files are refused in plain words', () => {
  for (const bad of ['', 'a,b,c\n1,2,3', 'format,car-vibration-checker,1\ntyre,205/55 R16\n', '%PDF-1.4', 'format,car-vibration-checker,1\nmotion,0,1,1,9\n']) {
    assert.throws(() => fromCsv(bad), CsvError);
  }
});

test('CSV and saved data hold no position and no date', () => {
  const text = toCsv(drive('wheel-clean'));
  assert.doesNotMatch(text.split('\r\n').slice(0, 8).join('\n'), /lat|lon|date|20\d\d-/i);
  const src = readFileSync(new URL('../app/js/recorder.js', import.meta.url), 'utf8');
  assert.equal((src.match(/latitude|longitude/g) || []).length, 4, 'coordinates are read in one place only');
});

test('speed is worked out from positions when the browser gives none, and positions are not returned', () => {
  const meter = new SpeedMeter(); let out;
  for (let s = 0; s < 10; s++) out = meter.read({ coords: { latitude: 52 + (s * 25) / 111194.9, longitude: 5, accuracy: 6, speed: null } }, s * 1000);
  assert.ok(Math.abs(out.speed - 25) < 0.1); assert.deepEqual(Object.keys(out).sort(), ['acc', 'derived', 'speed']);
  assert.equal(meter.read({ coords: { latitude: 52, longitude: 5, accuracy: 6, speed: 12 } }, 11000).speed, 12);
  assert.ok(Number.isNaN(meter.read({ coords: { latitude: 52, longitude: 5, accuracy: 80, speed: null } }, 12000).speed));
});

test('results: the first that applies, in the order of the specification', () => {
  const yes = analyse(drive('wheel-clean')); const short = analyse(drive('short')); const road = analyse(drive('road'));
  assert.equal(decide(short, false), 'notEnough'); assert.equal(decide(short, true), 'notEnough');
  assert.equal(decide(yes, false), 'noShake'); assert.equal(decide(yes, true), 'match'); assert.equal(decide(road, true), 'noMatch');
  assert.equal(decide(yes, null), 'needAnswer');
});

test('results: wording rules hold for every case and unit', () => {
  for (const c of [...STAT_CASES, ...NOT_ENOUGH_CASES]) for (const felt of [true, false]) for (const unit of ['kmh', 'mph']) {
    const r = describe(analyse(drive(c.id)), felt, unit); const all = JSON.stringify(r);
    assert.doesNotMatch(all, /undefined|NaN|null|\bis safe\b|engine|front left|rear|driveshaft/i, all);
    if (/\bfine\b/.test(all)) assert.match(all, /does not mean the car is fine/);
    if (r.code === 'noMatch') assert.match(all, /does not rule out the wheels/);
    if (r.code === 'match') { assert.match(all, /wheel balance and tyres first/); assert.match(all, /can feel the same/); }
    if (r.code === 'notEnough') assert.ok(r.next.length >= 1);
    for (const k of ['Movement readings', 'GPS quality']) assert.ok(r.details.some((d) => d[0] === k));
  }
});

test('a peak at only one speed: suggest repeating at two speeds', () => {
  let seen = 0;
  for (let i = 0; i < 6; i++) { const r = describe(analyse(drive('fixed-one-speed', i)), true, 'kmh'); if (/only one of your speeds/.test(r.body[0])) { seen++; assert.match(r.next[0], /two speeds/); } }
  assert.ok(seen >= 4, `seen ${seen}`);
});

test('demo drives give the results they promise', () => {
  for (const k of Object.keys(DEMOS)) assert.equal(decide(analyse(makeDemo(k)), true), k);
});

test('interruptions are left out of the analysis and mentioned', () => {
  const rec = drive('wheel-clean'); const end = rec.motion.t[rec.motion.t.length - 1];
  rec.breaks = [{ start: 40000, end: end - 1000 }];
  const a = analyse(rec); assert.equal(a.enough, false); assert.ok(a.problems.includes('interrupted'));
});

test('empty or broken recordings never crash and never match', () => {
  const none = new Float64Array(0); const m0 = { t: none, ax: none, ay: none, az: none, ra: none, rb: none, rg: none }; const g0 = { t: none, speed: none, acc: none };
  const good = drive('wheel-clean');
  for (const r of [{ motion: m0, gps: g0 }, { motion: good.motion, gps: g0 }, { motion: m0, gps: good.gps }]) {
    const a = analyse({ tyre: '205/55 R16', breaks: [], ...r }); assert.equal(a.enough, false); assert.equal(a.match, false); assert.ok(a.problems.length); describe(a, true, 'kmh');
  }
  const flat = { ...good.motion, ax: good.motion.ax.map(() => 0), ay: good.motion.ay.map(() => 9.8), az: good.motion.az.map(() => 0) };
  assert.equal(analyse({ ...good, motion: flat }).match, false);
});

test('offline list names every app file, and no file points outside the app', () => {
  const root = new URL('../app/', import.meta.url); const sw = readFileSync(new URL('sw.js', root), 'utf8');
  for (const dir of ['js', 'css', 'icons']) for (const f of readdirSync(new URL(`${dir}/`, root))) assert.ok(sw.includes(`'${dir}/${f}'`), `${dir}/${f}`);
  for (const m of sw.matchAll(/'((?:js|css|icons)\/[^']+|index\.html|manifest\.webmanifest)'/g)) assert.ok(existsSync(new URL(m[1], root)), m[1]);
  for (const f of ['index.html', 'css/style.css', ...readdirSync(new URL('js/', root)).map((x) => `js/${x}`)]) {
    const text = readFileSync(new URL(f, root), 'utf8').replaceAll('http://www.w3.org/2000/svg', '').replaceAll('"https://schema.org"', ''); // names, not addresses that get loaded
    assert.doesNotMatch(text, /https?:\/\//, f); assert.doesNotMatch(text, /(?:src|href)="\//, f);
  }
});

test('offline worker: after one visit every file is served without internet, from a subfolder, and old copies are removed', async () => {
  const root = new URL('../app/', import.meta.url); const scope = 'https://example.test/some/folder/app/'; let online = true;
  const stores = new Map([['car-vibration-checker-v0', new Map()], ['someone-elses-cache', new Map()]]); const handlers = {};
  const key = (r) => new URL(typeof r === 'string' ? r : r.url, scope).href.split('?')[0];
  const net = async (r) => {
    if (!online) throw new TypeError('offline');
    const path = key(r).slice(scope.length) || 'index.html'; assert.ok(existsSync(new URL(path, root)), path);
    return new Response(readFileSync(new URL(path, root)));
  };
  const caches = {
    open: async (n) => { if (!stores.has(n)) stores.set(n, new Map()); const m = stores.get(n);
      return { addAll: async (l) => { for (const r of l) m.set(key(r), await net(r)); }, match: async (r) => m.get(key(r))?.clone() }; },
    keys: async () => [...stores.keys()], delete: async (n) => stores.delete(n),
  };
  class Req { constructor(u) { this.url = new URL(u, scope).href; this.method = 'GET'; this.mode = 'cors'; } }
  const self = { addEventListener: (n, f) => { handlers[n] = f; }, registration: { scope }, clients: { claim: async () => {} } };
  new Function('self', 'caches', 'fetch', 'location', 'Request', readFileSync(new URL('sw.js', root), 'utf8'))(self, caches, net, new URL(scope), Req);
  const fire = async (n, extra = {}) => { let p; handlers[n]({ waitUntil: (x) => { p = x; }, respondWith: (x) => { p = x; }, ...extra }); return p; };
  await fire('install'); await fire('activate'); online = false;
  assert.deepEqual([...stores.keys()].sort(), ['car-vibration-checker-v4', 'someone-elses-cache']);
  for (const p of ['', '?from=home', 'index.html', 'css/style.css', 'js/worker.js', 'js/app.js', 'icons/icon-192.png', 'manifest.webmanifest']) {
    const r = await fire('fetch', { request: { url: scope + p, method: 'GET', mode: 'cors' } }); assert.ok(r && (await r.arrayBuffer()).byteLength > 0, p);
  }
  assert.equal(await fire('fetch', { request: { url: 'https://example.test/other/', method: 'GET', mode: 'navigate' } }), undefined, 'leaves other folders alone');
});

test('search and sharing details are filled in and claim nothing the app does not do', () => {
  const html = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
  const title = html.match(/<title>([^<]+)/)[1]; const about = html.match(/name="description" content="([^"]+)"/)[1];
  assert.ok(title.length <= 60, `title ${title.length}`); assert.ok(about.length >= 70 && about.length <= 180, `description ${about.length}`);
  const data = JSON.parse(html.match(/ld\+json">([\s\S]*?)<\/script>/)[1]); const manifest = JSON.parse(readFileSync(new URL('../app/manifest.webmanifest', import.meta.url), 'utf8'));
  assert.equal(data.name, 'Car Vibration Checker'); assert.equal(manifest.name, data.name); assert.ok(title.startsWith(data.name));
  assert.doesNotMatch(`${title} ${about} ${manifest.description}`, /diagnos|safe|fix|accurate|best/i);
});
