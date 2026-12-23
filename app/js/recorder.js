// Collects readings from the phone. Nothing here touches the screen.
import { SETTINGS } from './settings.js';
import { measureRate } from './analysis.js';
import * as store from './storage.js';

const S = SETTINGS;
const now = () => performance.now();

export function whatIsMissing(win = globalThis) {
  const missing = [];
  if (win.isSecureContext === false) missing.push('secure');
  if (!('DeviceMotionEvent' in win)) missing.push('motion');
  if (!win.navigator || !('geolocation' in win.navigator)) missing.push('location');
  return missing;
}

/** Must be called directly from a tap: iPhones only show the question then. */
export function askForMotion() {
  const D = globalThis.DeviceMotionEvent;
  if (D && typeof D.requestPermission === 'function') {
    try { return Promise.resolve(D.requestPermission()).then((r) => r === 'granted', () => false); } catch { return Promise.resolve(false); }
  }
  return Promise.resolve(true);
}

function metresBetween(a, b) {
  const rad = Math.PI / 180;
  const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const y = (b.lat - a.lat) * rad;
  return Math.hypot(x, y) * 6371008.8;
}

/**
 * Turns browser positions into speed and accuracy. Positions live in this small memory for a few seconds,
 * only when the browser gives no speed of its own, and are never saved.
 */
