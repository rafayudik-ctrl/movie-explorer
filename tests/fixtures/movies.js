/** Synthetic test records only; these are not real film catalog entries. */
export function movie(overrides = {}) {
  return {
    id: 123456,
    votes: 10_000,
    rating: 7.0,
    metascore: 70,
    ...overrides,
  };
}

export function catalogColumns(overrides = {}) {
  return {
    ids: new Uint32Array([0, 0xffff_ffff]),
    votes: new Uint32Array([0, 0xffff_ffff]),
    genres: new Uint32Array([0, 0xffff_ffff]),
    years: new Uint16Array([0, 0xffff]),
    ratings: new Uint8Array([0, 0xff]),
    metascores: new Uint8Array([0, 0xff]),
    flags: new Uint8Array([0, 0xff]),
    ...overrides,
  };
}
