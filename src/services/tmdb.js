const key = () => { try { return localStorage.getItem('noir-tmdb-key') || ''; } catch { return ''; } };
export const hasTmdb = () => Boolean(key());

export async function tmdb(path, params = {}) {
  const k = key(), token = k.startsWith('eyJ');
  const url = new URL(`https://api.themoviedb.org/3/${path}`);
  url.search = new URLSearchParams({ ...params, ...(!token && { api_key: k }) });
  const res = await fetch(url, { referrerPolicy: 'no-referrer', headers: token ? { Authorization: `Bearer ${k}` } : {} });
  if (!res.ok) throw new Error(`TMDB ${res.status}`);
  return res.json();
}

const year = d => Number((d || '').slice(0, 4)) || null;
const fail = () => ({ ok: false, status: 'error', provider: 'tmdb', results: [], movie: null, message: 'TMDB lookup failed. Check your key on the Backup page.' });

export async function tmdbSearch(query) {
  try {
    // "Title 2023" searches that year
    const [, name, y] = query.trim().match(/^(.+?)\s+((?:19|20)\d\d)$/) || [null, query.trim()];
    const data = await tmdb('search/movie', { query: name, ...(y && { year: y }) });
    const results = data.results.slice(0, 10).map(m => ({ externalId: `tmdb:${m.id}`, title: m.title, originalTitle: m.original_title,
      releaseYear: year(m.release_date), description: [year(m.release_date), m.overview?.slice(0, 90)].filter(Boolean).join(' · ') }));
    return { ok: true, status: results.length ? 'ok' : 'empty', provider: 'tmdb', results, message: results.length ? null : 'No film found.' };
  } catch { return fail(); }
}

export async function tmdbDetails(externalId) {
  try {
    const id = externalId.slice(5);
    const [en, ar] = await Promise.all([tmdb(`movie/${id}`, { append_to_response: 'credits' }), tmdb(`movie/${id}`, { language: 'ar-SA' })]);
    const regions = new Intl.DisplayNames(['ar'], { type: 'region' });
    return { ok: true, status: 'ok', provider: 'tmdb', movie: {
      title: en.title, originalTitle: en.original_title, releaseYear: year(en.release_date),
      overview: ar.overview || en.overview || '', posterUrl: null, backdropUrl: null,
      director: en.credits.crew.filter(c => c.job === 'Director').map(c => c.name).join(', '),
      cast: en.credits.cast.slice(0, 10).map(c => c.name), genres: ar.genres.map(g => g.name),
      country: en.production_countries.map(c => regions.of(c.iso_3166_1)).join('، '), runtimeMinutes: en.runtime || null,
      metadataSource: { provider: 'tmdb', externalId, posterAttribution: null,
        attributions: [{ source: 'TMDB', title: en.title, url: `https://www.themoviedb.org/movie/${id}` }] },
    } };
  } catch { return fail(); }
}
