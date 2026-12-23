/** Imagens geradas ficam no IndexedDB: não cabem nos 5 MB do localStorage. */
const STORE = "imagens";
/** Só nesta sessão, quando o IndexedDB está bloqueado ou sem espaço. */
const memory = new Map<string, Blob>();
let db: Promise<IDBDatabase> | null = null;

function open() {
  db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("assistente-ia", 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch((e) => {
    db = null;
    throw e;
  });
  return db;
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await open()).transaction(STORE, mode);
  const req = fn(tx.objectStore(STORE));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const saveImage = (id: string, blob: Blob): Promise<unknown> => run("readwrite", (s) => s.put(blob, id)).catch(() => memory.set(id, blob));
export const readImage = async (id: string) => memory.get(id) ?? run<Blob | undefined>("readonly", (s) => s.get(id));
export async function deleteImage(id: string) {
  memory.delete(id);
  await run("readwrite", (s) => s.delete(id)).catch(() => undefined);
}
