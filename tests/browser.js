// Runs the same cases as tests/run-stats.mjs, but inside whatever browser opens tests/index.html.
import { STAT_CASES, NOT_ENOUGH_CASES } from './cases.js';
import { summarise } from './score.js';
import { askForMotion, MovementWatch, ScreenKeeper, whatIsMissing } from '../app/js/recorder.js';
import { measureRate, analyse } from '../app/js/analysis.js';
import { toCsv, fromCsv } from '../app/js/csv.js';
import { makeDemo } from '../app/js/demo.js';

const $ = (id) => document.getElementById(id);
$('ua').textContent = navigator.userAgent;
navigator.userAgentData?.getHighEntropyValues?.(['fullVersionList', 'platform']).then((d) => {
  $('ua').textContent += ` | Exact version: ${(d.fullVersionList || []).map((b) => `${b.brand} ${b.version}`).join(', ')} on ${d.platform}`;
}).catch(() => {});
const cases = [...STAT_CASES, ...NOT_ENOUGH_CASES];
const line = (status, text) => { const li = document.createElement('li'); li.textContent = `${status.toUpperCase()}: ${text}`; $('results').append(li); };

function csvCheck() {
  const rec = makeDemo('match'); const same = JSON.stringify(analyse(rec)) === JSON.stringify(analyse(fromCsv(toCsv(rec))));
  line(same ? 'ok' : 'fail', 'CSV export and import give the same result'); return same;
}

for (const b of document.querySelectorAll('[data-runs]')) b.addEventListener('click', async () => {
  for (const x of document.querySelectorAll('[data-runs]')) x.disabled = true;
  $('results').replaceChildren();
  const runs = Number(b.dataset.runs); const started = Date.now();
  const jobs = []; for (const c of [...cases].reverse()) for (let i = runs - 1; i >= 0; i--) jobs.push([c.id, i]);
  const total = jobs.length; let done = 0; let failed = csvCheck() ? 0 : 1;
  const rows = Object.fromEntries(cases.map((c) => [c.id, []]));
  const threads = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 2) - 1));
  try {
    await Promise.all(Array.from({ length: threads }, () => new Promise((ok, no) => {
      const w = new Worker(new URL('./browser-worker.js', import.meta.url), { type: 'module' });
      const next = () => { const j = jobs.pop(); if (j) w.postMessage(j); else { w.terminate(); ok(); } };
      w.onerror = (e) => no(new Error(e.message || 'worker failed'));
      w.onmessage = (e) => {
        if (e.data === 'ready') { next(); return; }
        const [id, i, r] = e.data; rows[id][i] = r; done++;
        if (done % 10 === 0) $('progress').textContent = `${done} of ${total} drives`;
        if (rows[id].filter(Boolean).length === runs) { const s = summarise(cases.find((c) => c.id === id), rows[id]); if (s.status === 'FAIL') failed++; line(s.status, s.text); }
        next();
      };
    })));
    $('progress').textContent = `Done: ${runs} runs of each in ${Math.round((Date.now() - started) / 1000)} s. ${failed ? `${failed} failed.` : 'All limits met.'}`;
  } catch (e) { $('progress').textContent = `Could not run: ${e.message}`; }
  for (const x of document.querySelectorAll('[data-runs]')) x.disabled = false;
});

$('probe').addEventListener('click', async () => {
  const asked = askForMotion(); const rows = [];
  const put = (k, v) => { rows.push([k, v]); $('device').replaceChildren(...rows.map(([a, c]) => { const d = document.createElement('div'); const t = document.createElement('dt'); t.textContent = a; const x = document.createElement('dd'); x.textContent = c; d.append(t, x); return d; })); };
  $('probe').disabled = true;
  const screen = new ScreenKeeper(); screen.start(); const missing = whatIsMissing();
  put('Missing features', missing.length ? missing.join(', ') : 'none');
  put('Motion permission', (await asked) ? 'allowed or not needed' : 'refused');
  const t = []; const late = []; let rotation = 0; let repeats = 0; let last = '';
  const on = (e) => { const a = e.accelerationIncludingGravity; if (!a || a.x == null) return; t.push(e.timeStamp / 1000); late.push(performance.now() - e.timeStamp); if (e.rotationRate?.alpha != null) rotation++; const k = `${a.x},${a.y},${a.z}`; if (k === last) repeats++; last = k; };
  addEventListener('devicemotion', on);
  const fixes = []; const watch = new MovementWatch((f) => fixes.push(f)); watch.start();
  await new Promise((r) => setTimeout(r, 20000));
  removeEventListener('devicemotion', on); watch.stop();
  const r = measureRate(t.sort((a, b) => a - b));
  put('Movement readings', t.length ? `${r.hz.toFixed(1)} a second, ${(100 * r.unevenFraction).toFixed(0)}% off beat, ${r.gaps} gaps` : 'none');
  if (t.length) { put('Turning readings', rotation > t.length / 2 ? 'yes' : 'no'); put('Repeated values', `${((100 * repeats) / t.length).toFixed(0)}% (normal when the phone lies still)`); put('Delay of readings', `${Math.max(...late).toFixed(0)} ms at most`); }
  put('GPS', watch.denied ? 'refused' : fixes.length ? `${fixes.length} fixes, best accuracy ${Math.min(...fixes.map((f) => f.acc)).toFixed(0)} m, own speed ${fixes.some((f) => !f.derived) ? 'yes' : 'no'}` : 'no fix in 20 seconds');
  put('Keep screen on', screen.state); screen.stop();
  $('probe').disabled = false;
});
