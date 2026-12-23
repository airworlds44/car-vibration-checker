// The screens. All measuring is in analysis.js, all recording in recorder.js.
import { SETTINGS } from './settings.js';
import { parseTyre } from './tyre.js';
import { Recorder, MovementWatch, askForMotion, whatIsMissing } from './recorder.js';
import { runAnalysis } from './run-analysis.js';
import { describe, EXAMPLES, minSpeedText } from './results.js';
import { DEMOS } from './demo.js';
import { toCsv, fromCsv, CsvError } from './csv.js';
import * as store from './storage.js';

const S = SETTINGS;
const $ = (id) => document.getElementById(id);
const say = (id, text) => { $(id).textContent = text; };
const make = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
const on = (id, event, fn) => $(id).addEventListener(event, fn);

const state = {
  tyre: '', unit: 'kmh',
  recorder: null, // while recording
  watch: null, // GPS after the drive, so results wait until the car has stopped
  recording: null, drive: null, // what the result is about
  work: null, // the running analysis
  shown: 'tyre', wanted: null, parkedSaid: false,
};

// ---------- moving between screens ----------
const HOME_TITLE = document.title;
const LOCKED = new Set(['check', 'drive', 'moving', 'parked', 'felt', 'working']);
function show(name, { push = true } = {}) {
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== `s-${name}`;
  state.shown = name;
  document.title = name === 'tyre' ? HOME_TITLE : `${$(`h-${name}`).textContent || 'Result'} – Car Vibration Checker`;
  scrollTo(0, 0);
  $(`h-${name}`).focus({ preventScroll: true });
  if (push) try { history.pushState({ screen: name }, ''); } catch { /* not allowed inside some frames */ }
}
addEventListener('popstate', (e) => {
  if (LOCKED.has(state.shown)) { try { history.pushState({ screen: state.shown }, ''); } catch { /* same */ } return; }
  const to = e.state?.screen;
  if (state.shown === 'result') { home(false); return; }
  show(['tyre', 'plan', 'mount'].includes(to) ? to : 'tyre', { push: false });
});
document.addEventListener('click', (e) => {
  const go = e.target.closest?.('[data-go]');
  if (!go) return;
  if (go.dataset.go === 'tyre') home(); else show(go.dataset.go);
});

// ---------- 1. tyre ----------
const PREVIEW = !!globalThis.SINGLE_FILE_WORKER; // the one-file preview, where sensors and downloads are not available
const PHRASES = {
  preview: 'This is a preview for looking around. It cannot use the phone’s sensors.',
  secure: 'This page was not opened over a secure (https) address, so the phone will not share its sensors.',
  motion: 'This browser cannot feel movement.',
  location: 'This browser cannot measure speed with GPS.',
};
function showMissing() {
  const missing = PREVIEW ? ['preview'] : whatIsMissing();
  const box = $('missing');
  box.replaceChildren();
  box.hidden = !missing.length;
  if (!missing.length) return;
  for (const m of missing) box.append(make('p', PHRASES[m]));
  box.append(make('p', PREVIEW ? 'You can try the demo below.' : 'You can’t record a drive here. Try a current browser on a phone. You can still look at a demo or open a saved recording below.'));
}

function setUnit(unit) {
  state.unit = unit === 'mph' ? 'mph' : 'kmh';
  const u = state.unit === 'mph' ? 'mph' : 'km/h';
  const [a, b] = EXAMPLES[state.unit];
  for (const r of document.querySelectorAll('[name=unit]')) r.checked = r.value === state.unit;
  say('ex-1', a); say('ex-2', b); say('ex-u1', u); say('ex-u2', u); say('feel-unit', u);
  say('plan-gap', `They must be at least 10% apart and above ${minSpeedText(state.unit)}. For example, ${a} and ${b} ${u}. A slightly bigger gap is even better.`);
  $('feel').value = ''; say('feel-answer', '');
}

