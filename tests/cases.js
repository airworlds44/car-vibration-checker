// Which drives to simulate, and how often each may or must be called a match.
import { rng, TYRES } from './synth.js';

const trip = (a, b, hold = 125) => [
  { from: 0, kmh: 0, seconds: 15 }, { kmh: 50, seconds: 30 }, { kmh: a, seconds: hold + 15 }, { kmh: b, seconds: hold + 8 }, { kmh: 40, seconds: 25 },
];

/** Two speeds a driver might choose: 80 to 125 km/h, 12% to 25% apart, in either order. */
function speeds(r) {
  const low = r.range(78, 108); const high = low * r.range(1.12, 1.25);
  return r.u() < 0.5 ? [low, high] : [high, low];
}

/** Everyday phones: about 60 readings a second, with the small faults real browsers show. */
function phone(r) {
  return {
    hz: r.pick([60, 60, 60, 50, 100]), trueJitterMs: r.range(0, 1.5), stampJitterMs: r.range(0, 2),
    drop: r.range(0, 0.01), duplicate: r.range(0, 0.01), step: r.pick([0, 0.1]), stampStep: r.pick([0, 0.1, 1]), rotation: r.u() < 0.8,
  };
}
const base = (r) => ({ tyre: r.pick(TYRES), wander: r.range(0.05, 0.4), phone: phone(r), circumferenceError: r.range(-0.01, 0.01) });
const wheel = (r) => [{ amp: r.range(0.3, 1), second: r.range(0, 0.3) }];

/** Engine: turns per wheel turn from engine speed at 100 km/h, and lines at the usual multiples. */
function engine(r, tyre, sameGear) {
  const circ = 0.97 * Math.PI * tyre[1] / 1000;
  const ratioFor = (rpm100) => rpm100 / 60 / (100 / 3.6 / circ);
  const g = ratioFor(r.range(1700, 3800));
  const step = r.pick([0.72, 0.78, 0.84, 1 / 0.84, 1 / 0.78, r.range(0.7, 1.4)]);
  const main = r.range(0.15, 0.9);
  const kind = r.pick([
    [[2, 1], [4, 0.4], [1, 0.3], [6, 0.2]], // four cylinders
    [[1.5, 1], [3, 0.5], [1, 0.4], [4.5, 0.2]], // three cylinders
    [[3, 1], [6, 0.4], [1.5, 0.2], [1, 0.2]], // six cylinders
  ]);
  const second = sameGear ? g : g * step;
  return { ratios: [g, g, g, second, second], lines: kind.map(([order, k]) => ({ order, amp: main * k * r.range(0.5, 1.2) })) };
}
const fold = (f, fs) => Math.abs(f - fs * Math.round(f / fs));

/** Draw engines until one of its lines, folded by a 60 Hz phone, lands on wheel speed at the first `both ? two : one` speeds. */
function unluckyEngine(r, both) {
  for (let k = 0; k < 2e6; k++) {
    const tyre = r.pick(TYRES); const circ = 0.97 * Math.PI * tyre[1] / 1000; const s = speeds(r);
    const e = engine(r, tyre, r.u() < 0.6);
    const hit = (leg, kmh) => e.lines.some((l) => {
      const w = kmh / 3.6 / circ; const f = w * e.ratios[leg] * l.order;
      return f > 30 && Math.abs(fold(f, 60) / w - 1) < (both ? 0.025 : 0.04) && l.amp > 0.15;
    });
    if (hit(2, s[0]) && (!both || hit(3, s[1]))) return { tyre, s, e };
  }
  throw new Error('no such engine');
}

