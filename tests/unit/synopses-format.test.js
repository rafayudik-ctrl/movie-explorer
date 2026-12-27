import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeSynopsisShard, decodeSynopsisShard, getSynopsis } from '../../src/shared/synopses-format.js';

test('synopsis shard round-trips texts, empties and accents', () => {
  const shard = decodeSynopsisShard(encodeSynopsisShard(['Uma sinopse com ação.', '', 'Terceira.']));
  assert.equal(shard.count, 3);
  assert.equal(getSynopsis(shard, 0), 'Uma sinopse com ação.');
  assert.equal(getSynopsis(shard, 1), null);
  assert.equal(getSynopsis(shard, 2), 'Terceira.');
  assert.throws(() => getSynopsis(shard, 3), RangeError);
});

test('synopsis shard rejects truncated and inconsistent bytes', () => {
  assert.throws(() => decodeSynopsisShard(new Uint8Array(4)), RangeError);
  const bytes = encodeSynopsisShard(['abc']);
  const tampered = new Uint8Array(bytes);
  tampered[tampered.length - 1] = 0xff;
  assert.throws(() => getSynopsis(decodeSynopsisShard(tampered), 0));
  const badOffsets = new Uint8Array(bytes);
  new DataView(badOffsets.buffer).setUint32(8, 99, true);
  assert.throws(() => decodeSynopsisShard(badOffsets), RangeError);
});