export class SpeedMeter {
  #recent = [];
  read(position, timeMs) {
    const c = position.coords;
    const acc = Number.isFinite(c.accuracy) ? c.accuracy : NaN;
    if (Number.isFinite(c.speed) && c.speed >= 0) { this.#recent = []; return { speed: c.speed, acc, derived: false }; }
    let speed = NaN;
    if (acc <= S.gps.maxAccuracyM) {
      this.#recent = this.#recent.filter((p) => timeMs - p.t <= 5500 && timeMs > p.t);
      const far = this.#recent.find((p) => timeMs - p.t >= 1800);
      if (far) speed = metresBetween(far, { lat: c.latitude, lon: c.longitude }) / ((timeMs - far.t) / 1000);
      this.#recent.push({ t: timeMs, lat: c.latitude, lon: c.longitude });
    }
    return { speed, acc, derived: true };
  }
  forget() { this.#recent = []; }
}

/** Follows GPS and answers one question: is the car moving right now? */
export class MovementWatch {
  #meter = new SpeedMeter();
  #id = null;
  last = null;
  denied = false;
  constructor(onFix) { this.onFix = onFix; }
  start() {
    if (this.#id !== null || !navigator.geolocation) return;
    this.#id = navigator.geolocation.watchPosition((p) => {
      const arrived = now();
      // Position times use the clock on the wall. Move them to the page's own clock, and ignore old positions.
      let t = p.timestamp - performance.timeOrigin;
      if (!Number.isFinite(t) || t > arrived + 1000 || arrived - t > 60000) t = arrived;
      if (arrived - t > 5000) return;
      const fix = { t, ...this.#meter.read(p, t) };
      this.last = fix;
      this.denied = false;
      this.onFix?.(fix);
    }, (e) => { if (e.code === 1) this.denied = true; }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  }
  stop() {
    if (this.#id !== null) navigator.geolocation.clearWatch(this.#id);
    this.#id = null;
    this.#meter.forget();
  }
  /** 'moving', 'still' or 'unknown' */
  state() {
    const f = this.last;
    if (!f || now() - f.t > S.moving.freshS * 1000 || !Number.isFinite(f.speed)) return 'unknown';
    const limit = f.derived ? 2.5 * S.moving.movingKmh : S.moving.movingKmh; // speed worked out from positions is rough
    return f.speed * 3.6 > limit ? 'moving' : 'still';
  }
}

/** Keeps the screen on where the browser can, and asks again if the browser lets go. */
export class ScreenKeeper {
  #lock = null; #wanted = false;
  state = 'off'; // 'on', 'unsupported', 'refused'
  constructor() {
    document.addEventListener('visibilitychange', () => { if (this.#wanted && document.visibilityState === 'visible') this.#ask(); });
  }
  start() { this.#wanted = true; return this.#ask(); }
  stop() { this.#wanted = false; this.#lock?.release?.().catch(() => {}); this.#lock = null; this.state = 'off'; }
  async #ask() {
    if (!navigator.wakeLock) { this.state = 'unsupported'; return; }
    if (this.#lock && !this.#lock.released) return;
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (!this.#wanted) { lock.release().catch(() => {}); return; }
      this.#lock = lock;
      this.state = 'on';
      lock.addEventListener('release', () => {
        if (this.#lock !== lock) return;
        this.state = 'refused';
        if (this.#wanted && document.visibilityState === 'visible') setTimeout(() => this.#wanted && this.#ask(), 1000);
      });
    } catch { this.state = 'refused'; }
  }
}

const emptyMotion = () => ({ t: [], ax: [], ay: [], az: [], ra: [], rb: [], rg: [] });
const emptyGps = () => ({ t: [], speed: [], acc: [] });
const pack = (o, from) => Object.fromEntries(Object.entries(o).map(([k, x]) => [k, Float64Array.from(from ? x.slice(from) : x)]));

export class Recorder {
  motion = emptyMotion();
  gps = emptyGps();
  drive;
  saving = 'ok';
  screen = new ScreenKeeper();
  movement;
  #t0 = now(); #seq = 0; #savedMotion = 0; #savedGps = 0; #timer = null; #hiddenAt = null; #queue = Promise.resolve();
  nullReadings = 0;

  constructor({ tyre, unit }) {
    this.drive = { id: Date.now(), tyre, unit, felt: null, status: 'checking', breaks: [] };
    this.movement = new MovementWatch((f) => {
      const t = f.t - this.#t0;
      if (t < -1000 || !this.running) return;
      this.gps.t.push(t); this.gps.speed.push(f.speed); this.gps.acc.push(f.acc);
    });
  }

  startMotion() {
    this.running = true;
    this.#t0 = now();
    addEventListener('devicemotion', this.#onMotion);
    document.addEventListener('visibilitychange', this.#onVisibility);
    addEventListener('pagehide', this.#onLeave);
    this.#queue = store.createDrive(this.drive).catch(() => { this.saving = 'failed'; });
    this.#timer = setInterval(() => this.save(), S.storage.flushMs);
  }

  /** The parked check is over and the drive begins. Until now nothing counts as a drive. */
  begin() {
    if (this.drive.status !== 'checking') return;
    this.drive.status = 'recording';
    const drive = structuredClone(this.drive);
    this.#queue = this.#queue.then(() => store.beginDrive(drive)).catch(() => { this.saving = 'failed'; });
  }

  #onMotion = (e) => {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x === null || a.y === null || a.z === null || a.x === undefined) { this.nullReadings++; return; }
    const seen = now();
    let t = e.timeStamp;
    if (t > 1e12) t -= performance.timeOrigin; // a few browsers use the clock on the wall here
    if (!(Math.abs(seen - t) < 5000)) t = seen;
    const r = e.rotationRate;
    const m = this.motion;
    m.t.push(Math.round((t - this.#t0) * 1000) / 1000);
    m.ax.push(a.x); m.ay.push(a.y); m.az.push(a.z);
    m.ra.push(r?.alpha ?? NaN); m.rb.push(r?.beta ?? NaN); m.rg.push(r?.gamma ?? NaN);
  };

  #onVisibility = () => {
    const t = now() - this.#t0;
    if (document.visibilityState === 'hidden') {
      this.#hiddenAt = t;
      this.save();
    } else if (this.#hiddenAt !== null) {
      this.drive.breaks.push({ start: this.#hiddenAt, end: t });
      this.#hiddenAt = null;
      this.save();
    }
  };
  #onLeave = () => this.save();

  save() {
    if (this.saving === 'failed') return this.#queue;
    const motion = pack(this.motion, this.#savedMotion);
    const gps = pack(this.gps, this.#savedGps);
    this.#savedMotion = this.motion.t.length;
    this.#savedGps = this.gps.t.length;
    const seq = this.#seq++;
    const drive = structuredClone(this.drive);
    if (this.#hiddenAt !== null) drive.breaks.push({ start: this.#hiddenAt, end: now() - this.#t0 });
    this.#queue = this.#queue.then(() => store.addPiece(drive, seq, motion, gps)).catch(() => { this.saving = 'failed'; });
    return this.#queue;
  }

  /** Numbers for the parked check. */
  check() {
    const t = this.motion.t.map((x) => x / 1000).sort((a, b) => a - b).filter((x, i, l) => !i || (x - l[i - 1]) * 1000 >= S.motion.duplicateMs);
    const good = this.gps.acc.filter((a) => a <= S.gps.maxAccuracyM).length;
    return {
      readings: this.motion.t.length, seconds: (now() - this.#t0) / 1000, rate: measureRate(t),
      fixes: this.gps.t.length, goodFixes: good, bestAccuracy: this.gps.acc.length ? Math.min(...this.gps.acc.filter(Number.isFinite)) : null,
      locationDenied: this.movement.denied, movement: this.movement.state(), screen: this.screen.state, saving: this.saving,
    };
  }

  /** Stop the readings. GPS keeps running until the caller stops it, so results can wait until the car is parked. */
  async stop({ keep = true } = {}) {
    this.running = false;
    clearInterval(this.#timer);
    removeEventListener('devicemotion', this.#onMotion);
    document.removeEventListener('visibilitychange', this.#onVisibility);
    removeEventListener('pagehide', this.#onLeave);
    this.screen.stop();
    if (!keep) return;
    this.drive.status = 'stopped';
    await this.save();
  }

  async discard() {
    await this.stop({ keep: false });
    this.movement.stop();
    await this.#queue;
    await store.deleteDrive(this.drive.id).catch(() => {});
  }

  recording() {
    return { version: 1, source: 'sensor', tyre: this.drive.tyre, unit: this.drive.unit, felt: this.drive.felt, breaks: this.drive.breaks, motion: pack(this.motion), gps: pack(this.gps) };
  }
}
