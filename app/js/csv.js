// One recording as one CSV file. Holds readings, speed, GPS accuracy and settings. Never a position, never a date.
import { parseTyre } from './tyre.js';

const FORMAT = 'car-vibration-checker';
const HEADER = 'kind,time_ms,accel_x,accel_y,accel_z,turn_a,turn_b,turn_g,speed_m_s,accuracy_m';
const num = (v) => (Number.isFinite(v) ? String(v) : '');

export function toCsv(rec) {
  const tyre = parseTyre(rec.tyre);
  const lines = [
    `format,${FORMAT},1`,
    `tyre,${tyre.ok ? tyre.label : ''}`,
    `unit,${rec.unit === 'mph' ? 'mph' : 'kmh'}`,
    `shake_felt,${rec.felt === true ? 'yes' : rec.felt === false ? 'no' : ''}`,
  ];
  for (const b of rec.breaks || []) lines.push(`break,${num(b.start)},${num(b.end)}`);
  lines.push(HEADER);
  const m = rec.motion;
  for (let i = 0; i < m.t.length; i++) {
    lines.push(`motion,${num(m.t[i])},${num(m.ax[i])},${num(m.ay[i])},${num(m.az[i])},${num(m.ra[i])},${num(m.rb[i])},${num(m.rg[i])},,`);
  }
  const g = rec.gps;
  for (let i = 0; i < g.t.length; i++) lines.push(`gps,${num(g.t[i])},,,,,,,${num(g.speed[i])},${num(g.acc[i])}`);
  return lines.join('\r\n') + '\r\n';
}

export class CsvError extends Error {}

export function fromCsv(text) {
  const src = String(text).replace(/^\uFEFF/, '');
  const lines = src.split(/\r\n|\n|\r/);
  const first = (lines[0] || '').replace(/"/g, '').trim();
  if (!first.startsWith('format')) throw new CsvError('This file was not saved by this app, so we cannot read it.');
  // Spreadsheets in some countries save with semicolons or tabs, and with a comma inside numbers.
  const sep = first[6];
  if (![',', ';', '\t'].includes(sep) || !first.includes(FORMAT)) throw new CsvError('This file was not saved by this app, so we cannot read it.');
  const value = (s) => {
    if (s === undefined || s === '') return NaN;
    return Number(sep === ',' ? s : s.replace(',', '.'));
  };
  const cols = { t: [], ax: [], ay: [], az: [], ra: [], rb: [], rg: [] };
  const gps = { t: [], speed: [], acc: [] };
  const breaks = [];
  let tyre = ''; let unit = 'kmh'; let felt = null; let bad = 0;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const c = (line.includes('"') ? line.replace(/"/g, '') : line).split(sep);
    switch (c[0]) {
      case 'motion': {
        const v = [1, 2, 3, 4].map((k) => value(c[k]));
        if (!v.every(Number.isFinite)) { bad++; break; }
        cols.t.push(v[0]); cols.ax.push(v[1]); cols.ay.push(v[2]); cols.az.push(v[3]);
        cols.ra.push(value(c[5])); cols.rb.push(value(c[6])); cols.rg.push(value(c[7]));
        break;
      }
      case 'gps': {
        const t = value(c[1]);
        if (!Number.isFinite(t)) { bad++; break; }
        gps.t.push(t); gps.speed.push(value(c[8])); gps.acc.push(value(c[9]));
        break;
      }
      case 'break': {
        const start = value(c[1]); const end = value(c[2]);
        if (Number.isFinite(start) && Number.isFinite(end)) breaks.push({ start, end });
        break;
      }
      case 'tyre': tyre = c[1] || ''; break;
      case 'unit': unit = c[1] === 'mph' ? 'mph' : 'kmh'; break;
      case 'shake_felt': felt = c[1] === 'yes' ? true : c[1] === 'no' ? false : null; break;
      default: break;
    }
  }
  if (!cols.t.length) throw new CsvError('This file has no movement readings in it.');
  if (bad > cols.t.length * 0.05) throw new CsvError('This file is damaged. Too many of its lines cannot be read.');
  const parsed = parseTyre(tyre);
  if (!parsed.ok) throw new CsvError('This file has no usable tyre size in it.');
  const f64 = (o) => Object.fromEntries(Object.entries(o).map(([k, x]) => [k, Float64Array.from(x)]));
  return { version: 1, source: 'csv', tyre: parsed.label, unit, felt, motion: f64(cols), gps: f64(gps), breaks };
}
