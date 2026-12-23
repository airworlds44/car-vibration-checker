import { analyse } from './analysis.js';
import { makeDemo } from './demo.js';

self.onmessage = (e) => {
  const { id, recording, demo } = e.data;
  try {
    const rec = demo ? makeDemo(demo) : recording;
    self.postMessage({ id, analysis: analyse(rec), felt: rec.felt, tyre: rec.tyre });
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