on('tyre-form', 'submit', (e) => {
  e.preventDefault();
  const t = parseTyre($('tyre').value);
  say('tyre-error', t.ok ? '' : t.message);
  $('tyre').setAttribute('aria-invalid', String(!t.ok));
  if (!t.ok) { $('tyre').focus(); return; }
  state.tyre = t.label;
  $('tyre').value = t.label;
  setUnit(document.querySelector('[name=unit]:checked').value);
  store.savePrefs({ tyre: state.tyre, unit: state.unit });
  show('plan');
});
on('tyre', 'input', () => { say('tyre-error', ''); $('tyre').removeAttribute('aria-invalid'); });

// ---------- 2. plan ----------
on('speed-form', 'submit', (e) => e.preventDefault());
on('feel', 'input', () => {
  const v = Number($('feel').value.trim());
  const mph = state.unit === 'mph'; const u = mph ? 'mph' : 'km/h';
  const min = mph ? 37 : 60;
  if (!$('feel').value.trim() || !Number.isFinite(v)) { say('feel-answer', ''); return; }
  if (v > (mph ? 100 : 160)) { say('feel-answer', 'That is too fast for this test. Choose a lower speed, within the limit.'); return; }
  if (v < min + 1) { say('feel-answer', String(v).length < 2 ? '' : `This test needs speeds above ${minSpeedText(state.unit)}. If you only feel the shake below that, this app can’t check it.`); return; }
  const up = Math.ceil(v * 1.11); const down = Math.floor(v / 1.11);
  say('feel-answer', down > min ? `Use ${v} ${u}, and then either ${up} ${u} or more, if the limit allows, or ${down} ${u} or less.` : `Use ${v} ${u}, and then ${up} ${u} or more, if the limit allows.`);
});

// ---------- 3 and 4. start and parked check ----------
on('start', 'click', () => {
  if (!['p1', 'p2', 'p3'].every((id) => $(id).checked)) {
    say('promise-error', 'Please tick all three before you start.');
    ['p1', 'p2', 'p3'].map($).find((c) => !c.checked).focus();
    return;
  }
  say('promise-error', '');
  begin();
});
for (const id of ['p1', 'p2', 'p3']) on(id, 'change', () => say('promise-error', ''));
on('check-again', 'click', () => begin());
on('check-cancel', 'click', async () => { await dropRecorder(); show('mount'); });
const setOff = (r) => { r.begin(); show('drive'); };
on('check-go', 'click', () => { if (state.recorder?.ready) setOff(state.recorder); });

let checkTimer = null;
const row = (id, st, text) => { const li = $(id); li.dataset.state = st; const s = li.querySelector('.say'); if (s.textContent !== text) s.textContent = text; };

async function dropRecorder() {
  clearInterval(checkTimer);
  const r = state.recorder; state.recorder = null;
  if (r) { r.screen.stop(); r.movement.stop(); if (r.running) await r.discard().catch(() => {}); }
}

/** Runs inside the tap: the motion question has to be the first thing asked. */
function begin() {
  const asked = askForMotion();
  const old = dropRecorder();
  const r = new Recorder({ tyre: state.tyre, unit: state.unit });
  state.recorder = r;
  r.screen.start();
  say('h-check', 'Checking your phone'); say('check-lead', 'Stay parked. This can take up to a minute.');
  row('c-motion', 'wait', 'Checking'); row('c-gps', 'wait', 'Waiting for a signal'); row('c-screen', 'wait', 'Checking');
  $('check-more').replaceChildren(); $('check-go').hidden = true; $('check-again').hidden = true;
  show('check');
  asked.then(async (allowed) => {
    await old;
    if (state.recorder !== r) return;
    if (!allowed) {
      row('c-motion', 'bad', 'Not allowed');
      problem('Motion was not allowed', ['Close this page completely, open it again, tap Start and choose Allow when it asks about motion.']);
      return;
    }
    r.startMotion();
    r.movement.start();
    checkTimer = setInterval(() => checkUp(r), 500);
  });
}