export const STAT_CASES = [
  // ---- must match at least 95% of the time ----
  { id: 'wheel-clean', group: 'match', limit: 0.95, title: 'Clear wheel shake at two speeds',
    make: (r) => ({ ...base(r), legs: trip(...speeds(r)), wheel: wheel(r) }) },
  { id: 'wheel-size-plus2', group: 'match', limit: 0.95, title: 'Clear wheel shake, tyre really 2% larger than typed',
    make: (r) => ({ ...base(r), circumferenceError: 0.02, legs: trip(...speeds(r)), wheel: wheel(r) }) },
  { id: 'wheel-size-minus2', group: 'match', limit: 0.95, title: 'Clear wheel shake, tyre really 2% smaller than typed',
    make: (r) => ({ ...base(r), circumferenceError: -0.02, legs: trip(...speeds(r)), wheel: wheel(r) }) },
  { id: 'wheel-uneven', group: 'match', limit: 0.95, title: 'Clear wheel shake, uneven timestamps',
    make: (r) => ({ ...base(r), legs: trip(...speeds(r)), wheel: wheel(r),
      phone: { ...phone(r), trueJitterMs: r.range(1, 3), stampJitterMs: r.range(2, 5), drop: 0.02, duplicate: 0.02, stampStep: 1 } }) },
  { id: 'wheel-size-uneven', group: 'match', limit: 0.95, title: 'Clear wheel shake, 2% size error and uneven timestamps together',
    make: (r) => ({ ...base(r), circumferenceError: r.pick([-0.02, 0.02]), legs: trip(...speeds(r)), wheel: wheel(r),
      phone: { ...phone(r), trueJitterMs: r.range(1, 3), stampJitterMs: r.range(2, 5), drop: 0.02, duplicate: 0.02, stampStep: 1 } }) },
  { id: 'wheel-two', group: 'match', limit: 0.95, title: 'Two wheels out of balance, drifting in and out of step',
    make: (r) => ({ ...base(r), legs: trip(...speeds(r)), wheel: [{ amp: r.range(0.35, 1) }, { amp: r.range(0.2, 0.5), size: r.range(-0.004, 0.004) }] }) },
  { id: 'wheel-no-gps-speed', group: 'match', limit: 0.95, title: 'Clear wheel shake, GPS gives positions but no speed',
    make: (r) => ({ ...base(r), legs: trip(...speeds(r)), wheel: wheel(r), gps: { noSpeed: true } }) },
  { id: 'wheel-95-105', group: 'match', limit: 0.95, title: 'Clear wheel shake at 95 and 105 km/h, the example in the app',
    make: (r) => ({ ...base(r), legs: trip(95, 105), wheel: wheel(r) }) },

  // ---- must match at most 1% of the time ----
  { id: 'road', group: 'noMatch', limit: 0.01, title: 'Road noise only',
    make: (r) => ({ ...base(r), legs: trip(...speeds(r)), road: r.range(0.15, 1) }) },
  { id: 'fixed-one-speed', group: 'noMatch', limit: 0.01, title: 'Fixed vibration equal to wheel speed at one of the two speeds',
    make: (r) => { const s = speeds(r); return { ...base(r), legs: trip(...s), fixed: [{ atKmh: r.pick(s), amp: r.range(0.2, 1) }] }; } },
  { id: 'fixed-between', group: 'noMatch', limit: 0.01, title: 'Fixed vibration midway between, speeds only 10.5% to 12% apart',
    make: (r) => { const a = r.range(80, 105); const b = a * r.range(1.105, 1.12); return { ...base(r), legs: trip(a, b), fixed: [{ atKmh: Math.sqrt(a * b), amp: r.range(0.2, 1) }] }; } },
  { id: 'mount', group: 'noMatch', limit: 0.01, title: 'Phone mount resonance',
    make: (r) => { const s = speeds(r); return { ...base(r), legs: trip(...s), mount: [{ atKmh: r.range(Math.min(...s) * 0.95, Math.max(...s) * 1.05), damping: r.range(0.008, 0.08), rms: r.range(0.2, 1.2) }] }; } },
  { id: 'mount-close', group: 'noMatch', limit: 0.01, title: 'Phone mount resonance midway between, speeds only 10.5% to 12% apart',
    make: (r) => { const a = r.range(80, 105); const b = a * r.range(1.105, 1.12); return { ...base(r), legs: trip(a, b), mount: [{ atKmh: Math.sqrt(a * b), damping: r.range(0.02, 0.1), rms: r.range(0.3, 1.2) }] }; } },
  { id: 'engine', group: 'noMatch', limit: 0.01, title: 'Engine vibration folded down by a 60 Hz phone, everyday spread of engines and gears',
    make: (r) => { const b = base(r); return { ...b, phone: { ...b.phone, hz: 60 }, legs: trip(...speeds(r)), engine: engine(r, b.tyre, r.u() < 0.6) }; } },
  { id: 'engine-unlucky', group: 'noMatch', limit: 0.01, title: 'Same, but only engines that land on wheel speed at one of the two speeds',
    make: (r) => { const b = base(r); const u = unluckyEngine(r, false); return { ...b, tyre: u.tyre, phone: { ...b.phone, hz: 60 }, legs: trip(...u.s), engine: u.e }; } },

  // ---- no limit in the specification: measured and reported so nobody is surprised ----
  { id: 'engine-worst', group: 'report', limit: null, title: 'Worst case: only engines that land on wheel speed at BOTH speeds',
    make: (r) => { const b = base(r); const u = unluckyEngine(r, true); return { ...b, tyre: u.tyre, phone: { ...b.phone, hz: 60 }, legs: trip(...u.s), engine: u.e }; } },
  { id: 'engine-worst-cruise', group: 'report', limit: null, title: 'The same worst case with cruise control holding speed almost perfectly',
    make: (r) => { const b = base(r); const u = unluckyEngine(r, true); return { ...b, wander: 0.02, tyre: u.tyre, phone: { ...b.phone, hz: 60 }, legs: trip(...u.s), engine: u.e }; } },
  { id: 'engine-locked', group: 'report', limit: null, title: 'Known limit: a slow-revving engine whose half-speed shake really is once per wheel turn in top gear',
    make: (r) => { const b = base(r); const amp = r.range(0.3, 0.9); const g = r.range(1.94, 2.06); return { ...b, legs: trip(...speeds(r)), engine: { ratios: [g, g, g, g, g], lines: [{ order: 0.5, amp }] } }; } },
  { id: 'wheel-60-66mph', group: 'report', limit: null, title: 'Clear wheel shake at exactly 60 and 66 mph (10.0% apart)',
    make: (r) => ({ ...base(r), legs: trip(60 * 1.609344, 66 * 1.609344), wheel: wheel(r) }) },
  { id: 'wheel-60-68mph', group: 'report', limit: null, title: 'Clear wheel shake at 60 and 68 mph',
    make: (r) => ({ ...base(r), legs: trip(60 * 1.609344, 68 * 1.609344), wheel: wheel(r) }) },
  { id: 'wheel-faint', group: 'report', limit: null, title: 'Faint wheel shake (0.1 to 0.2 m/s²) under ordinary road noise',
    make: (r) => ({ ...base(r), legs: trip(...speeds(r)), wheel: [{ amp: r.range(0.1, 0.2) }] }) },
];

