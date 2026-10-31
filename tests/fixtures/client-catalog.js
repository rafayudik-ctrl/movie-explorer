import { genresToMask } from '../../src/domain/genres.js';
import { FLAG_LAYOUT } from '../../src/config/app.config.js';

const mask = (names) => genresToMask(names);

export function makeClientCatalog() {
  const titles = ['Amélie', 'The Comedy Club', 'Action Comedy One', 'Old Drama', 'Teen Space', 'Sequel II'];
  const count = titles.length;
  const columns = {
    count,
    ids: Uint32Array.from([1, 2, 3, 4, 5, 6]),
    votes: Uint32Array.from([10_000, 20_000, 30_000, 40_000, 50_000, 60_000]),
    genres: Uint32Array.from([
      mask(['Drama', 'Romance']),
      mask(['Comedy']),
      mask(['Action', 'Comedy']),
      mask(['Drama']),
      mask(['Sci-Fi']),
      mask(['Action']),
    ]),
    years: Uint16Array.from([2001, 2010, 2020, 1975, 2024, 1980]),
    ratings: Uint8Array.from([75, 60, 80, 65, 70, 75]),
    metascores: Uint8Array.from([80, 45, 90, 70, 65, 78]),
    flags: Uint8Array.from([
      FLAG_LAYOUT.ageGroupCodes.free << FLAG_LAYOUT.ageGroupShift,
      (FLAG_LAYOUT.ageGroupCodes.adult << FLAG_LAYOUT.ageGroupShift),
      FLAG_LAYOUT.sequelMask | (FLAG_LAYOUT.ageGroupCodes.adult << FLAG_LAYOUT.ageGroupShift),
      FLAG_LAYOUT.ageGroupCodes.free << FLAG_LAYOUT.ageGroupShift,
      FLAG_LAYOUT.ageGroupCodes.teen << FLAG_LAYOUT.ageGroupShift,
      FLAG_LAYOUT.sequelMask | (FLAG_LAYOUT.ageGroupCodes.teen << FLAG_LAYOUT.ageGroupShift),
    ]),
  };
  return { columns, titles };
}

export function makeLargeClientCatalog(count = 30_000) {
  const columns = {
    count,
    ids: new Uint32Array(count),
    votes: new Uint32Array(count),
    genres: new Uint32Array(count),
    years: new Uint16Array(count),
    ratings: new Uint8Array(count),
    metascores: new Uint8Array(count),
    flags: new Uint8Array(count),
  };
  const actionMask = mask(['Action']);
  const comedyMask = mask(['Comedy']);
  const titleLines = new Array(count);
  for (let index = 0; index < count; index += 1) {
    columns.ids[index] = index + 1;
    columns.votes[index] = 3_000 + index;
    columns.genres[index] = index % 7 === 0 ? comedyMask : actionMask;
    columns.years[index] = 1970 + (index % 55);
    columns.ratings[index] = 50 + (index % 50);
    columns.metascores[index] = index % 3 === 0 ? 0 : index % 100;
    columns.flags[index] = index % 9 === 0 ? FLAG_LAYOUT.sequelMask : 0;
    titleLines[index] = index % 2 === 0 ? `Café Movie ${index}` : `Drama Film ${index}`;
  }
  return { columns, titlesText: `${titleLines.join('\n')}\n` };
}
