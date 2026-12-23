// Synthetic drives. This file deliberately imports nothing from the app: it builds the car, the road,
// the phone and the GPS from first principles in continuous time and then "measures" them the way a
// phone would, so the analysis is not being tested against its own assumptions.

export function rng(seed) {
  let a = seed >>> 0;
  const u = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let spare = null;
  const n = () => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    const r = Math.sqrt(-2 * Math.log(1 - u()));
    const p = 2 * Math.PI * u();
    spare = r * Math.sin(p);
    return r * Math.cos(p);
  };
  return { u, n, range: (x, y) => x + (y - x) * u(), pick: (l) => l[Math.floor(u() * l.length)] };
}

// Size text, and the plain-geometry outside diameter in mm worked out by hand from the size.
export const TYRES = [
  ['175/65 R14', 583.1], ['185/65 R15', 621.5], ['195/65R15 91H', 634.5], ['205/55 R16', 631.9],
  ['205/55ZR16 91W', 631.9], ['225/45 R17', 634.3], ['225/40 R18', 637.2], ['P215/60R16', 664.4],
  ['235/45 R18', 668.7], ['235/60 R18', 739.2], ['255/35 R19', 661.1], ['265/65R17', 776.3],
];

const DT = 0.004; // noise and speed run at 250 steps per second; pure tones are worked out exactly at each reading

/** A driver who aims for each speed in turn and never quite holds it. */
function drive(r, legs, wander) {
  const total = legs.reduce((s, l) => s + l.seconds, 0);
  const n = Math.round(total / DT);
  const v = new Float64Array(n);
  let speed = legs[0].from ?? legs[0].kmh / 3.6;
  let slow = 0; let i = 0;
  const hill = r.range(20, 60); const hillPhase = r.range(0, 6.28); const hillSize = r.range(0, 1) * wander * 0.7;
  for (const leg of legs) {
    const end = Math.min(n, i + Math.round(leg.seconds / DT));
    const target = leg.kmh / 3.6;
    for (; i < end; i++) {
      slow += (-slow / 8) * DT + wander * Math.sqrt((2 * DT) / 8) * r.n();
      const want = target + slow + hillSize * Math.sin((2 * Math.PI * i * DT) / hill + hillPhase);
      const acc = Math.max(-1.5, Math.min(1.1, (want - speed) * 0.6));
      speed = Math.max(0, speed + acc * DT);
      v[i] = speed;
    }
  }
  return v;
}

/** Noise through one resonance (a mass on a spring), the building block for road, suspension and phone mount. */
function resonator(freq, damping) {
  const w = 2 * Math.PI * freq;
  const R = Math.exp(-damping * w * DT);
  const c = 2 * R * Math.cos(w * Math.sqrt(Math.max(0, 1 - damping * damping)) * DT);
  let y1 = 0; let y2 = 0;
  return (x) => { const y = c * y1 - R * R * y2 + x; y2 = y1; y1 = y; return y; };
}
function normalise(x, rms) {
  let s = 0; for (const v of x) s += v * v;
  const k = rms / Math.sqrt(s / x.length + 1e-30);
  for (let i = 0; i < x.length; i++) x[i] *= k;
  return x;
}
const direction = (r) => { const d = [r.n(), r.n(), r.n()]; const l = Math.hypot(...d); return d.map((x) => x / l); };

/**
 * opts: legs, wheel, fixed, mount, engine, road, phone, gps, tyre, circumferenceError - see cases.js
 * Returns { recording, truth }.
 */
