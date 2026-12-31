/**
 * NOIR — Stable ID Generator
 * Generates unique, stable string IDs for films, journal entries, and sessions.
 * Uses crypto.randomUUID() when available, falls back to timestamp + random.
 */

const ID_PREFIX = 'noir';

/**
 * Generate a unique ID with optional prefix
 * @param {string} [entity='film'] - Entity type (film, journal, session)
 * @returns {string} Unique ID string
 */
export function generateId(entity = 'film') {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).substring(2, 10);

  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${ID_PREFIX}_${entity}_${crypto.randomUUID()}`;
  }

  return `${ID_PREFIX}_${entity}_${timestamp}_${random}`;
}

/**
 * Validate a non-empty stable string identifier
 * @param {string} id - ID to validate
 * @returns {boolean}
 */
export function isValidId(id) {
  return typeof id === 'string' && id.trim().length > 0 && id.length <= 256;
}

/**
 * Extract entity type from ID
 * @param {string} id - NOIR ID
 * @returns {string|null} Entity type or null
 */
export function getEntityType(id) {
  if (!isValidId(id)) return null;
  const parts = id.split('_');
  return parts[1] || null;
}
