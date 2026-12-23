// The whole analysis: a recording goes in, a plain description of what was measured comes out.
// Pure functions only, so the same code runs in the Web Worker, on a page and in the tests.

import { SETTINGS } from './settings.js';
import { parseTyre } from './tyre.js';
import { hann, lastAtOrBefore, makeFft, makeSincReader, median, splitSlow, toEvenGrid } from './dsp.js';

const KMH = 3.6;
const S = SETTINGS;

/** Sort readings by time, drop duplicates, and measure the real rate from the timestamps. Times in ms in, seconds out. */
export function cleanMotion(motion) {
  const n = motion.t.length;
  const order = new Uint32Array(n);
  let sorted = true;
  for (let i = 0; i < n; i++) {
    order[i] = i;
    if (i && motion.t[i] < motion.t[i - 1]) sorted = false;
  }
  if (!sorted) order.sort((a, b) => motion.t[a] - motion.t[b] || a - b);

  const t = new Float64Array(n);
  const axes = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
  const turn = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
  const src = [motion.ax, motion.ay, motion.az];
  const rot = [motion.ra, motion.rb, motion.rg];
  let m = 0; let duplicates = 0; let rotationSeen = 0;
  const repeated = new Uint8Array(n); // 1 where every value is exactly the same as in the reading before
  for (let k = 0; k < n; k++) {
    const i = order[k];
    const time = motion.t[i];
    if (!Number.isFinite(time) || !src.every((a) => Number.isFinite(a[i]))) continue;
    if (m && time - t[m - 1] * 1000 < S.motion.duplicateMs) { duplicates++; continue; }
    t[m] = time / 1000;
    let same = m > 0;
    for (let a = 0; a < 3; a++) {
      axes[a][m] = src[a][i];
      const r = rot[a] && Number.isFinite(rot[a][i]) ? rot[a][i] : NaN;
      turn[a][m] = r;
      if (same && (axes[a][m] !== axes[a][m - 1] || (r === r && r !== turn[a][m - 1]))) same = false;
    }
    if (turn[0][m] === turn[0][m]) rotationSeen++;
    if (same) repeated[m] = 1;
    m++;
  }
  return {
    t: t.subarray(0, m),
    axes: axes.map((a) => a.subarray(0, m)),
    turn: turn.map((a) => a.subarray(0, m)),
    hasRotation: rotationSeen > m / 2,
    duplicates, repeated,
  };
}

/** Real rate, evenness and gaps of a list of times in seconds. Also used by the parked check. */
export function measureRate(t) {
  const n = t.length;
  if (n < 3) return { hz: 0, unevenFraction: 1, gaps: 0, longestGapS: 0 };
  const dt = new Float64Array(n - 1);
  for (let i = 1; i < n; i++) dt[i - 1] = t[i] - t[i - 1];
  const usual = median(dt);
  const limit = Math.max(S.motion.maxFillGapS, 3 * usual);
  let kept = 0; let time = 0; let off = 0; let gaps = 0; let longest = 0;
  for (const d of dt) {
    if (d > longest) longest = d;
    if (d > limit) { gaps++; continue; }
    kept++; time += d;
    if (Math.abs(d - usual) * 1000 > S.motion.unevenToleranceMs) off++;
  }
  return {
    hz: time > 0 ? kept / time : 0,
    unevenFraction: kept ? off / kept : 1,
    gaps, longestGapS: longest,
  };
}

/**
 * Some browsers send readings faster than the sensor makes them, so values repeat. Counted only at the speeds we analyse:
 * a phone lying still in a parked car repeats values for a harmless reason.
 */
function repeatsAtSpeed(motion, gps) {
  let seen = 0; let same = 0; let g = 0;
  for (let i = 0; i < motion.t.length && gps.t.length; i++) {
    while (g < gps.t.length - 1 && gps.t[g + 1] <= motion.t[i]) g++;
    if (gps.v[g] * KMH < S.window.minSpeedKmh) continue;
    seen++; same += motion.repeated[i];
  }
  return seen ? same / seen : 0;
}

