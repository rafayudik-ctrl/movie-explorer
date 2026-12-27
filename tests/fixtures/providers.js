/** Offline provider doubles with synthetic movie records only. */
export function createFixtureProviders() {
  const candidates = [
    { imdbId: 'tt0000010', title: 'Sample One', year: 2020, genres: ['Drama', 'Action'], rating: 8.0, votes: 30_000 },
    { imdbId: 'tt0000020', title: 'Sample Two', year: 2019, genres: ['Comedy'], rating: 7.0, votes: 12_000 },
    { imdbId: 'tt0000030', title: 'Hidden Sample', year: 2021, genres: ['Horror'], rating: 4.0, votes: 5_000 },
  ];
  const enrichment = {
    tt0000010: { tmdbId: 101, posterHash: '123456789012345678901234567', collectionId: 900, releases: [{ region: 'US', type: 4, date: '2020-01-01' }], overview: 'Uma sinopse de exemplo para o primeiro filme.' },
    tt0000020: { tmdbId: 102, posterHash: null, collectionId: null, releases: [{ region: 'BR', type: 5, date: '2019-01-01' }], overview: null },
    tt0000030: { tmdbId: 103, posterHash: null, collectionId: null, releases: [{ region: 'US', type: 4, date: '2021-01-01' }], overview: 'Sinopse do filme oculto.' },
  };
  const imdbStats = { calls: 1, attempts: 1, successes: 1, failures: 0, retries: 0 };
  const tmdbStats = { calls: 0, attempts: 0, successes: 0, failures: 0, retries: 0 };
  const omdbStats = { calls: 0, attempts: 0, successes: 0, failures: 0, retries: 0 };
  return {
    imdb: {
      stats: imdbStats,
      async getCandidates() { return candidates.map((movie) => ({ ...movie, genres: [...movie.genres] })); },
    },
    tmdb: {
      stats: tmdbStats,
      async getMostPopularImdbIds() { tmdbStats.calls += 1; tmdbStats.successes += 1; return ['tt0000020']; },
      async getMovieByImdbId(imdbId) {
        tmdbStats.calls += 1; tmdbStats.successes += 1;
        return enrichment[imdbId] ?? null;
      },
      async getCollection(id) {
        tmdbStats.calls += 1; tmdbStats.successes += 1;
        return id === 900 ? [{ tmdbId: 101, releaseDate: '2020-01-01' }] : [];
      },
    },
    omdb: {
      stats: omdbStats,
      dailyLimitReached: false,
      async getMovieByImdbId(imdbId) {
        omdbStats.calls += 1; omdbStats.successes += 1;
        return imdbId === 'tt0000010'
          ? { limited: false, metascore: 80, rated: 'R' }
          : imdbId === 'tt0000020'
            ? { limited: false, metascore: 70, rated: 'PG-13' }
            : { limited: false, metascore: 30, rated: 'Not Rated' };
      },
    },
  };
}
