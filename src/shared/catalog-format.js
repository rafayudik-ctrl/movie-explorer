import { CATALOG_BINARY } from '../config/app.config.js';

const UINT8_MAX = 0xff;
const UINT16_MAX = 0xffff;
const UINT32_MAX = 0xffff_ffff;

const FIELD_LIMITS = Object.freeze({
  u8: UINT8_MAX,
  u16: UINT16_MAX,
  u32: UINT32_MAX,
});

const LITTLE_ENDIAN = (() => {
  const probe = new Uint16Array([0x0102]);
  return new Uint8Array(probe.buffer)[0] === 0x02;
})();

function assertLittleEndian() {
  if (!LITTLE_ENDIAN) {
    throw new Error('catalog.bin requires a little-endian host for zero-copy typed-array views.');
  }
}

function align(value, alignment) {
  return Math.ceil(value / alignment) * alignment;
}

function getLayout(count) {
  let cursor = CATALOG_BINARY.headerBytes;
  const offsets = {};

  for (const column of CATALOG_BINARY.columns) {
    cursor = align(cursor, CATALOG_BINARY.alignmentBytes);
    offsets[column.name] = cursor;
    cursor += count * column.bytesPerElement;
  }

  return {
    offsets: Object.freeze(offsets),
    byteLength: cursor,
  };
}

function isArrayLikeColumn(value) {
  return Array.isArray(value)
    || (ArrayBuffer.isView(value) && !(value instanceof DataView));
}

function validateColumns(columns) {
  if (!columns || typeof columns !== 'object') {
    throw new TypeError('encode() expects an object containing the seven catalog columns.');
  }

  const idValues = columns.ids;
  if (!isArrayLikeColumn(idValues)) {
    throw new TypeError('Column "ids" must be an array or typed array.');
  }

  const count = idValues.length;
  if (!Number.isInteger(count) || count < 0 || count > UINT32_MAX) {
    throw new RangeError('Catalog count is outside the u32 range.');
  }

  for (const column of CATALOG_BINARY.columns) {
    const values = columns[column.name];
    if (!isArrayLikeColumn(values)) {
      throw new TypeError(`Column "${column.name}" must be an array or typed array.`);
    }
    if (values.length !== count) {
      throw new RangeError(`Column "${column.name}" has ${values.length} values; expected ${count}.`);
    }

    const max = FIELD_LIMITS[column.type];
    for (let index = 0; index < count; index += 1) {
      const value = values[index];
      if (!Number.isInteger(value) || value < 0 || value > max) {
        throw new RangeError(
          `Column "${column.name}" value at index ${index} must be an integer from 0 to ${max}.`,
        );
      }
    }
  }

  return count;
}

function setColumnView(buffer, byteOffset, count, type, values) {
  if (type === 'u32') {
    new Uint32Array(buffer, byteOffset, count).set(values);
    return;
  }
  if (type === 'u16') {
    new Uint16Array(buffer, byteOffset, count).set(values);
    return;
  }
  new Uint8Array(buffer, byteOffset, count).set(values);
}

function createColumnView(buffer, byteOffset, count, type) {
  if (type === 'u32') return new Uint32Array(buffer, byteOffset, count);
  if (type === 'u16') return new Uint16Array(buffer, byteOffset, count);
  return new Uint8Array(buffer, byteOffset, count);
}

/**
 * Encode columnar data to the AHME little-endian catalog format.
 * Input columns are integer arrays; ratings are stored as tenths (e.g. 65 = 6.5).
 * Returns the file bytes as a Uint8Array.
 */
export function encode(columns) {
  assertLittleEndian();
  const count = validateColumns(columns);
  const layout = getLayout(count);
  const bytes = new Uint8Array(layout.byteLength);
  const view = new DataView(bytes.buffer);
  const magicBytes = new TextEncoder().encode(CATALOG_BINARY.magic);

  bytes.set(magicBytes, 0);
  view.setUint16(CATALOG_BINARY.headerOffsets.formatVersion, CATALOG_BINARY.formatVersion, true);
  view.setUint16(CATALOG_BINARY.headerOffsets.reserved, 0, true);
  view.setUint32(CATALOG_BINARY.headerOffsets.count, count, true);

  for (const column of CATALOG_BINARY.columns) {
    setColumnView(
      bytes.buffer,
      layout.offsets[column.name],
      count,
      column.type,
      columns[column.name],
    );
  }

  return bytes;
}

function asByteView(input) {
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new TypeError('decode() expects an ArrayBuffer or an ArrayBuffer view.');
}

/**
 * Decode catalog bytes without copying column data. All returned typed arrays
 * share the input buffer and expose little-endian columns as native typed views.
 */
export function decode(input) {
  assertLittleEndian();
  const bytes = asByteView(input);

  if (bytes.byteOffset % CATALOG_BINARY.alignmentBytes !== 0) {
    throw new RangeError('Input byteOffset must be aligned to the catalog column alignment.');
  }
  if (bytes.byteLength < CATALOG_BINARY.headerBytes) {
    throw new RangeError(`Catalog is shorter than its ${CATALOG_BINARY.headerBytes}-byte header.`);
  }

  const expectedMagic = new TextEncoder().encode(CATALOG_BINARY.magic);
  for (let index = 0; index < expectedMagic.length; index += 1) {
    if (bytes[index] !== expectedMagic[index]) {
      throw new Error('Invalid catalog magic; expected "AHME".');
    }
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const formatVersion = view.getUint16(CATALOG_BINARY.headerOffsets.formatVersion, true);
  if (formatVersion !== CATALOG_BINARY.formatVersion) {
    throw new Error(
      `Unsupported catalog formatVersion ${formatVersion}; expected ${CATALOG_BINARY.formatVersion}.`,
    );
  }

  const reserved = view.getUint16(CATALOG_BINARY.headerOffsets.reserved, true);
  if (reserved !== 0) {
    throw new Error('Catalog reserved header field must be zero.');
  }
  for (let index = CATALOG_BINARY.headerOffsets.reservedTailStart; index < CATALOG_BINARY.headerBytes; index += 1) {
    if (bytes[index] !== 0) throw new Error('Catalog reserved header bytes must be zero.');
  }

  const count = view.getUint32(CATALOG_BINARY.headerOffsets.count, true);
  const layout = getLayout(count);
  if (bytes.byteLength !== layout.byteLength) {
    throw new RangeError(
      `Invalid catalog size: received ${bytes.byteLength} bytes; expected ${layout.byteLength}.`,
    );
  }

  const columns = {};
  for (const column of CATALOG_BINARY.columns) {
    columns[column.name] = createColumnView(
      bytes.buffer,
      bytes.byteOffset + layout.offsets[column.name],
      count,
      column.type,
    );
  }

  return Object.freeze({
    formatVersion,
    count,
    byteLength: bytes.byteLength,
    offsets: layout.offsets,
    ...columns,
  });
}