function problem(title, tips) {
  dropRecorder(); // stop the sensors and forget the check
  say('h-check', 'Not ready yet'); say('check-lead', title);
  const list = make('ul'); for (const t of tips) list.append(make('li', t));
  $('check-more').replaceChildren(make('p', 'What to do'), list);
  $('check-again').hidden = false; $('check-go').hidden = true;
  $('h-check').focus({ preventScroll: true });
}

function checkUp(r) {
  if (state.recorder !== r) return;
  const c = r.check();
  if (r.ready) { // waiting for the driver to tap Begin; if the car sets off first, go to the calm screen by ourselves
    if (state.shown === 'check' && c.movement === 'moving') setOff(r);
    if (state.shown === 'drive') clearInterval(checkTimer);
    return;
  }
  let motionOk = false; let gpsOk = false;

  if (c.seconds < S.parkedCheck.motionS) row('c-motion', 'wait', 'Checking');
  else if (c.readings < 20) {
    row('c-motion', 'bad', 'No readings');
    return problem('This device sent no movement readings', ['Use a phone. Most computers cannot feel movement.', 'On a phone, check that this browser is allowed to use motion sensors, or try another browser.']);
  } else if (c.rate.hz < S.motion.minRateHz) {
    row('c-motion', 'bad', `Only ${Math.round(c.rate.hz)} readings a second`);
    return problem('The movement readings are too slow', [`This browser gives ${Math.round(c.rate.hz)} readings a second. We need at least ${S.motion.minRateHz}.`, 'Turn off battery saver and check again.', 'If that does not help, open this app in another browser on the same phone.']);
  } else if (c.rate.unevenFraction > S.motion.maxUnevenFraction) {
    row('c-motion', 'bad', 'Readings are uneven');
    return problem('The movement readings come at uneven times', ['Close other apps, turn off battery saver and check again.', 'If that does not help, open this app in another browser on the same phone.']);
  } else { row('c-motion', 'ok', 'Working'); motionOk = true; }

  if (c.locationDenied) {
    row('c-gps', 'bad', 'Not allowed');
    return problem('Location was not allowed', ['Allow location for this browser in your phone’s settings, then check again. We only use it to measure speed.']);
  }
  if (c.goodFixes >= S.parkedCheck.minGpsFixes || (c.goodFixes >= 1 && c.seconds > 20)) { row('c-gps', 'ok', 'Good signal'); gpsOk = true; }
  else if (c.seconds > S.parkedCheck.gpsWaitS) {
    row('c-gps', 'bad', c.fixes ? 'Signal too weak' : 'No signal');
    return problem(c.fixes ? 'The GPS signal is too weak' : 'There is no GPS signal', ['Move to an open place, away from tall buildings and garages, then check again.', 'Put the phone near the windscreen.', 'Make sure precise location is switched on for this browser.']);
  } else row('c-gps', 'wait', c.fixes ? 'Signal found, waiting for it to get better' : 'Waiting for a signal');

  if (c.screen === 'on') row('c-screen', 'ok', 'Will stay on');
  else row('c-screen', 'bad', 'May switch off by itself');

  if (!motionOk || !gpsOk) return undefined;
  if (c.movement === 'moving') return problem('The car seems to be moving', ['Park safely, then check again.']);

  r.ready = true;
  say('h-check', 'Ready to drive'); say('check-lead', 'Tap Begin, then don’t touch the phone until you have parked again.');
  const more = [];
  if (c.screen !== 'on') {
    const list = make('ul');
    list.append(make('li', 'iPhone: Settings, Display & Brightness, Auto-Lock, Never.'), make('li', 'Android: Settings, Display, Screen timeout, the longest time.'));
    more.push(make('p', 'Your browser can’t keep the screen on. If it goes dark, the recording stops. Before you begin, change this:'), list, make('p', 'You can change it back afterwards.'));
  }
  if (c.saving === 'failed') more.push(make('p', 'Your browser won’t let us save during the drive. Keep this page open until you have seen the result.'));
  $('check-more').replaceChildren(...more);
  $('check-go').hidden = false;
  $('h-check').focus({ preventScroll: true });
  return undefined;
}

