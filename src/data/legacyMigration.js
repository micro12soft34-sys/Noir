/** Safe, repeatable migration from localStorage's noir_cinematic_archive_v1 key. */
import { createMovieRecord, validateMovieRecord } from '../core/schema.js';
import { saveFilmsBatch, getAllFilms, setMetadata, getMetadata } from './indexedDBAdapter.js';

export const LEGACY_KEY = 'noir_cinematic_archive_v1';
export const MIGRATION_FLAG = 'legacy_migration_completed';

function storage() { return globalThis.localStorage || null; }
function readLegacySource() {
  try {
    const store = storage();
    if (!store) return { available: false, raw: null, error: 'localStorage is unavailable' };
    return { available: true, raw: store.getItem(LEGACY_KEY), error: null };
  } catch (error) {
    return { available: false, raw: null, error: `Cannot access legacy localStorage: ${error.message}` };
  }
}
export function hasLegacyData() {
  const source = readLegacySource();
  return source.available && source.raw !== null;
}
export function readLegacyData() {
  const source = readLegacySource();
  if (!source.available || source.raw == null) return null;
  try {
    const parsed = JSON.parse(source.raw);
    return parsed && typeof parsed === 'object' && Array.isArray(parsed.films) ? parsed : null;
  } catch { return null; }
}

export function generateStableId(legacy, index = 0) {
  const title = String(legacy?.title || '').trim().toLocaleLowerCase();
  const year = legacy?.year ?? legacy?.releaseYear ?? 'unknown';
  const seed = `${title}\u0000${year}\u0000${index}`;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619);
  return `noir_film_legacy_${(hash >>> 0).toString(36)}_${index}`;
}

export function transformLegacyFilm(legacy, index = 0) {
  if (!legacy || typeof legacy !== 'object' || Array.isArray(legacy)) throw new TypeError('Legacy film must be an object');
  const known = new Set(['title','year','releaseYear','watched','isWatched','status','favorite','isFavorite','rating','userRating','notes','journal','watchSessions','id','createdAt','updatedAt','overview','posterUrl','backdropUrl','director','cast','genres','country','runtimeMinutes','originalTitle']);
  const unknown = {};
  for (const [key, value] of Object.entries(legacy)) if (!known.has(key)) unknown[key] = value;
  // Legacy-only keys are mapped explicitly below. Spreading them would let the old
  // `rating: 0` sentinel back in and keep stale copies of notes under _legacy.
  const { year, watched, isWatched, favorite, rating, notes, ...rest } = legacy;
  const oldYear = legacy.releaseYear ?? year ?? null;
  const oldRating = legacy.userRating ?? (Number(rating) === 0 ? null : rating ?? null);
  const record = createMovieRecord({
    ...rest,
    id: legacy.id && String(legacy.id).startsWith('noir_') ? legacy.id : generateStableId(legacy, index),
    title: legacy.title,
    releaseYear: oldYear,
    status: legacy.status || ((legacy.watched ?? legacy.isWatched) ? 'watched' : 'watchlist'),
    isFavorite: legacy.isFavorite ?? legacy.favorite ?? false,
    userRating: oldRating,
    journal: legacy.journal && typeof legacy.journal === 'object'
      ? legacy.journal : { notes: typeof legacy.notes === 'string' ? legacy.notes : '', entries: [] },
    watchSessions: Array.isArray(legacy.watchSessions) ? legacy.watchSessions : [],
    metadataSource: legacy.metadataSource || 'legacy_migration',
    _legacy: { ...(legacy._legacy || {}), ...unknown, ...(legacy.id ? { originalId: legacy.id } : {}), originalIndex: index, migratedFrom: LEGACY_KEY }
  });
  // Never lose a value the canonical schema cannot represent.
  if (oldYear != null && oldYear !== '' && record.releaseYear == null) record._legacy.originalYear = oldYear;
  if (oldRating != null && oldRating !== '' && record.userRating == null) record._legacy.originalRating = oldRating;
  return record;
}

export async function migrateLegacyStorage() {
  const flag = await getMetadata(MIGRATION_FLAG);
  if (flag?.completed) return { success: true, migrated: 0, errors: [], skipped: true, migrationInfo: flag };

  const source = readLegacySource();
  if (!source.available) return { success: false, migrated: 0, errors: [source.error] };
  if (source.raw === null) {
    const info = { completed: true, timestamp: new Date().toISOString(), reason: 'no_legacy_data' };
    await setMetadata(MIGRATION_FLAG, info);
    return { success: true, migrated: 0, errors: [], noLegacy: true };
  }

  let legacyData;
  try { legacyData = JSON.parse(source.raw); }
  catch { return { success: false, migrated: 0, errors: ['Legacy data contains invalid JSON'] }; }
  if (!legacyData || typeof legacyData !== 'object' || !Array.isArray(legacyData.films)) {
    return { success: false, migrated: 0, errors: ['Legacy data has an invalid structure'] };
  }

  const existing = await getAllFilms();
  const existingIds = new Set(existing.map(f => f.id));
  const transformed = [];
  const errors = [];
  const transformedIds = new Set();
  legacyData.films.forEach((film, index) => {
    try {
      const record = transformLegacyFilm(film, index);
      const validation = validateMovieRecord(record);
      if (!validation.valid) errors.push(`Film at index ${index}: ${validation.errors.join(', ')}`);
      else if (transformedIds.has(record.id)) errors.push(`Film at index ${index}: duplicate stable ID ${record.id}`);
      else {
        transformedIds.add(record.id);
        const alreadyStored = existing.find(item => item.id === record.id);
        if (alreadyStored && alreadyStored._legacy?.migratedFrom !== LEGACY_KEY) {
          errors.push(`Film at index ${index}: ID collision with an existing non-migrated record (${record.id})`);
        } else if (!existingIds.has(record.id)) transformed.push(record);
      }
    } catch (error) { errors.push(`Film at index ${index}: ${error.message}`); }
  });

  // Never mark migration complete when any source record could not be safely represented.
  if (errors.length) return { success: false, migrated: 0, errors, total: legacyData.films.length };

  try {
    const saved = await saveFilmsBatch(transformed);
    const after = await getAllFilms();
    const migratedIds = legacyData.films.map((film, index) => transformLegacyFilm(film, index).id);
    const verified = migratedIds.every(id => after.some(record => record.id === id));
    if (!verified) throw new Error('Post-migration verification failed; legacy data was retained');
    const info = { completed: true, timestamp: new Date().toISOString(), migratedCount: saved, sourceCount: legacyData.films.length, legacyKey: LEGACY_KEY };
    await setMetadata(MIGRATION_FLAG, info);
    return { success: true, migrated: saved, errors: [], total: legacyData.films.length, verified: true };
  } catch (error) {
    return { success: false, migrated: 0, errors: [error.message], total: legacyData.films.length };
  }
}

export async function getMigrationStatus() {
  const flag = await getMetadata(MIGRATION_FLAG);
  let hasLegacy = false;
  try { hasLegacy = hasLegacyData(); } catch { /* storage may be blocked */ }
  return { hasLegacyData: hasLegacy, migrationCompleted: Boolean(flag?.completed), databaseEmpty: (await getAllFilms()).length === 0, migrationInfo: flag };
}

/** Explicit opt-in utility only; migration never calls this automatically. */
export function clearLegacyData() {
  try { storage()?.removeItem(LEGACY_KEY); return true; }
  catch { return false; }
}
