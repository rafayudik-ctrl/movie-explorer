import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BORDER_CODES, CATALOG_BINARY, FLAG_LAYOUT, GENRE_NAMES } from '../src/config/app.config.js';
import { decode } from '../src/shared/catalog-format.js';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = path.resolve(SCRIPT_DIR, '..');
const DATA_DIR = path.join(PROJECT_DIR, 'public', 'data');
const HASH_PATTERN = /^[a-f0-9]{64}$/;

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function assertSafeAssetName(name, label, extension) {
  if (typeof name !== 'string' || path.basename(name) !== name) {
    throw new Error(`manifest.files.${label} must be a plain file name.`);
  }
  const pattern = new RegExp(`^${label}\\.(${HASH_PATTERN.source.slice(1, -1)})\\.${extension}$`);
  const match = pattern.exec(name);
  if (!match || !HASH_PATTERN.test(match[1])) {
    throw new Error(`Invalid content-addressed file name for ${label}: ${String(name)}.`);
  }
  return match[1];
}

function countTitleLines(text) {
  if (text.length === 0) return 0;
  if (text.includes('\r')) throw new Error('titles file must use LF line endings only.');
  const withoutFinalLineFeed = text.endsWith('\n') ? text.slice(0, -1) : text;
  return withoutFinalLineFeed.split('\n').length;
}

function validatePosters(bytes, count) {
  const recordBytes = CATALOG_BINARY.posterRecordBytes;
  if (bytes.byteLength !== count * recordBytes) {
    throw new Error(`posters file has ${bytes.byteLength} bytes; expected ${count * recordBytes}.`);
  }

  for (let offset = 0; offset < bytes.length; offset += recordBytes) {
    const record = bytes.subarray(offset, offset + recordBytes);
    const allZero = record.every((byte) => byte === 0);
    if (allZero) continue;

    for (const byte of record) {
      if (byte < 0x20 || byte > 0x7e) {
        throw new Error(`Poster record at byte ${offset} contains non-printable ASCII.`);
      }
    }
    let used = record.length;
    while (used > 0 && record[used - 1] === 0) used -= 1;
    const value = String.fromCharCode(...record.subarray(0, used));
    if (!/^[A-Za-z0-9_-]{1,27}$/.test(value) || value.includes('/') || value.toLowerCase().includes('.jpg')) {
      throw new Error(`Poster record at byte ${offset} must be a zero-padded ASCII hash of at most 27 bytes without slash or ".jpg".`);
    }
  }
}

async function main() {
  const manifest = JSON.parse(await readFile(path.join(DATA_DIR, 'manifest.json'), 'utf8'));
  if (manifest.formatVersion !== CATALOG_BINARY.formatVersion) {
    throw new Error(`Manifest formatVersion must be ${CATALOG_BINARY.formatVersion}.`);
  }
  if (!Number.isInteger(manifest.count) || manifest.count < 0) {
    throw new Error('manifest.count must be a non-negative integer.');
  }
  if (
    typeof manifest.generatedAt !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T.+Z$/.test(manifest.generatedAt)
    || !Number.isFinite(Date.parse(manifest.generatedAt))
  ) {
    throw new Error('manifest.generatedAt must be an ISO-8601 UTC date/time.');
  }
  if (!Array.isArray(manifest.genres) || manifest.genres.length > 32) {
    throw new Error('manifest.genres must be an array containing no more than 32 names.');
  }
  if (JSON.stringify(manifest.genres) !== JSON.stringify(GENRE_NAMES)) {
    throw new Error('manifest.genres must match the configured stable genre bit order.');
  }
  const expectedAssignments = {
    genreBits: GENRE_NAMES,
    flags: {
      border: {
        none: BORDER_CODES.none,
        'white-gray': BORDER_CODES.whiteGray,
        purple: BORDER_CODES.purple,
        golden: BORDER_CODES.golden,
      },
      sequelBit: Math.log2(FLAG_LAYOUT.sequelMask),
      popularBit: Math.log2(FLAG_LAYOUT.popularMask),
      ageGroupShift: FLAG_LAYOUT.ageGroupShift,
      ageGroups: FLAG_LAYOUT.ageGroupCodes,
    },
  };
  if (JSON.stringify(manifest.assignments) !== JSON.stringify(expectedAssignments)) {
    throw new Error('manifest.assignments does not match the configured genre and flag encodings.');
  }
  if (!manifest.files || typeof manifest.files !== 'object') {
    throw new Error('manifest.files is missing.');
  }

  const catalogHash = assertSafeAssetName(manifest.files.catalog, 'catalog', 'bin');
  const titlesHash = assertSafeAssetName(manifest.files.titles, 'titles', 'txt');
  const postersHash = assertSafeAssetName(manifest.files.posters, 'posters', 'bin');
  const [catalogBytes, titlesBytes, postersBytes] = await Promise.all([
    readFile(path.join(DATA_DIR, manifest.files.catalog)),
    readFile(path.join(DATA_DIR, manifest.files.titles)),
    readFile(path.join(DATA_DIR, manifest.files.posters)),
  ]);

  for (const [label, bytes, expectedHash] of [
    ['catalog', catalogBytes, catalogHash],
    ['titles', titlesBytes, titlesHash],
    ['posters', postersBytes, postersHash],
  ]) {
    const actualHash = sha256(bytes);
    if (actualHash !== expectedHash) {
      throw new Error(`${label} SHA-256 mismatch: expected ${expectedHash}, received ${actualHash}.`);
    }
  }

  const catalog = decode(catalogBytes);
  if (catalog.count !== manifest.count) {
    throw new Error(`Catalog count ${catalog.count} does not match manifest count ${manifest.count}.`);
  }

  const titlesText = new TextDecoder('utf-8', { fatal: true }).decode(titlesBytes);
  if (countTitleLines(titlesText) !== manifest.count) {
    throw new Error('titles line count does not match manifest count.');
  }
  validatePosters(postersBytes, manifest.count);

  const contentHash = createHash('sha256');
  for (const [label, bytes] of [
    ['catalog', catalogBytes],
    ['titles', titlesBytes],
    ['posters', postersBytes],
  ]) {
    contentHash.update(`${label}\0`);
    contentHash.update(bytes);
  }
  const actualVersion = contentHash.digest('hex');
  if (manifest.version !== actualVersion) {
    throw new Error(`Manifest version mismatch: expected ${manifest.version}, received ${actualVersion}.`);
  }

  console.log(`Data validation passed: ${manifest.count} records, format v${manifest.formatVersion}.`);
}

main().catch((error) => {
  console.error(`Data validation failed: ${error.message}`);
  process.exitCode = 1;
});
