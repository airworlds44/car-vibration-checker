// Shared by the Node runner and the browser test page.
import { makeDrive } from './synth.js';
import { analyse, decide } from '../app/js/analysis.js';

export function runOne(c, i, makeCase) {
  const { seed, opts } = makeCase(c, i);
  const { recording } = makeDrive(seed, opts);
  const a = analyse(recording);
  return { seed, result: decide(a, true), match: a.match && a.enough, enough: a.enough, problems: a.problems, clear: a.clearSpeeds };
}

const pct = (k, n) => `${((100 * k) / n).toFixed(1)}%`;
export function summarise(c, rows) {
  const n = rows.length;
  const matched = rows.filter((r) => r.result === 'match').length;
  const notEnough = rows.filter((r) => r.result === 'notEnough').length;
  if (c.expect) {
    const reason = rows.filter((r) => r.problems.some((p) => c.expect.includes(p))).length;
    return { status: notEnough === n ? 'ok' : 'FAIL', matched, notEnough, n,
      text: `${c.title}: "Not enough good data" ${notEnough}/${n}, with the expected reason ${reason}/${n}` };
  }
  const ok = c.group === 'match' ? matched / n >= c.limit : c.group === 'noMatch' ? matched / n <= c.limit : true;
  const want = c.group === 'match' ? 'at least 95%' : c.group === 'noMatch' ? 'at most 1%' : 'no limit set, measured only';
  return { status: c.group === 'report' ? 'info' : ok ? 'ok' : 'FAIL', matched, notEnough, n,
    text: `${c.title}: matched ${matched}/${n} (${pct(matched, n)}; ${want}), not enough data ${notEnough}/${n}` };
}
