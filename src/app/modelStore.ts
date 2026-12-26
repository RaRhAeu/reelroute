const DATABASE = 'reelroute';
const STORE = 'models';
const KEY = 'custom-car';

export interface StoredModel {
  name: string;
  blob: Blob;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = action(database.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
}

export async function saveCustomCar(model: StoredModel): Promise<void> {
  await run('readwrite', (store) => store.put(model, KEY));
}

export async function loadCustomCar(): Promise<StoredModel | null> {
  const stored = await run<StoredModel | undefined>('readonly', (store) => store.get(KEY));
  return stored ?? null;
}

export async function clearCustomCar(): Promise<void> {
  await run('readwrite', (store) => store.delete(KEY));
}
