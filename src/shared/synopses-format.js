/**
 * Synopsis shard format, shared by the pipeline, the validator, the browser
 * and (later) the Kodi add-on. One shard covers SYNOPSIS_SHARD_SIZE catalog
 * records in catalog order, so a hover or a 50-item Kodi page fetches at
 * most one or two small files instead of every synopsis.
 *
 * Layout (little-endian):
 *   u32 count
 *   u32 offsets[count + 1]   byte offsets into the text block below
 *   UTF-8 text block         synopses concatenated; empty = equal offsets
 */

export function encodeSynopsisShard(texts) {
  if (!Array.isArray(texts)) throw new TypeError('encodeSynopsisShard() expects an array of strings.');
  const encoder = new TextEncoder();
  const encoded = texts.map((text) => encoder.encode(typeof text === 'string' ? text : ''));
  const headerBytes = 4 + (texts.length + 1) * 4;
  const textBytes = encoded.reduce((sum, bytes) => sum + bytes.byteLength, 0);
  const bytes = new Uint8Array(headerBytes + textBytes);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, texts.length, true);
  let cursor = 0;
  for (let index = 0; index < texts.length; index += 1) {
    view.setUint32(4 + index * 4, cursor, true);
    bytes.set(encoded[index], headerBytes + cursor);
    cursor += encoded[index].byteLength;
  }
  view.setUint32(4 + texts.length * 4, cursor, true);
  return bytes;
}

export function decodeSynopsisShard(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 8) throw new RangeError('Synopsis shard is too small.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(0, true);
  const headerBytes = 4 + (count + 1) * 4;
  if (bytes.byteLength < headerBytes) throw new RangeError('Synopsis shard header exceeds file size.');
  const offsets = new Uint32Array(count + 1);
  for (let index = 0; index <= count; index += 1) {
    offsets[index] = view.getUint32(4 + index * 4, true);
    if (index > 0 && offsets[index] < offsets[index - 1]) {
      throw new RangeError('Synopsis shard offsets must be non-decreasing.');
    }
  }
  const textBytes = bytes.subarray(headerBytes);
  if (offsets[count] !== textBytes.byteLength) {
    throw new RangeError('Synopsis shard text size does not match its offsets.');
  }
  return Object.freeze({ count, offsets, textBytes });
}

const decoder = new TextDecoder('utf-8', { fatal: true });

/** Synopsis text for a record inside the shard, or null when absent. */
export function getSynopsis(shard, localIndex) {
  if (!Number.isInteger(localIndex) || localIndex < 0 || localIndex >= shard.count) {
    throw new RangeError(`Synopsis index ${localIndex} is outside the shard.`);
  }
  const start = shard.offsets[localIndex];
  const end = shard.offsets[localIndex + 1];
  if (end === start) return null;
  return decoder.decode(shard.textBytes.subarray(start, end));
}