export const NOT_ENOUGH_CASES = [
  { id: 'short', title: 'Short drives', expect: ['short', 'oneSpeed'],
    make: (r) => { const s = speeds(r); return { ...base(r), wheel: wheel(r), legs: [{ from: s[0] / 3.6, kmh: s[0], seconds: r.range(20, 50) }, { kmh: s[1], seconds: r.range(20, 50) }] }; } },
  { id: 'gps-dropouts', title: 'Long GPS dropouts', expect: ['gpsGaps'],
    make: (r) => { const holes = []; for (let t = r.range(5, 15); t < 400; t += r.range(26, 34)) holes.push([t, t + r.range(18, 22)]); return { ...base(r), wheel: wheel(r), legs: trip(...speeds(r)), gps: { holes } }; } },
  { id: 'one-speed', title: 'Only one speed', expect: ['oneSpeed'],
    make: (r) => { const k = r.range(80, 120); return { ...base(r), wheel: wheel(r), legs: [{ from: 0, kmh: 50, seconds: 40 }, { kmh: k, seconds: 270 }] }; } },
  { id: 'rate-low', title: 'Sample rate too low', expect: ['rateLow', 'rateUneven'],
    make: (r) => ({ ...base(r), wheel: wheel(r), legs: trip(...speeds(r)), phone: { ...phone(r), hz: r.range(10, 38) } }) },
  { id: 'rate-uneven', title: 'Sample timing very uneven', expect: ['rateUneven', 'rateLow'],
    make: (r) => ({ ...base(r), wheel: wheel(r), legs: trip(...speeds(r)), phone: { ...phone(r), hz: 60, trueJitterMs: 14 } }) },
  { id: 'too-slow', title: 'Never above 60 km/h', expect: ['slow'],
    make: (r) => ({ ...base(r), wheel: wheel(r), legs: trip(r.range(38, 46), r.range(50, 55)) }) },
  { id: 'gps-poor', title: 'GPS accuracy always worse than 20 m', expect: ['gpsPoor', 'noGps'],
    make: (r) => ({ ...base(r), wheel: wheel(r), legs: trip(...speeds(r)), gps: { poor: 0.97 } }) },
  { id: 'phone-handled', title: 'Phone moved about for most of the drive', expect: ['phoneMoved'],
    make: (r) => ({ ...base(r), wheel: wheel(r), legs: trip(...speeds(r)), phone: { ...phone(r), rotation: true, moves: [[60, 160], [195, 290]] } }) },
];

export const makeCase = (c, i) => { const seed = hash(c.id) + i * 7919; return { seed, opts: c.make(rng(seed ^ 0x5bd1e995)) }; };
function hash(s) { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; }