/** Keep reliable positions only, and smooth the speed. */
export function cleanGps(gps) {
  const rows = [];
  let total = 0; let poor = 0; let noSpeed = 0;
  const accuracies = [];
  for (let i = 0; i < gps.t.length; i++) {
    if (!Number.isFinite(gps.t[i])) continue;
    total++;
    const acc = gps.acc[i];
    if (Number.isFinite(acc)) accuracies.push(acc);
    if (!Number.isFinite(acc) || acc < 0 || acc > S.gps.maxAccuracyM) { poor++; continue; }
    if (!Number.isFinite(gps.speed[i]) || gps.speed[i] < 0) { noSpeed++; continue; }
    rows.push([gps.t[i] / 1000, gps.speed[i]]);
  }
  rows.sort((a, b) => a[0] - b[0]);
  const t = []; const raw = [];
  for (const [time, v] of rows) {
    if (t.length && time - t[t.length - 1] < 0.05) continue;
    t.push(time); raw.push(v);
  }
  // Local straight-line fit, so a steady change in speed is followed without lag.
  const v = new Float64Array(t.length);
  const reach = 3 * S.gps.smoothS;
  let from = 0;
  for (let i = 0; i < t.length; i++) {
    while (t[i] - t[from] > reach) from++;
    let s0 = 0; let s1 = 0; let s2 = 0; let y0 = 0; let y1 = 0;
    for (let j = from; j < t.length && t[j] - t[i] <= reach; j++) {
      const d = t[j] - t[i];
      const w = Math.exp(-0.5 * (d / S.gps.smoothS) ** 2);
      s0 += w; s1 += w * d; s2 += w * d * d; y0 += w * raw[j]; y1 += w * d * raw[j];
    }
    const det = s0 * s2 - s1 * s1;
    v[i] = det > 1e-6 * s0 * s0 ? (s2 * y0 - s1 * y1) / det : y0 / s0;
  }
  let longestGapS = 0; let droppedS = 0;
  for (let i = 1; i < t.length; i++) {
    const d = t[i] - t[i - 1];
    longestGapS = Math.max(longestGapS, d);
    if (d > S.gps.maxGapS) droppedS += d;
  }
  return {
    t: Float64Array.from(t), v,
    total, poor, noSpeed, longestGapS, droppedS,
    medianAccuracyM: accuracies.length ? median(accuracies) : null,
  };
}

/** Stretches of time where both the motion readings and the GPS can be trusted. */
function goodStretches(motion, gps, breaks, slowestUsefulGap) {
  const bad = [];
  for (let i = 1; i < motion.t.length; i++) {
    if (motion.t[i] - motion.t[i - 1] > slowestUsefulGap) bad.push([motion.t[i - 1], motion.t[i]]);
  }
  for (let i = 1; i < gps.t.length; i++) {
    if (gps.t[i] - gps.t[i - 1] > S.gps.maxGapS) bad.push([gps.t[i - 1], gps.t[i]]);
  }
  for (const b of breaks) bad.push([b.start / 1000, b.end / 1000]);
  bad.sort((a, b) => a[0] - b[0]);

  const start = Math.max(motion.t[0], gps.t[0]);
  const end = Math.min(motion.t[motion.t.length - 1], gps.t[gps.t.length - 1]);
  const out = [];
  let at = start;
  for (const [b0, b1] of bad) {
    if (b1 <= at) continue;
    if (b0 >= end) break;
    if (b0 > at) out.push([at, b0]);
    at = Math.max(at, b1);
  }
  if (at < end) out.push([at, end]);
  return out.filter(([a, b]) => b - a > 1);
}

/** Position of a local maximum between bins, from a parabola through three levels in dB. */
function refine(power, i) {
  const a = Math.log(power[i - 1] + 1e-30);
  const b = Math.log(power[i] + 1e-30);
  const c = Math.log(power[i + 1] + 1e-30);
  const d = a - 2 * b + c;
  return d < 0 ? i + (0.5 * (a - c)) / d : i;
}

