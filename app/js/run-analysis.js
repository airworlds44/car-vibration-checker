// Runs the analysis in a Web Worker so the screen never freezes. If the worker cannot start, runs it here instead.

let counter = 0;

const newWorker = () => (globalThis.SINGLE_FILE_WORKER // set only by the single-file build
  ? globalThis.SINGLE_FILE_WORKER()
  : new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }));

async function runHere(message) {
  const [{ analyse }, { makeDemo }] = await Promise.all([import('./analysis.js'), import('./demo.js')]);
  const rec = message.demo ? makeDemo(message.demo) : message.recording;
  return { analysis: analyse(rec), felt: rec.felt, tyre: rec.tyre, where: 'page' };
}

function runInWorker(message) {
  return new Promise((resolve, reject) => {
    const worker = newWorker();
    const id = ++counter;
    const end = (f, x) => { clearTimeout(timer); worker.terminate(); f(x); };
    const timer = setTimeout(() => end(reject, new Error('The worker did not answer.')), 120000);
    worker.onmessage = (e) => {
      if (e.data.id !== id) return;
      if (e.data.error) end(reject, new Error(e.data.error)); else end(resolve, { ...e.data, where: 'worker' });
    };
    worker.onerror = (e) => { e.preventDefault?.(); end(reject, new Error('The worker could not start.')); };
    worker.postMessage({ id, ...message });
  });
}

/** message: { recording } or { demo: name } */
export async function runAnalysis(message) {
  try { return await runInWorker(message); } catch { return runHere(message); }
}
