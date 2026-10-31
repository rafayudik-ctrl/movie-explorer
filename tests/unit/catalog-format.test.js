import test from 'node:test';
import assert from 'node:assert/strict';
import { CATALOG_BINARY } from '../../src/config/app.config.js';
import { decode, encode } from '../../src/shared/catalog-format.js';
import { catalogColumns } from '../fixtures/movies.js';

test('codec round-trips integer extremes in every column', () => {
  const original = catalogColumns();
  const encoded = encode(original);
  const decoded = decode(encoded);

  assert.equal(decoded.formatVersion, CATALOG_BINARY.formatVersion);
  assert.equal(decoded.count, 2);
  for (const key of Object.keys(original)) {
    assert.deepEqual([...decoded[key]], [...original[key]]);
  }
});

test('decode returns zero-copy views over the source buffer', () => {
  const encoded = encode(catalogColumns());
  const decoded = decode(encoded);
  assert.equal(decoded.ids.buffer, encoded.buffer);
  assert.equal(decoded.flags.buffer, encoded.buffer);
  decoded.ids[0] = 42;
  assert.equal(new DataView(encoded.buffer).getUint32(decoded.offsets.ids, true), 42);
});

test('codec supports an empty catalog', () => {
  const empty = {
    ids: [], votes: [], genres: [], years: [], ratings: [], metascores: [], flags: [],
  };
  const decoded = decode(encode(empty));
  assert.equal(decoded.count, 0);
  assert.equal(decoded.byteLength, CATALOG_BINARY.headerBytes);
});

test('decode rejects an invalid magic value', () => {
  const encoded = encode(catalogColumns());
  encoded[0] = 0;
  assert.throws(() => decode(encoded), /magic/i);
});

test('decode rejects an unsupported version', () => {
  const encoded = encode(catalogColumns());
  new DataView(encoded.buffer).setUint16(CATALOG_BINARY.headerOffsets.formatVersion, 99, true);
  assert.throws(() => decode(encoded), /Unsupported catalog formatVersion/);
});

test('decode rejects non-zero reserved header bytes', () => {
  const encoded = encode(catalogColumns());
  encoded[CATALOG_BINARY.headerOffsets.reservedTailStart] = 1;
  assert.throws(() => decode(encoded), /reserved header bytes/);
});

test('decode rejects a truncated or extended buffer', () => {
  const encoded = encode(catalogColumns());
  assert.throws(() => decode(encoded.subarray(0, encoded.length - 1)), /Invalid catalog size/);
  const extended = new Uint8Array(encoded.length + 1);
  extended.set(encoded);
  assert.throws(() => decode(extended), /Invalid catalog size/);
});

test('encode rejects mismatched column lengths and out-of-range values', () => {
  assert.throws(() => encode(catalogColumns({ votes: [1] })), /expected 2/);
  assert.throws(() => encode(catalogColumns({ years: [0, 65_536] })), /must be an integer/);
});
