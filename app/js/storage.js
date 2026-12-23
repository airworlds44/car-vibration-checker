// Saving on this device only. A drive is written in small pieces while it happens,
// so a crash or a flat battery loses a few seconds at most.

const DB = 'car-vibration-checker';
const PREFS = 'car-vibration-checker';
const MOTION = ['t', 'ax', 'ay', 'az', 'ra', 'rb', 'rg'];
const GPS = ['t', 'speed', 'acc'];

let opening = null;
function open() {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) { reject(new Error('no storage')); return; }
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('drives', { keyPath: 'id' });
        req.result.createObjectStore('pieces', { keyPath: ['id', 'seq'] });
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); opening = null; };
        db.onclose = () => { opening = null; };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('blocked'));
    });
    opening.catch(() => { opening = null; });
  }
  return opening;
}

async function run(stores, mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('aborted'));
    work(tx, (r) => { result = r; });
  });
}
const span = (id) => IDBKeyRange.bound([id, 0], [id, Infinity]);

const remove = (tx, id) => { tx.objectStore('drives').delete(id); tx.objectStore('pieces').delete(span(id)); };
const removeWhere = (tx, test) => {
  const req = tx.objectStore('drives').getAll();
  req.onsuccess = () => { for (const d of req.result) if (test(d)) remove(tx, d.id); };
};

/** Called when the parked check starts. An earlier drive stays until the new one really begins. */
export const createDrive = (drive) => run(['drives', 'pieces'], 'readwrite', (tx) => {
  removeWhere(tx, (d) => d.status === 'checking' && d.id !== drive.id);
  tx.objectStore('drives').put(drive);
});

/** The drive has begun. Only one is kept, so older ones are removed now. */
export const beginDrive = (drive) => run(['drives', 'pieces'], 'readwrite', (tx) => {
  removeWhere(tx, (d) => d.id !== drive.id);
  tx.objectStore('drives').put(drive);
});

export const deleteDrive = (id) => run(['drives', 'pieces'], 'readwrite', (tx) => remove(tx, id));

export const updateDrive = (drive) => run(['drives'], 'readwrite', (tx) => { tx.objectStore('drives').put(drive); });

export const addPiece = (drive, seq, motion, gps) => run(['drives', 'pieces'], 'readwrite', (tx) => {
  tx.objectStore('pieces').put({ id: drive.id, seq, motion, gps });
  tx.objectStore('drives').put(drive);
});

export const latestDrive = () => run(['drives'], 'readonly', (tx, done) => {
  const req = tx.objectStore('drives').getAll();
  req.onsuccess = () => done(req.result.filter((d) => d.status !== 'checking').sort((a, b) => b.id - a.id)[0] || null);
});

/** Put the pieces of a drive back together. */
export async function loadRecording(drive) {
  const pieces = await run(['pieces'], 'readonly', (tx, done) => {
    const req = tx.objectStore('pieces').getAll(span(drive.id));
    req.onsuccess = () => done(req.result.sort((a, b) => a.seq - b.seq));
  });
  const join = (part, keys) => Object.fromEntries(keys.map((k) => {
    const out = new Float64Array(pieces.reduce((n, p) => n + p[part][k].length, 0));
    let at = 0;
    for (const p of pieces) { out.set(p[part][k], at); at += p[part][k].length; }
    return [k, out];
  }));
  return {
    version: 1, source: 'sensor', tyre: drive.tyre, unit: drive.unit, felt: drive.felt, breaks: drive.breaks || [],
    motion: join('motion', MOTION), gps: join('gps', GPS),
  };
}

/** Everything this app has saved: recordings, answers, tyre size. */
export async function deleteAll() {
  try { localStorage.removeItem(PREFS); } catch { /* storage switched off */ }
  await deleteDrives();
}

export const deleteDrives = () => run(['drives', 'pieces'], 'readwrite', (tx) => {
  tx.objectStore('drives').clear();
  tx.objectStore('pieces').clear();
});

export function loadPrefs() {
  try { return JSON.parse(localStorage.getItem(PREFS)) || {}; } catch { return {}; }
}
export function savePrefs(prefs) {
  try { localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch { /* storage switched off */ }
}