/** The strongest true peak (higher than both neighbours) inside the search range. */
function strongestPeak(power, binsPerOrder) {
  const lo = Math.ceil(S.peak.searchLow * binsPerOrder);
  const hi = Math.floor(S.peak.searchHigh * binsPerOrder);
  let best = -1;
  for (let i = lo; i <= hi; i++) {
    if (power[i] > power[i - 1] && power[i] >= power[i + 1] && (best < 0 || power[i] > power[best])) best = i;
  }
  if (best < 0) return null;
  const near = [];
  for (const [a, b] of S.peak.nearby) {
    for (let i = Math.ceil(a * binsPerOrder); i <= b * binsPerOrder; i++) near.push(power[i]);
  }
  return {
    order: refine(power, best) / binsPerOrder,
    prominenceDb: 10 * Math.log10((power[best] + 1e-30) / (median(near) + 1e-30)),
  };
}

let shared = null;
function tools() {
  if (!shared) {
    const w = S.window;
    shared = { fft: makeFft(w.fftSize), win: hann(w.turns * w.samplesPerTurn) };
  }
  return shared;
}

/** Cut the good stretches into windows of 64 wheel turns and measure the vibration spectrum of each. */
function measureWindows(motion, gps, breaks, circumferenceM, hz) {
  const W = S.window;
  const rate = 2 * hz; // even grid, finer than the readings so interpolation errors stay out of the way
  const minWheelHz = W.minSpeedKmh / KMH / circumferenceM;
  // Remove everything the phone cannot really measure, and everything the angle grid cannot hold.
  const cutoffHz = Math.min(0.5 * hz, 0.45 * W.samplesPerTurn * minWheelHz);
  const reader = makeSincReader(cutoffHz / rate);
  const { fft, win } = tools();
  const len = W.turns * W.samplesPerTurn;
  const binsPerOrder = W.fftSize / W.samplesPerTurn;
  const keep = Math.ceil(S.peak.searchHigh * binsPerOrder) + 3;

  const windows = [];
  const lost = { slow: 0, changing: 0, moved: 0, fastForSensor: 0, motionGap: 0 }; // seconds
  let goodS = 0; let fastS = 0;

  for (const [a, b] of goodStretches(motion, gps, breaks, S.motion.maxFillGapS)) {
    goodS += b - a;
    const n = Math.floor((b - a) * rate);
    const i0 = Math.max(0, lastAtOrBefore(motion.t, a));
    const i1 = Math.min(motion.t.length, lastAtOrBefore(motion.t, b) + 2);
    if (i1 - i0 < 8 || n < 8) continue;
    const mt = motion.t.subarray(i0, i1);
    const parts = motion.axes.map((axis) => splitSlow(
      toEvenGrid(mt, axis.subarray(i0, i1), a, rate, n), (S.motion.gravitySmoothS * rate) / 2,
    ));
    const turnRate = motion.hasRotation ? motion.turn.map((axis) => splitSlow(
      toEvenGrid(mt, axis.subarray(i0, i1).map((v) => (v === v ? v : 0)), a, rate, n), (S.motion.gravitySmoothS * rate) / 2,
    ).slow) : null;

    // Speed and wheel angle on the same grid
    const speed = new Float64Array(n);
    const angle = new Float64Array(n);
    let g = Math.max(0, lastAtOrBefore(gps.t, a));
    for (let k = 0; k < n; k++) {
      const x = a + k / rate;
      while (g < gps.t.length - 2 && gps.t[g + 1] <= x) g++;
      const u = Math.min(1, Math.max(0, (x - gps.t[g]) / (gps.t[g + 1] - gps.t[g])));
      speed[k] = gps.v[g] + u * (gps.v[g + 1] - gps.v[g]);
      if (k) angle[k] = angle[k - 1] + (0.5 * (speed[k] + speed[k - 1])) / circumferenceM / rate;
      if (speed[k] * KMH > W.minSpeedKmh) fastS += 1 / rate;
    }

    const hop = W.turns * (1 - W.overlap);
    for (let from = 0; ; ) {
      const target = angle[from] + W.turns;
      if (angle[n - 1] < target) break;
      const to = lastAtOrBefore(angle, target) + 1;
      const next = Math.max(from + 1, lastAtOrBefore(angle, angle[from] + hop));

      let vMin = Infinity; let vMax = -Infinity; let vSum = 0;
      for (let k = from; k <= to && k < n; k++) {
        const v = speed[k];
        if (v < vMin) vMin = v;
        if (v > vMax) vMax = v;
        vSum += v;
      }
      const mean = vSum / (Math.min(to, n - 1) - from + 1);
      const half = (next - from) / rate;
      const w0 = a + from / rate;
      const w1 = a + to / rate;
      if (vMin * KMH < W.minSpeedKmh) {
        lost.slow += half;
      } else if ((vMax - vMin) * KMH >= W.maxSpeedChangeKmh) {
        lost.changing += half;
      } else {
        const m0 = lastAtOrBefore(motion.t, w0);
        const m1 = lastAtOrBefore(motion.t, w1);
        const localHz = (m1 - m0) / (w1 - w0);
        if (localHz < S.motion.minRateHz) {
          lost.motionGap += half;
        } else if (mean / circumferenceM >= W.maxWheelToSampleRate * localHz) {
          lost.fastForSensor += half;
        } else if (phoneMoved(parts, turnRate, from, Math.min(to, n - 1))) {
          lost.moved += half;
        } else {
          const power = new Float64Array(keep);
          for (const { fast } of parts) {
            const re = new Float64Array(W.fftSize);
            const im = new Float64Array(W.fftSize);
            let p = from;
            for (let k = 0; k < len; k++) {
              const want = angle[from] + k / W.samplesPerTurn;
              while (p < n - 2 && angle[p + 1] < want) p++;
              const u = (want - angle[p]) / (angle[p + 1] - angle[p]);
              re[k] = reader.read(fast, p + u) * win[k];
            }
            fft(re, im);
            for (let k = 0; k < keep; k++) power[k] += re[k] * re[k] + im[k] * im[k];
          }
          windows.push({ start: w0, end: w1, speed: mean, power, peak: strongestPeak(power, binsPerOrder) });
        }
      }
      from = next;
    }
  }
  return { windows, lost, goodS, fastS, binsPerOrder };
}

