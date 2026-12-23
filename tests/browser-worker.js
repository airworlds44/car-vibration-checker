import { STAT_CASES, NOT_ENOUGH_CASES, makeCase } from './cases.js';
import { runOne } from './score.js';
const all = Object.fromEntries([...STAT_CASES, ...NOT_ENOUGH_CASES].map((c) => [c.id, c]));
self.onmessage = (e) => { const [id, i] = e.data; self.postMessage([id, i, runOne(all[id], i, makeCase)]); };
self.postMessage('ready');
