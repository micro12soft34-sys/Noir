/**
 * NOIR — IndexedDB Adapter
 * Promise-based, transaction-safe IndexedDB access. No network or cloud storage.
 */

export const DB_NAME = 'noir_cinematic_archive';
export const DB_VERSION = 1;
export const STORE_NAME = 'films';
export const META_STORE = 'metadata';

let dbInstance = null;
let openingPromise = null;
let indexedDBOverride = null;

function getIndexedDB() {
  const factory = indexedDBOverride || globalThis.indexedDB;
  if (!factory) throw new Error('IndexedDB is not supported in this environment');
  return factory;
}

/** Test seam: inject an IndexedDB-compatible factory. */
export function setIndexedDBFactoryForTests(factory) {
  closeDatabase();
  indexedDBOverride = factory || null;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

function normalizeIDBError(error, operation) {
  const name = error?.name || 'Error';
  const message = error?.message || String(error || 'Unknown error');
  return new Error(`${operation} failed (${name}): ${message}`, { cause: error });
}

export function openDatabase() {
  if (dbInstance) return Promise.resolve(dbInstance);
  if (openingPromise) return openingPromise;

  let factory;
  try { factory = getIndexedDB(); }
  catch (error) { return Promise.reject(normalizeIDBError(error, 'Open database')); }

  openingPromise = new Promise((resolve, reject) => {
    let request;
    try { request = factory.open(DB_NAME, DB_VERSION); }
    catch (error) {
      openingPromise = null;
      reject(normalizeIDBError(error, 'Open database'));
      return;
    }

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const films = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        films.createIndex('title', 'title', { unique: false });
        films.createIndex('releaseYear', 'releaseYear', { unique: false });
        films.createIndex('status', 'status', { unique: false });
        films.createIndex('isFavorite', 'isFavorite', { unique: false });
        films.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'key' });
      }
    };
    request.onerror = () => {
      openingPromise = null;
      reject(normalizeIDBError(request.error, 'Open database'));
    };
    request.onblocked = () => {
      // Keep waiting: another tab may still be closing an older connection.
    };
    request.onsuccess = () => {
      dbInstance = request.result;
      dbInstance.onversionchange = () => {
        dbInstance?.close();
        dbInstance = null;
      };
      dbInstance.onclose = () => { dbInstance = null; };
      openingPromise = null;
      resolve(dbInstance);
    };
  });
  return openingPromise;
}

export function closeDatabase() {
  if (dbInstance) dbInstance.close();
  dbInstance = null;
  openingPromise = null;
}

async function runStoreTransaction(storeName, mode, operation, label) {
  const db = await openDatabase();
  let tx;
  try {
    tx = db.transaction(storeName, mode);
    const done = transactionDone(tx);
    const result = operation(tx.objectStore(storeName), tx);
    const value = await result;
    await done;
    return value;
  } catch (error) {
    try { tx?.abort(); } catch { /* already completed */ }
    throw normalizeIDBError(error, label);
  }
}

export async function getAllFilms() {
  return runStoreTransaction(STORE_NAME, 'readonly', store => requestResult(store.getAll()), 'Read films');
}

export async function getFilmById(id) {
  return runStoreTransaction(STORE_NAME, 'readonly', store => requestResult(store.get(id)), 'Read film');
}

export async function saveFilm(film) {
  if (!film || typeof film.id !== 'string' || !film.id) throw new Error('Cannot save a film without a stable id');
  const record = { ...film, updatedAt: new Date().toISOString() };
  await runStoreTransaction(STORE_NAME, 'readwrite', store => requestResult(store.put(record)), 'Save film');
  return record.id;
}

/** Atomic batch write: either every record is committed or none are. */
export async function saveFilmsBatch(films) {
  if (!Array.isArray(films)) throw new TypeError('Films batch must be an array');
  if (films.some(film => !film || typeof film.id !== 'string' || !film.id)) {
    throw new Error('Every film in a batch must have a stable id');
  }
  if (!films.length) return 0;
  const now = new Date().toISOString();
  await runStoreTransaction(STORE_NAME, 'readwrite', store => {
    for (const film of films) store.put({ ...film, updatedAt: film.updatedAt || now });
  }, 'Save films batch');
  return films.length;
}

export async function deleteFilm(id) {
  if (typeof id !== 'string' || !id) throw new TypeError('A valid film id is required');
  await runStoreTransaction(STORE_NAME, 'readwrite', store => requestResult(store.delete(id)), 'Delete film');
  return true;
}

export async function clearAllFilms() {
  await runStoreTransaction(STORE_NAME, 'readwrite', store => requestResult(store.clear()), 'Clear films');
}

export async function getFilmCount() {
  return runStoreTransaction(STORE_NAME, 'readonly', store => requestResult(store.count()), 'Count films');
}

export async function getMetadata(key) {
  const result = await runStoreTransaction(META_STORE, 'readonly', store => requestResult(store.get(key)), 'Read metadata');
  return result ? result.value : null;
}

export async function setMetadata(key, value) {
  await runStoreTransaction(META_STORE, 'readwrite', store => requestResult(store.put({
    key, value, updatedAt: new Date().toISOString()
  })), 'Write metadata');
}

export async function isDatabaseEmpty() {
  return (await getFilmCount()) === 0;
}
