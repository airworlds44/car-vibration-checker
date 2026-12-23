// Small signal-processing helpers. No dependencies, no DOM.

/** In-place radix-2 FFT. re and im have a power-of-two length. */
export function makeFft(n) {
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = Math.sin((2 * Math.PI * i) / n);
  }
  const rev = new Uint32Array(n);
  const bits = Math.log2(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
    rev[i] = r;
  }
  return function fft(re, im) {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let size = 2; size <= n; size *= 2) {
      const half = size / 2;
      const step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0, w = 0; k < half; k++, w += step) {
          const a = start + k;
          const b = a + half;
          const xr = re[b] * cos[w] + im[b] * sin[w];
          const xi = im[b] * cos[w] - re[b] * sin[w];
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
        }
      }
    }
  };
}

export function hann(n) {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

export function median(values) {
  if (!values.length) return NaN;
  const a = Float64Array.from(values).sort();
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

/** Index of the last element <= x in a sorted array, or -1. */
export function lastAtOrBefore(sorted, x) {
  let lo = 0; let hi = sorted.length - 1; let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= x) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** Smooth cubic interpolation of unevenly timed samples onto an even grid. */
export function toEvenGrid(t, y, t0, rate, n) {
  const out = new Float64Array(n);
  const last = t.length - 1;
  let i = 0;
  for (let k = 0; k < n; k++) {
    const x = t0 + k / rate;
    while (i < last - 1 && t[i + 1] < x) i++;
    const h = t[i + 1] - t[i];
    const u = Math.min(1, Math.max(0, (x - t[i]) / h));
    const slope = (y[i + 1] - y[i]) / h;
    const before = i > 0 ? (y[i] - y[i - 1]) / (t[i] - t[i - 1]) : slope;
    const after = i + 2 <= last ? (y[i + 2] - y[i + 1]) / (t[i + 2] - t[i + 1]) : slope;
    const hb = i > 0 ? t[i] - t[i - 1] : h;
    const ha = i + 2 <= last ? t[i + 2] - t[i + 1] : h;
    const m0 = (before * h + slope * hb) / (h + hb);
    const m1 = (slope * ha + after * h) / (h + ha);
    const u2 = u * u; const u3 = u2 * u;
    out[k] = (2 * u3 - 3 * u2 + 1) * y[i] + (u3 - 2 * u2 + u) * h * m0
      + (-2 * u3 + 3 * u2) * y[i + 1] + (u3 - u2) * h * m1;
  }
  return out;
}

/** Remove the slow part (gravity and tilt) with a Hann-weighted moving average. Returns {fast, slow}. */
export function splitSlow(x, halfWidth) {
  const n = x.length;
  // Three passes of a running mean give a smooth, bell-shaped average at low cost.
  const w = Math.max(1, Math.round(halfWidth / 1.5));
  let cur = x;
  for (let pass = 0; pass < 3; pass++) {
    const sum = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + cur[i];
    const next = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const r = Math.min(w, i, n - 1 - i);
      next[i] = (sum[i + r + 1] - sum[i - r]) / (2 * r + 1);
    }
    cur = next;
  }
  const fast = new Float64Array(n);
  for (let i = 0; i < n; i++) fast[i] = x[i] - cur[i];
  return { fast, slow: cur };
}

/**
 * Low-pass filter and interpolator in one: a windowed sinc evaluated between grid points.
 * cutoff is a fraction of the grid rate (at most 0.5). Everything above it is removed,
 * so reading the signal at new points cannot fold it down into a false slow vibration.
 */
export function makeSincReader(cutoff, lobes = 12, phases = 256) {
  const half = Math.ceil(lobes / (2 * cutoff));
  const taps = 2 * half;
  const table = new Float64Array((phases + 1) * taps);
  for (let p = 0; p <= phases; p++) {
    let sum = 0;
    for (let j = 0; j < taps; j++) {
      const d = j - half + 1 - p / phases; // distance from the point being read
      const x = 2 * cutoff * d;
      const s = Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const u = d / half;
      const w = Math.abs(u) >= 1 ? 0 : 0.42 + 0.5 * Math.cos(Math.PI * u) + 0.08 * Math.cos(2 * Math.PI * u);
      table[p * taps + j] = s * w;
      sum += s * w;
    }
    for (let j = 0; j < taps; j++) table[p * taps + j] /= sum;
  }
  return {
    half,
    read(x, pos) {
      const i = Math.floor(pos);
      const p = Math.round((pos - i) * phases) * taps;
      let acc = 0;
      let at = i - half + 1;
      for (let j = 0; j < taps; j++, at++) {
        const v = at < 0 ? x[0] : at >= x.length ? x[x.length - 1] : x[at];
        acc += v * table[p + j];
      }
      return acc;
    },
  };
}
