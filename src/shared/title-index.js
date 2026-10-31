import { normalizeSearchText } from '../utils/search-normalize.js';

/** Build two flat strings and offsets arrays; no per-title strings are retained. */
export function buildTitleIndex(titlesText, expectedCount) {
  if (typeof titlesText !== 'string') throw new TypeError('titles.txt must be decoded UTF-8 text.');
  if (titlesText.length > 0xffff_ffff) throw new RangeError('titles.txt exceeds the u32 offset range.');
  if (!Number.isInteger(expectedCount) || expectedCount < 0) {
    throw new RangeError('Expected title count must be a non-negative integer.');
  }

  const titleOffsets = new Uint32Array(expectedCount + 1);
  if (expectedCount === 0) {
    if (titlesText.length !== 0) throw new RangeError('titles.txt must be empty when catalog count is zero.');
    return Object.freeze({
      titlesText,
      titleOffsets,
      normalizedTitles: '',
      normalizedTitleOffsets: new Uint32Array(1),
    });
  }

  let lineCount = titlesText.length === 0 ? 0 : 1;
  for (let cursor = 0; cursor < titlesText.length; cursor += 1) {
    if (titlesText.charCodeAt(cursor) === 10 && cursor < titlesText.length - 1) lineCount += 1;
  }
  if (lineCount !== expectedCount) {
    throw new RangeError(`titles.txt contains ${lineCount} records; expected ${expectedCount}.`);
  }

  let record = 1;
  titleOffsets[0] = 0;
  for (let cursor = 0; cursor < titlesText.length && record < expectedCount; cursor += 1) {
    if (titlesText.charCodeAt(cursor) === 10) titleOffsets[record++] = cursor + 1;
  }
  titleOffsets[expectedCount] = titlesText.length;

  const normalizedTitleOffsets = new Uint32Array(expectedCount + 1);
  let normalizedTitles = '';
  for (let index = 0; index < expectedCount; index += 1) {
    const lineStart = titleOffsets[index];
    let lineEnd = titleOffsets[index + 1];
    if (lineEnd > lineStart && titlesText.charCodeAt(lineEnd - 1) === 10) lineEnd -= 1;
    if (lineEnd > lineStart && titlesText.charCodeAt(lineEnd - 1) === 13) lineEnd -= 1;
    normalizedTitleOffsets[index] = normalizedTitles.length;
    normalizedTitles += `${normalizeSearchText(titlesText.slice(lineStart, lineEnd))}\n`;
  }
  normalizedTitleOffsets[expectedCount] = normalizedTitles.length;
  return Object.freeze({ titlesText, titleOffsets, normalizedTitles, normalizedTitleOffsets });
}

export function getTitleRange(titleIndex, range) {
  const count = titleIndex.titleOffsets.length - 1;
  const start = Math.max(0, Math.min(count, range?.start ?? 0));
  const end = Math.max(start, Math.min(count, range?.end ?? count));
  const titles = new Array(end - start);
  for (let index = start; index < end; index += 1) {
    const lineStart = titleIndex.titleOffsets[index];
    let lineEnd = titleIndex.titleOffsets[index + 1];
    if (lineEnd > lineStart && titleIndex.titlesText.charCodeAt(lineEnd - 1) === 10) lineEnd -= 1;
    if (lineEnd > lineStart && titleIndex.titlesText.charCodeAt(lineEnd - 1) === 13) lineEnd -= 1;
    titles[index - start] = titleIndex.titlesText.slice(lineStart, lineEnd);
  }
  return titles;
}
