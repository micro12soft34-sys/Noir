/** Backup validation, duplicate detection and deterministic duplicate resolution. */
import { createMovieRecord, validateMovieRecord, isDuplicate, mergeRecords } from './schema.js';
import { generateId } from './idGenerator.js';
import { transformLegacyFilm } from '../data/legacyMigration.js';

export const BACKUP_FORMAT_VERSION = '1.0.0';
const STRATEGIES = new Set(['skip','replace','merge','keep_both']);

export function validateBackup(data) {
  const errors = [];
  const warnings = [];
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { valid: false, errors: ['Backup must be an object'], warnings };
  if (!Array.isArray(data.films)) return { valid: false, errors: ['Backup must contain a films array'], warnings };
  if (data.formatVersion && data.formatVersion !== BACKUP_FORMAT_VERSION) warnings.push(`Backup format version ${data.formatVersion} differs from current ${BACKUP_FORMAT_VERSION}`);

  // Backups exported by the original prototype: no formatVersion, no ids,
  // and `year`/`watched`/`favorite` field names.
  const isLegacyFilm = film => film && typeof film === 'object' && !Array.isArray(film)
    && film.id === undefined && film.isFavorite === undefined && film.status === undefined;
  const isLegacyBackup = !data.formatVersion && data.films.length > 0 && data.films.every(isLegacyFilm)
    && (data.schemaVersion === 1 || data.films.every(film => typeof film.watched === 'boolean'));
  let sourceFilms = data.films;
  if (isLegacyBackup) {
    sourceFilms = data.films.map((film, index) => {
      // A non-string title is left as is, so validation rejects the whole file.
      return typeof film.title === 'string' ? transformLegacyFilm(film, index) : film;
    });
    warnings.push('Converted a backup from the original NOIR prototype');
  }

  const seenIds = new Set();
  const normalizedFilms = [];
  sourceFilms.forEach((film, index) => {
    const validation = validateMovieRecord(film);
    if (!validation.valid) { errors.push(`Film at index ${index}: ${validation.errors.join(', ')}`); return; }
    if (seenIds.has(film.id)) { errors.push(`Duplicate film ID: ${film.id}`); return; }
    seenIds.add(film.id);
    normalizedFilms.push(createMovieRecord(film));
  });
  if (errors.length) return { valid: false, errors, warnings };
  return { valid: true, errors, warnings, normalized: { formatVersion: BACKUP_FORMAT_VERSION, exportedAt: data.exportedAt || new Date().toISOString(), films: normalizedFilms } };
}

export function detectDuplicates(existingFilms, incomingFilms) {
  const exact = [];
  const potential = [];
  for (const incoming of incomingFilms) {
    const sameId = existingFilms.find(existing => existing.id === incoming.id);
    if (sameId) { exact.push({ incoming, existing: sameId }); continue; }
    const sameTitle = existingFilms.find(existing => isDuplicate(existing, incoming));
    if (sameTitle) potential.push({ incoming, existing: sameTitle });
  }
  return { exact, potential };
}

export function resolveDuplicates(existingFilms, incomingFilms, strategy = 'skip') {
  if (!STRATEGIES.has(strategy)) throw new Error(`Unsupported duplicate strategy: ${strategy}`);
  const result = existingFilms.map(record => createMovieRecord(record));
  for (const incomingRaw of incomingFilms) {
    const incoming = createMovieRecord(incomingRaw);
    const indexById = result.findIndex(item => item.id === incoming.id);
    const indexByTitle = indexById >= 0 ? -1 : result.findIndex(item => isDuplicate(item, incoming));
    const duplicateIndex = indexById >= 0 ? indexById : indexByTitle;
    if (duplicateIndex < 0) { result.push(incoming); continue; }
    if (strategy === 'skip') continue;
    if (strategy === 'keep_both') { result.push({ ...incoming, id: generateId('film') }); continue; }
    const existing = result[duplicateIndex];
    if (strategy === 'replace') result[duplicateIndex] = { ...incoming, id: existing.id };
    if (strategy === 'merge') result[duplicateIndex] = { ...mergeRecords(incoming, existing), id: existing.id };
  }
  return result;
}

export function createBackup(films) {
  return { formatVersion: BACKUP_FORMAT_VERSION, exportedAt: new Date().toISOString(), app: 'NOIR - The Cinematic Universe', films: films.map(film => createMovieRecord(film)) };
}
export { isDuplicate };