// ---------- 5 and 6. drive, stop, question ----------
on('stop', 'click', async () => {
  const r = state.recorder;
  if (!r) return;
  clearInterval(checkTimer);
  $('stop').disabled = true;
  await r.stop().catch(() => {});
  $('stop').disabled = false;
  state.recorder = null;
  state.recording = r.recording(); state.drive = r.drive; state.watch = r.movement; state.parkedSaid = false;
  startWork();
  want('felt');
});

const startWork = () => { state.work = runAnalysis({ recording: state.recording }); state.work.catch(() => {}); };

/** Show a screen that a driver must not see while moving. It appears only when GPS does not show the car moving. */
function want(name) { state.wanted = name; gate(); }
function gate() {
  if (!state.wanted) return;
  const m = state.watch ? state.watch.state() : 'still';
  if (m === 'moving') { state.parkedSaid = false; if (state.shown !== 'moving') show('moving'); return; }
  if (m === 'unknown' && !state.parkedSaid) { if (state.shown !== 'parked') show('parked'); return; }
  if (state.shown !== state.wanted) show(state.wanted);
}
setInterval(gate, 1000);
on('parked-yes', 'click', () => { state.parkedSaid = true; gate(); });

async function answer(felt) {
  state.recording.felt = felt;
  if (state.drive) { state.drive.felt = felt; await store.updateDrive(state.drive).catch(() => {}); }
  await finish();
}
on('felt-yes', 'click', () => answer(true));
on('felt-no', 'click', () => answer(false));

async function finish() {
  want('working');
  try {
    const { analysis } = await state.work;
    fillResult(analysis, state.recording.felt, state.recording.unit, false);
    want('result');
  } catch { want('error'); }
}

// ---------- 7. result ----------
function fillResult(analysis, felt, unit, demo) {
  const r = describe(analysis, felt, unit);
  $('demo-flag').hidden = !demo;
  say('h-result', r.title); say('r-lead', r.lead);
  $('r-body').replaceChildren(...r.body.map((t) => make('p', t)));
  say('r-next-title', r.nextTitle);
  $('r-next').replaceChildren(...r.next.map((t) => make('li', t)));
  $('r-why').replaceChildren(...r.reasons.map((t) => make('li', t)));
  $('r-data').replaceChildren(...r.details.map(([k, v]) => { const d = make('div'); d.append(make('dt', k), make('dd', v)); return d; }));
  $('r-details').open = false;
  $('save-file').hidden = demo || PREVIEW;
  say('save-note', '');
}

on('save-file', 'click', async () => {
  const name = 'car-vibration-recording.csv';
  const file = new File([toCsv(state.recording)], name, { type: 'text/csv' });
  // Apps on an iPhone's home screen cannot download, but they can share.
  if (navigator.standalone === true && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch { /* the person closed the share sheet */ }
    return;
  }
  const a = make('a'); a.href = URL.createObjectURL(file); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  say('save-note', 'Saved to your downloads. The file holds movement, speed and GPS accuracy, and no places.');
});
on('again', 'click', () => home());

// ---------- home, saved drives, demo, import, delete ----------
function home(push = true) {
  state.wanted = null;
  state.watch?.stop(); state.watch = null;
  state.recording = null; state.drive = null; state.work = null;
  for (const id of ['p1', 'p2', 'p3']) $(id).checked = false;
  show('tyre', { push });
  showSaved();
}

async function showSaved() {
  const drive = await store.latestDrive().catch(() => null);
  $('saved').hidden = !drive;
  if (!drive) return;
  const cut = drive.status === 'recording';
  say('saved-text', cut ? 'We found a drive that did not finish properly, for example because the app closed. What was recorded is saved.' : 'Your last drive is saved on this device. Starting a new drive replaces it.');
  say('saved-open', cut ? 'Use this drive' : 'Show result');
}