function phoneMoved(parts, turnRate, from, to) {
  if (turnRate) {
    for (let k = from; k <= to; k += 4) {
      if (Math.hypot(turnRate[0][k], turnRate[1][k], turnRate[2][k]) > S.moved.maxTurnRateDps) return true;
    }
  }
  const g0 = parts.map((p) => p.slow[from]);
  const n0 = Math.hypot(...g0) || 1;
  const limit = Math.cos((S.moved.maxTiltDeg * Math.PI) / 180);
  for (let k = from; k <= to; k += 8) {
    const g = [parts[0].slow[k], parts[1].slow[k], parts[2].slow[k]];
    const c = (g[0] * g0[0] + g[1] * g0[1] + g[2] * g0[2]) / (n0 * (Math.hypot(...g) || 1));
    if (c < limit) return true;
  }
  return false;
}

/** Time covered by overlapping windows, counted once. */
function coveredSeconds(windows) {
  let total = 0; let end = -Infinity;
  for (const w of [...windows].sort((x, y) => x.start - y.start)) {
    if (w.end <= end) continue;
    total += w.end - Math.max(w.start, end);
    end = w.end;
  }
  return total;
}

const gapBetween = (a, b) => Math.max(a, b) / Math.min(a, b) - 1;

/** Collect windows into steady speeds, longest first, each at least 10% from the ones already chosen. */
function groupBySpeed(windows, minGap) {
  const groups = [];
  let rest = [...windows].sort((a, b) => a.speed - b.speed);
  const width = 1 + 2 * S.match.speedGroupHalfWidth;
  for (;;) {
    let best = null;
    let hi = 0; let sum = 0;
    for (let lo = 0; lo < rest.length; lo++) {
      while (hi < rest.length && rest[hi].speed <= rest[lo].speed * width) sum += rest[hi++].speed;
      const count = hi - lo;
      const mean = sum / count;
      sum -= rest[lo].speed;
      if ((!best || count > best.count) && groups.every((g) => gapBetween(g.speed, mean) >= minGap)) best = { lo, hi, count, mean };
    }
    if (!best) break;
    const members = rest.slice(best.lo, best.hi);
    groups.push({ speed: best.mean, windows: members, seconds: coveredSeconds(members) });
    rest = rest.slice(0, best.lo).concat(rest.slice(best.hi));
  }
  return groups;
}

