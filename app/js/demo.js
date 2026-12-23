// Made-up drives for the demo. They go through exactly the same analysis as a real drive.

function randomSource(seed) {
  let s = seed;
  const u = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return (s + 0.5) / 4294967296; };
  return () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
}

export const DEMOS = {
  match: { name: 'A shake that follows the wheels', speeds: [95, 107], felt: true, wheel: 0.6 },
  noMatch: { name: 'A shake that does not follow the wheels', speeds: [95, 107], felt: true, fixedHz: 11.3 },
  notEnough: { name: 'A drive that was too short', speeds: [95, 107], felt: true, wheel: 0.6, hold: 35 },
};

export function makeDemo(kind) {
  const d = DEMOS[kind];
  const noise = randomSource(20 + kind.length);
  const hold = d.hold ?? 125;
  const hz = 60;
  const circumference = 1.93;
  const ramp = 20;
  const total = 2 * (ramp + hold);
  const [v1, v2] = d.speeds.map((k) => k / 3.6);
  const speedAt = (t) => {
    if (t < ramp) return v1 * (0.6 + (0.4 * t) / ramp);
    if (t < ramp + hold) return v1 + 0.15 * Math.sin(t / 9);
    if (t < 2 * ramp + hold) return v1 + ((v2 - v1) * (t - ramp - hold)) / ramp;
    return v2 + 0.15 * Math.sin(t / 11);
  };
  const m = { t: [], ax: [], ay: [], az: [], ra: [], rb: [], rg: [] };
  const g = { t: [], speed: [], acc: [] };
  let turns = 0; let last = 0; let road = 0;
  for (let k = 0; k < total * hz; k++) {
    const t = k / hz + 0.0008 * noise();
    turns += (speedAt(t) * (t - last)) / circumference;
    last = t;
    road = 0.5 * road + 0.12 * noise();
    const x = (d.wheel ?? 0) * Math.sin(2 * Math.PI * turns) + (d.fixedHz ? 0.6 * Math.sin(2 * Math.PI * d.fixedHz * t) : 0);
    m.t.push(t * 1000);
    m.ax.push(0.5 + 0.3 * x + road); m.ay.push(6.9 + 0.5 * x + 0.12 * noise()); m.az.push(6.9 + 0.8 * x + 0.15 * noise());
    m.ra.push(noise()); m.rb.push(noise()); m.rg.push(noise());
  }
  for (let t = 0; t < total; t++) { g.t.push(t * 1000); g.speed.push(speedAt(t) + 0.08 * noise()); g.acc.push(5 + Math.abs(noise())); }
  const f64 = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Float64Array.from(v)]));
  return { version: 1, source: 'demo', tyre: '205/55 R16', unit: 'kmh', felt: d.felt, breaks: [], motion: f64(m), gps: f64(g) };
}