on('saved-open', 'click', async () => {
  const drive = await store.latestDrive().catch(() => null);
  if (!drive) { showSaved(); return; }
  if (drive.status === 'recording') { drive.status = 'stopped'; await store.updateDrive(drive).catch(() => {}); }
  state.drive = drive;
  state.recording = await store.loadRecording(drive);
  await openRecording();
});

/** Shared by saved drives and imported files. */
async function openRecording() {
  state.parkedSaid = false;
  await watchIfAllowed();
  startWork();
  if (state.recording.felt === null) want('felt'); else await finish();
}

/** If location is already allowed, check that the car is not moving before showing anything. Never asks. */
async function watchIfAllowed() {
  state.watch = null;
  try {
    const p = await navigator.permissions.query({ name: 'geolocation' });
    if (p.state !== 'granted') return;
    const w = new MovementWatch();
    w.start();
    state.watch = w;
    state.parkedSaid = true; // no signal means no evidence of moving; only a moving reading hides the screen
    await new Promise((done) => { const t0 = Date.now(); const i = setInterval(() => { if (w.last || Date.now() - t0 > 2500) { clearInterval(i); done(); } }, 100); });
  } catch { /* this browser cannot tell us, so nothing to check */ }
}

for (const [kind, d] of Object.entries(DEMOS)) {
  const b = make('button', `Demo: ${d.name.charAt(0).toLowerCase()}${d.name.slice(1)}`, 'btn quiet');
  b.type = 'button';
  b.addEventListener('click', async () => {
    await watchIfAllowed();
    want('working');
    try {
      const { analysis, felt } = await runAnalysis({ demo: kind });
      fillResult(analysis, felt, document.querySelector('[name=unit]:checked').value, true);
      want('result');
    } catch { want('error'); }
  });
  $('demos').append(b);
}

on('import', 'click', () => { say('import-error', ''); $('file').click(); });
on('file', 'change', async () => {
  const file = $('file').files[0];
  $('file').value = '';
  if (!file) return;
  try {
    if (file.size > 60e6) throw new CsvError('This file is too big to be a recording from this app.');
    state.recording = fromCsv(await file.text());
    state.drive = null;
    await openRecording();
  } catch (e) {
    say('import-error', e instanceof CsvError ? e.message : 'We could not open this file.');
  }
});

function confirmDelete(everything) {
  say('confirm-title', everything ? 'Delete your data?' : 'Delete this drive?');
  say('confirm-text', everything ? 'This removes your recording, your answers and your tyre size from this device. You can’t undo it.' : 'This removes the recording from this device. You can’t undo it.');
  $('confirm').dataset.all = everything ? '1' : '';
  $('confirm').showModal();
}
on('delete', 'click', () => confirmDelete(true));
on('saved-delete', 'click', () => confirmDelete(false));
on('confirm-no', 'click', () => $('confirm').close());
on('confirm-yes', 'click', async () => {
  const all = !!$('confirm').dataset.all;
  $('confirm').close();
  let ok = true;
  try { await (all ? store.deleteAll() : store.deleteDrives()); } catch { ok = !globalThis.indexedDB; }
  if (all) { $('tyre').value = ''; state.tyre = ''; say('tyre-error', ''); setUnit('kmh'); }
  await showSaved();
  say('offline', ok ? (all ? 'Deleted. Nothing is left on this device.' : 'The drive is deleted.') : 'We could not delete it. Close other tabs of this app and try again.');
});

// ---------- install and offline ----------
let installer = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installer = e; $('install').hidden = false; });
on('install', 'click', async () => { $('install').hidden = true; await installer?.prompt(); installer = null; });
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol) && !PREVIEW) {
  navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => say('offline', 'Ready to use without internet.')).catch(() => {});
}

// ---------- first screen ----------
const prefs = store.loadPrefs();
if (prefs.tyre) $('tyre').value = prefs.tyre;
setUnit(prefs.unit);
showMissing();
showSaved();
try { history.replaceState({ screen: 'tyre' }, ''); } catch { /* not allowed inside some frames */ }