/**
 * Two steady speeds whose averages came out just under 10% apart can still hold enough windows that are 10% apart.
 * Drop the windows closest to the other speed, one at a time, and stop as soon as the averages are far enough apart.
 * This never relaxes the 10% rule: it uses less of the drive so that what is used obeys it.
 */
function separate(a, b, minGap, minS) {
  let [lo, hi] = a.speed < b.speed ? [a, b] : [b, a];
  const remake = (windows) => ({ windows, speed: windows.reduce((x, w) => x + w.speed, 0) / windows.length, seconds: coveredSeconds(windows) });
  const sorted = (g) => ({ ...g, windows: [...g.windows].sort((x, y) => x.speed - y.speed) });
  lo = sorted(lo); hi = sorted(hi);
  while (gapBetween(lo.speed, hi.speed) < minGap) {
    const cutHi = hi.seconds > lo.seconds;
    if (cutHi) hi = remake(hi.windows.slice(1)); else lo = remake(lo.windows.slice(0, -1));
    if (lo.seconds < minS || hi.seconds < minS) return null;
  }
  return [lo, hi];
}

function steadySpeeds(windows) {
  const minS = S.peak.minUsableS;
  const groups = groupBySpeed(windows, S.match.minSpeedGap);
  if (groups.filter((g) => g.seconds >= minS).length >= 2) return { groups, tooClose: false };
  const near = groupBySpeed(windows, 0.05).filter((g) => g.seconds >= minS);
  for (let i = 0; i < near.length; i++) {
    for (let j = i + 1; j < near.length; j++) {
      const pair = separate(near[i], near[j], S.match.minSpeedGap, minS);
      if (pair) return { groups: pair, tooClose: false };
    }
  }
  return { groups, tooClose: near.length >= 2 };
}

/** Does the peak stay at the same number of shakes per wheel turn while the speed wanders a little? */
function staysPut(windows, order) {
  const P = S.peak;
  const near = windows.filter((w) => w.peak && Math.abs(w.peak.order / order - 1) <= P.slopeReach);
  const n = near.length;
  if (n < 5) return true;
  const x = near.map((w) => Math.log(w.speed));
  const y = near.map((w) => Math.log(w.peak.order));
  const mx = x.reduce((a, b) => a + b) / n;
  const my = y.reduce((a, b) => a + b) / n;
  let sxx = 0; let sxy = 0; let syy = 0;
  for (let i = 0; i < n; i++) { sxx += (x[i] - mx) ** 2; sxy += (x[i] - mx) * (y[i] - my); syy += (y[i] - my) ** 2; }
  if (sxx < 1e-12) return true;
  const slope = sxy / sxx;
  const margin = P.slopeSigmas * Math.sqrt(Math.max(0, syy - slope * sxy) / (n - 2) / sxx);
  return slope + margin >= P.slopeRange[0] && slope - margin <= P.slopeRange[1];
}

function judgeGroup(group, binsPerOrder) {
  const P = S.peak;
  const power = new Float64Array(group.windows[0].power.length);
  for (const w of group.windows) for (let i = 0; i < power.length; i++) power[i] += w.power[i] / group.windows.length;
  const peak = strongestPeak(power, binsPerOrder);
  const seen = peak ? group.windows.filter((w) => w.peak && Math.abs(w.peak.order / peak.order - 1) <= P.windowTolerance).length : 0;
  const checks = {
    enoughTime: group.seconds >= P.minUsableS,
    atWheelSpeed: !!peak && Math.abs(peak.order - 1) <= P.maxOffset,
    standsOut: !!peak && peak.prominenceDb >= P.minProminenceDb,
    persistent: seen >= P.minWindowFraction * group.windows.length,
    staysPut: !!peak && staysPut(group.windows, peak.order),
  };
  return {
    speedKmh: group.speed * KMH,
    seconds: group.seconds,
    windows: group.windows.length,
    peakOrder: peak ? peak.order : null,
    prominenceDb: peak ? peak.prominenceDb : null,
    windowFraction: seen / group.windows.length,
    checks,
    clear: Object.values(checks).every(Boolean),
  };
}

/**
 * Analyse a recording. Returns measurements plus:
 *   enough  - whether there was enough good data at two speeds
 *   problems - why not, most important first
 *   match   - whether the two-speed rule passed
 */
