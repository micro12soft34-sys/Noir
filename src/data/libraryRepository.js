/** NOIR canonical repository — contract-compatible local persistence API. */
import { createMovieRecord, validateMovieRecord, cloneMovieRecord, SCHEMA_VERSION } from '../core/schema.js';
import { validateBackup, createBackup, detectDuplicates, resolveDuplicates } from '../core/backupValidator.js';
import {
  openDatabase, closeDatabase, getAllFilms, getFilmById, saveFilm, saveFilmsBatch,
  deleteFilm, clearAllFilms, getFilmCount, getMetadata, setMetadata
} from './indexedDBAdapter.js';
import { migrateLegacyStorage, getMigrationStatus } from './legacyMigration.js';

function assertValidRecord(record) {
  const validation = validateMovieRecord(record);
  if (!validation.valid) throw new Error(`Validation failed: ${validation.errors.join(', ')}`);
}
function mergePartial(existing, patch) {
  const merged = { ...existing, ...patch, id: existing.id };
  if (patch.journal) merged.journal = { ...existing.journal, ...patch.journal,
    entries: patch.journal.entries ?? existing.journal.entries };
  if (patch._legacy) merged._legacy = { ...existing._legacy, ...patch._legacy };
  if (patch.watchSessions === undefined) merged.watchSessions = existing.watchSessions;
  return createMovieRecord(merged);
}
async function parseBackupInput(input) {
  if (typeof input === 'string') return JSON.parse(input);
  if (input && typeof input.text === 'function') return JSON.parse(await input.text());
  return input;
}

let ready = false;
let initializationPromise = null;
let lastInitializationResult = null;

function assertReady(operation) {
  if (!ready) {
    const detail = lastInitializationResult?.errors?.length
      ? ` Last initialization error: ${lastInitializationResult.errors.join('; ')}`
      : '';
    throw new Error(`Library repository is not initialized; call initialize() and ensure migration succeeds before ${operation}.${detail}`);
  }
}

export const libraryRepository = {
  async initialize() {
    if (initializationPromise) return initializationPromise;

    // A failed attempt is not cached: callers can repair the cause and retry.
    initializationPromise = (async () => {
      ready = false;
      try {
        await openDatabase();
        const storedSchemaVersion = await getMetadata('schema_version');
        if (storedSchemaVersion && storedSchemaVersion !== SCHEMA_VERSION) {
          throw new Error(`Stored schema version ${storedSchemaVersion} requires an explicit migration to ${SCHEMA_VERSION}`);
        }
        if (!storedSchemaVersion) await setMetadata('schema_version', SCHEMA_VERSION);

        const migrationInfo = await migrateLegacyStorage();
        if (!migrationInfo.success) {
          throw new Error(`Legacy migration failed: ${(migrationInfo.errors || []).join('; ') || 'unknown migration error'}`);
        }

        lastInitializationResult = {
          success: true,
          migrated: migrationInfo.migrated || 0,
          errors: [],
          migrationInfo,
          schemaVersion: SCHEMA_VERSION
        };
        ready = true;
        return lastInitializationResult;
      } catch (error) {
        ready = false;
        lastInitializationResult = { success: false, migrated: 0, errors: [error.message] };
        // Drop a possibly half-initialized connection. Legacy source data is untouched.
        closeDatabase();
        return lastInitializationResult;
      } finally {
        initializationPromise = null;
      }
    })();
    return initializationPromise;
  },

  async getAll() {
    assertReady('reading films');
    try { return (await getAllFilms()).map(cloneMovieRecord); }
    catch (error) { throw new Error(`Failed to retrieve films: ${error.message}`, { cause: error }); }
  },

  async getById(id) {
    assertReady('reading a film');
    if (typeof id !== 'string' || !id.trim()) throw new Error('Invalid film ID');
    try { const film = await getFilmById(id); return film ? cloneMovieRecord(film) : null; }
    catch (error) { throw new Error(`Failed to retrieve film: ${error.message}`, { cause: error }); }
  },

  async save(movie) {
    assertReady('saving a film');
    if (!movie || typeof movie !== 'object' || Array.isArray(movie)) throw new Error('Invalid movie record');
    try {
      const existing = typeof movie.id === 'string' ? await getFilmById(movie.id) : null;
      const canonical = existing ? mergePartial(existing, movie) : createMovieRecord(movie);
      assertValidRecord(canonical);
      await saveFilm(canonical);
      return canonical.id;
    } catch (error) { throw new Error(`Failed to save film: ${error.message}`, { cause: error }); }
  },

  async delete(id) {
    assertReady('deleting a film');
    if (typeof id !== 'string' || !id.trim()) throw new Error('Invalid film ID');
    try {
      const existing = await getFilmById(id);
      if (!existing) return false;
      await deleteFilm(id);
      return true;
    } catch (error) { throw new Error(`Failed to delete film: ${error.message}`, { cause: error }); }
  },

  async exportBackup() {
    assertReady('exporting a backup');
    try { return createBackup(await getAllFilms()); }
    catch (error) { throw new Error(`Failed to export backup: ${error.message}`, { cause: error }); }
  },

  async importBackup(fileOrData, options = {}) {
    const baseResult = { success: false, imported: 0, skipped: 0, errors: [], warnings: [] };
    try {
      assertReady('importing a backup');
      const duplicateStrategy = options.duplicateStrategy || 'skip';
      const dryRun = Boolean(options.dryRun);
      if (!['skip','replace','merge','keep_both'].includes(duplicateStrategy)) throw new Error(`Unsupported duplicate strategy: ${duplicateStrategy}`);
      const data = await parseBackupInput(fileOrData);
      const validation = validateBackup(data);
      if (!validation.valid) return { ...baseResult, errors: validation.errors, warnings: validation.warnings };
      const incoming = validation.normalized.films;
      const existing = await getAllFilms();
      const duplicates = detectDuplicates(existing, incoming);
      const finalRecords = resolveDuplicates(existing, incoming, duplicateStrategy);
      const existingById = new Map(existing.map(record => [record.id, record]));
      const changed = finalRecords.filter(record => {
        const prior = existingById.get(record.id);
        return !prior || JSON.stringify(prior) !== JSON.stringify(record);
      });
      const skipped = duplicateStrategy === 'skip' ? duplicates.exact.length + duplicates.potential.length : 0;
      if (dryRun) return { ...baseResult, success: true, warnings: validation.warnings,
        skipped, dryRun: true, wouldImport: changed.length,
        duplicates: { exact: duplicates.exact.length, potential: duplicates.potential.length } };

      await saveFilmsBatch(changed);
      return { success: true, imported: changed.length, skipped, errors: [], warnings: validation.warnings,
        duplicates: { exact: duplicates.exact.length, potential: duplicates.potential.length } };
    } catch (error) {
      return { ...baseResult, errors: [error.message] };
    }
  },

  async migrateLegacyStorage() {
    assertReady('running legacy migration');
    const result = await migrateLegacyStorage();
    if (!result.success) {
      ready = false;
      lastInitializationResult = { success: false, migrated: 0, errors: result.errors || ['Legacy migration failed'] };
      throw new Error(lastInitializationResult.errors.join('; '));
    }
    return result;
  },
  async getMigrationStatus() { assertReady('reading migration status'); return getMigrationStatus(); },
  async isReady() { return ready; },
  async getCount() { assertReady('counting films'); return getFilmCount(); },
  async clearAll() { assertReady('clearing films'); await clearAllFilms(); return true; },
  close() {
    ready = false;
    initializationPromise = null;
    lastInitializationResult = null;
    closeDatabase();
  }
};
export default libraryRepository;
