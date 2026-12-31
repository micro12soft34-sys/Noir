/** UI-side cache over libraryRepository. No persistence of its own. */
import { libraryRepository as repo } from '../data/libraryRepository.js';

export const store = { films: [] };
const listeners = new Set();
export const onChange = fn => listeners.add(fn);

export async function refresh() {
  store.films = (await repo.getAll()).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.title.localeCompare(b.title));
  // Ignore malformed journal/session items from foreign backups (storage is untouched).
  const objects = list => list.filter(x => x && typeof x === 'object');
  for (const film of store.films) {
    film.journal.entries = objects(film.journal.entries);
    film.watchSessions = objects(film.watchSessions);
  }
  listeners.forEach(fn => fn());
}
export const filmById = id => store.films.find(f => f.id === id);

// repo.save() is read-merge-write, so writes are serialised to avoid lost updates.
let queue = Promise.resolve();
function enqueue(task) {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
}

/**
 * patch: a partial record, or a function (currentFilm) => partial record,
 * evaluated inside the queue so array edits never use stale data.
 */
export function update(id, patch) {
  return enqueue(async () => {
    const current = await repo.getById(id);
    if (!current) throw new Error('This film no longer exists.');
    await repo.save({ ...(typeof patch === 'function' ? patch(current) : patch), id });
    await refresh();
  });
}
export function create(record) {
  return enqueue(async () => { const id = await repo.save(record); await refresh(); return id; });
}
export function remove(id) {
  return enqueue(async () => { await repo.delete(id); await refresh(); });
}
export const settled = () => queue;
export { repo };