export function analyse(recording) {
  const tyre = parseTyre(recording.tyre);
  if (!tyre.ok) throw new Error('This recording has no usable tyre size.');
  const motion = cleanMotion(recording.motion);
  const rate = measureRate(motion.t);
  const gps = cleanGps(recording.gps);
  const repeatFraction = repeatsAtSpeed(motion, gps);
  const slowSensor = repeatFraction > S.motion.maxRepeatFraction;
  const trueHz = slowSensor ? rate.hz * (1 - repeatFraction) : rate.hz;
  const durationS = motion.t.length ? motion.t[motion.t.length - 1] - motion.t[0] : 0;
  const breaks = recording.breaks || [];

  const out = {
    durationS,
    sampleRateHz: trueHz,
    unevenFraction: rate.unevenFraction,
    duplicates: motion.duplicates,
    repeatFraction,
    motionGaps: rate.gaps,
    gps: {
      fixes: gps.total, poor: gps.poor, noSpeed: gps.noSpeed, medianAccuracyM: gps.medianAccuracyM,
      longestGapS: gps.longestGapS, droppedS: gps.droppedS,
    },
    interruptions: breaks.length,
    lost: null, usableS: 0, groups: [], problems: [], enough: false, match: false, clearSpeeds: 0, agreement: null,
  };

  const rateOk = trueHz >= S.motion.minRateHz && rate.unevenFraction <= S.motion.maxUnevenFraction;
  if (motion.t.length < 100) { out.problems.push('noMotion'); return out; }
  if (!rateOk) { out.problems.push(trueHz < S.motion.minRateHz ? 'rateLow' : 'rateUneven'); return out; }
  if (gps.t.length < 5) { out.problems.push('noGps'); return out; }

  const { windows, lost, goodS, fastS, binsPerOrder } = measureWindows(motion, gps, breaks, tyre.circumferenceM, trueHz);
  out.lost = lost;
  out.usableS = coveredSeconds(windows);
  const minS = S.peak.minUsableS;
  const { groups, tooClose } = steadySpeeds(windows);
  out.groups = groups.filter((g) => g.seconds >= minS / 4).map((g) => judgeGroup(g, binsPerOrder));
  const full = out.groups.filter((g) => g.checks.enoughTime);
  out.enough = full.length >= 2;

  if (!out.enough) {
    const p = out.problems;
    const half = 2 * minS;
    if (lost.fastForSensor > minS / 2) p.push('tooFastForPhone');
    if (gps.poor > gps.total / 3) p.push('gpsPoor');
    else if (gps.droppedS > durationS * 0.15 || gps.noSpeed > gps.total / 3) p.push('gpsGaps');
    if (lost.moved > minS / 2) p.push('phoneMoved');
    if (breaks.length && durationS - goodS > minS / 2) p.push('interrupted');
    if (rate.gaps > 5 || lost.motionGap > minS / 2) p.push('motionGaps');
    if (durationS < half) p.push('short');
    else if (fastS < half && lost.slow > 0) p.push('slow');
    if (full.length === 1) {
      p.push(tooClose ? 'speedsTooClose' : 'oneSpeed');
    } else if (lost.changing > minS / 2 || fastS >= half) p.push('unsteady');
    if (!p.length) p.push('short');
    return out;
  }

  const clear = full.filter((g) => g.clear);
  out.clearSpeeds = clear.length;
  for (let i = 0; i < clear.length; i++) {
    for (let j = i + 1; j < clear.length; j++) {
      const a = clear[i].peakOrder; const b = clear[j].peakOrder;
      const d = Math.abs(a - b) / ((a + b) / 2);
      if (out.agreement === null || d < out.agreement) out.agreement = d;
      if (d <= S.match.maxPeakDisagreement && gapBetween(clear[i].speedKmh, clear[j].speedKmh) >= S.match.minSpeedGap) out.match = true;
    }
  }
  return out;
}

/** The spec's four results, first that applies. felt is the driver's answer. */
export function decide(analysis, felt) {
  if (!analysis.enough) return 'notEnough';
  if (felt === false) return 'noShake';
  if (felt !== true) return 'needAnswer';
  return analysis.match ? 'match' : 'noMatch';
}
