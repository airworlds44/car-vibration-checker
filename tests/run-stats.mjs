// Runs every random case in parallel and prints a table. Usage: node tests/run-stats.mjs [runs] [start of a case id, or a group: match, noMatch, report]
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { STAT_CASES, NOT_ENOUGH_CASES, makeCase } from './cases.js';
import { runOne, summarise } from './score.js';

if (isMainThread) {
  const runs = Number(process.argv[2] || process.env.RUNS || 200);
  const only = process.argv[3] || '';
  const cases = [...STAT_CASES, ...NOT_ENOUGH_CASES].filter((c) => c.id.startsWith(only) || c.group === only);
  const jobs = [];
  for (const c of cases) for (let i = 0; i < runs; i++) jobs.push([c.id, i]);
  const results = Object.fromEntries(cases.map((c) => [c.id, []]));
  const started = Date.now();
  await Promise.all(Array.from({ length: availableParallelism() }, () => new Promise((ok, no) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: 1 });
    const next = () => { const j = jobs.pop(); if (j) w.postMessage(j); else { w.terminate(); ok(); } };
    w.on('message', ([id, i, r]) => { results[id][i] = r; next(); });
    w.on('error', no);
    next();
  })));
  console.log(`Node ${process.version}, ${runs} runs of each case, ${Math.round((Date.now() - started) / 1000)} s\n`);
  let failed = 0;
  for (const c of cases) {
    const s = summarise(c, results[c.id]);
    if (s.status === 'FAIL') failed++;
    console.log(`${s.status.padEnd(6)} ${s.text}`);
  }
  console.log(failed ? `\n${failed} case(s) FAILED` : '\nAll limits met');
  process.exitCode = failed ? 1 : 0;
} else {
  const all = Object.fromEntries([...STAT_CASES, ...NOT_ENOUGH_CASES].map((c) => [c.id, c]));
  parentPort.on('message', ([id, i]) => parentPort.postMessage([id, i, runOne(all[id], i, makeCase)]));
}
