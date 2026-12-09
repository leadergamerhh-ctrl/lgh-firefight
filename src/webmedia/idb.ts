/**
 * The web edition's cache: analysis results and frame indexes kept in this browser's IndexedDB, keyed by recording,
 * so reopening a project doesn't re-read hours of video. Nothing here is ever sent anywhere. Every call tolerates
 * storage being blocked (private windows): the app then just keeps results for the session.
 */
const DB = "lgh-firefight";
const STORE = "cache";

let dbp: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  dbp ??= new Promise((resolve) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbp;
}

function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return db().then(
    (d) =>
      new Promise<T | undefined>((resolve) => {
        if (!d) return resolve(undefined);
        try {
          const t = d.transaction(STORE, mode);
          const r = f(t.objectStore(STORE));
          t.oncomplete = () => resolve(r ? r.result : undefined);
          t.onerror = () => resolve(undefined);
          t.onabort = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
      }),
  );
}

export const idbGet = <T>(k: string) => tx<T>("readonly", (s) => s.get(k) as IDBRequest<T>);
export const idbPut = (k: string, v: unknown) => tx("readwrite", (s) => void s.put(v, k)).then(() => undefined);
export const idbKeys = () => tx<IDBValidKey[]>("readonly", (s) => s.getAllKeys()).then((k) => (k ?? []).map(String));
export const idbDelete = (k: string) => tx("readwrite", (s) => void s.delete(k)).then(() => undefined);