export function makeDrive(seed, opts) {
  const r = rng(seed);
  const [size, diameter] = opts.tyre || r.pick(TYRES);
  const circumference = Math.PI * (diameter / 1000) * 0.97 * (1 + (opts.circumferenceError ?? 0));
  const v = drive(r, opts.legs, opts.wander ?? 0.25);
  const n = v.length;
  const world = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];

  // Road noise: body bounce, wheel hop, seat/dash modes and a broadband part, all growing with speed.
  const roadRms = opts.road ?? r.range(0.15, 0.45);
  for (let a = 0; a < 3; a++) {
    const body = resonator(r.range(1.1, 1.9), 0.25);
    const hop = resonator(r.range(10, 15), r.range(0.12, 0.3));
    const dash = resonator(r.range(18, 45), r.range(0.05, 0.2));
    const parts = [body, hop, dash].map((f) => { const x = new Float64Array(n); for (let i = 0; i < n; i++) x[i] = f(r.n()); return x; });
    normalise(parts[0], 0.45); normalise(parts[1], 0.5); normalise(parts[2], 0.4);
    let lp = 0;
    const wide = new Float64Array(n);
    for (let i = 0; i < n; i++) { lp += 0.8 * (r.n() - lp); wide[i] = lp; }
    normalise(wide, 0.6);
    const share = [0.7, 0.7, 1][a] * roadRms;
    for (let i = 0; i < n; i++) {
      const grow = v[i] / 28;
      world[a][i] += share * grow * (parts[0][i] + parts[1][i] + parts[2][i] + wide[i]);
    }
  }
  // Potholes and joints
  if (opts.bumps ?? true) {
    const count = Math.round((n * DT) / r.range(12, 40));
    for (let b = 0; b < count; b++) {
      const hit = Math.floor(r.u() * n); const size0 = r.range(1, 5); const f = r.range(8, 16); const d = direction(r);
      for (let i = hit; i < Math.min(n, hit + 125); i++) {
        const s = (i - hit) * DT;
        const x = size0 * Math.exp(-s * 12) * Math.sin(2 * Math.PI * f * s);
        for (let a = 0; a < 3; a++) world[a][i] += x * d[a];
      }
    }
  }

  // True wheel angle, in turns
  const turns = new Float64Array(n);
  for (let i = 1; i < n; i++) turns[i] = turns[i - 1] + (v[i] * DT) / circumference;

  // Pure tones are kept as formulas of time so that nothing is lost however fast they are.
  const tones = [];
  const at = (x, time) => { const p = Math.min(n - 1.001, time / DT); const i = Math.floor(p); return x[i] + (p - i) * (x[i + 1] - x[i]); };

  // Out-of-balance wheels: up to a few wheels, each a hair different in size, so they drift in and out of step.
  for (const w of opts.wheel || []) {
    const d = direction(r); const ph = [r.u(), r.u(), r.u()].map((x) => x * 0.25 * 2 * Math.PI);
    const p0 = r.range(0, 6.28); const k = 1 + (w.size ?? 0);
    tones.push((time, out) => {
      const x = 2 * Math.PI * at(turns, time) * k + p0;
      for (let a = 0; a < 3; a++) out[a] += w.amp * d[a] * (Math.sin(x + ph[a]) + (w.second ?? 0) * Math.sin(2 * x + 1));
    });
  }
  // Vibration at one fixed frequency
  for (const f of opts.fixed || []) {
    const hz = f.hz ?? (f.atKmh / 3.6 / circumference); const d = direction(r); const p0 = r.range(0, 6.28);
    tones.push((time, out) => { const x = f.amp * Math.sin(2 * Math.PI * hz * time + p0); for (let a = 0; a < 3; a++) out[a] += x * d[a]; });
  }
  // Phone holder that rings when shaken by the road
  for (const m of opts.mount || []) {
    const hz = m.hz ?? (m.atKmh / 3.6 / circumference); const d = direction(r);
    const f = resonator(hz, m.damping); const x = new Float64Array(n);
    for (let i = 0; i < n; i++) x[i] = f(r.n() * (v[i] / 28));
    normalise(x, m.rms);
    for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) world[a][i] += x[i] * d[a];
  }
  // Engine: turns per wheel turn comes from the gear in use on each leg; lines at multiples of engine speed.
  if (opts.engine) {
    const e = opts.engine; const legEnds = []; let c = 0;
    for (const l of opts.legs) { c += l.seconds; legEnds.push(Math.round(c / DT)); }
    const rev = new Float64Array(n); let leg = 0;
    for (let i = 1; i < n; i++) {
      while (leg < legEnds.length - 1 && i >= legEnds[leg]) leg++;
      rev[i] = rev[i - 1] + (v[i] / circumference) * e.ratios[Math.min(leg, e.ratios.length - 1)] * DT;
    }
    for (const l of e.lines) {
      const d = direction(r); const p0 = r.range(0, 6.28);
      tones.push((time, out) => { const x = l.amp * Math.sin(2 * Math.PI * at(rev, time) * l.order + p0); for (let a = 0; a < 3; a++) out[a] += x * d[a]; });
    }
  }

  // The phone: tilted at random, sampled at uneven moments, reporting imperfect times.
  const ph = { hz: 60, trueJitterMs: 0, stampJitterMs: 0, drop: 0, duplicate: 0, step: 0, stampStep: 0, rotation: true, ...(opts.phone || {}) };
  const up = direction(r); const g = 9.81;
  const T = n * DT; const cols = { t: [], ax: [], ay: [], az: [], ra: [], rb: [], rg: [] };
  const period = 1 / (ph.hz * (1 + 0.002 * r.n()));
  const q = (x) => (ph.step ? Math.round(x / ph.step) * ph.step : x);
  const removed = ph.holes || [];
  for (let k = 0; ; k++) {
    let time = k * period + (ph.trueJitterMs / 1000) * r.n();
    if (time < 0) time = 0;
    if (time > T - 2 * DT) break;
    if (ph.drop && r.u() < ph.drop) continue;
    if (removed.some(([a, b]) => time >= a && time < b)) continue;
    const i = Math.floor(time / DT); const u = time / DT - i;
    const tone = [0, 0, 0]; for (const f of tones) f(time, tone);
    const s = [0, 1, 2].map((a) => q(tone[a] + world[a][i] * (1 - u) + world[a][i + 1] * u + g * up[a] + 0.02 * r.n()));
    let stamp = time * 1000 + Math.abs(ph.stampJitterMs * r.n());
    if (ph.stampStep) stamp = Math.floor(stamp / ph.stampStep) * ph.stampStep;
    const handled = ph.moves && ph.moves.some(([a, b]) => time >= a && time < b);
    const w = [0, 1, 2].map(() => (ph.rotation ? (handled ? 60 : 1.2) * r.n() + (handled ? 50 : 0) : NaN));
    const push = () => { cols.t.push(stamp); cols.ax.push(s[0]); cols.ay.push(s[1]); cols.az.push(s[2]); cols.ra.push(w[0]); cols.rb.push(w[1]); cols.rg.push(w[2]); };
    push();
    if (ph.duplicate && r.u() < ph.duplicate) push();
  }

  // GPS: about once a second, a little late, a little wrong, sometimes poor.
  const gp = { white: 0.12, drift: 0.12, every: 1, noSpeed: false, holes: [], poor: 0.01, ...(opts.gps || {}) };
  const late = r.range(0.2, 1.0); const G = { t: [], speed: [], acc: [] };
  let bias = 0; const acc0 = r.range(3, 9); const dist = new Float64Array(n);
  for (let i = 1; i < n; i++) dist[i] = dist[i - 1] + v[i] * DT;
  let posErr = 0; const past = [];
  for (let s = 0; s < T - 1; s += gp.every) {
    bias = 0.95 * bias + gp.drift * 0.31 * r.n();
    posErr = 0.97 * posErr + 0.35 * r.n();
    if (gp.holes.some(([a, b]) => s >= a && s < b)) continue;
    const i = Math.floor(s / DT); let speed = Math.max(0, v[i] + bias + gp.white * r.n());
    if (gp.noSpeed) { // only positions are available, so speed is distance over the last few seconds
      past.push([s, dist[i] + posErr]);
      while (past.length > 1 && s - past[0][0] > 4.5) past.shift();
      speed = past.length > 1 ? (past[past.length - 1][1] - past[0][1]) / (s - past[0][0]) : NaN;
    }
    const poor = r.u() < gp.poor;
    G.t.push((s + late) * 1000 + 15 * r.n());
    G.speed.push(poor ? speed + 5 * r.n() : speed);
    G.acc.push(poor ? r.range(25, 90) : acc0 + Math.abs(r.n()));
  }

  const f64 = (o) => Object.fromEntries(Object.entries(o).map(([k, x]) => [k, Float64Array.from(x)]));
  return {
    recording: { version: 1, tyre: size, unit: 'kmh', felt: true, motion: f64(cols), gps: f64(G), breaks: opts.breaks || [] },
    truth: { circumference, wheelHz: opts.legs.map((l) => l.kmh / 3.6 / circumference) },
  };
}
