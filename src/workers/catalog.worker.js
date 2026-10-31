import { CATALOG_BINARY, CLIENT_CONFIG } from '../config/app.config.js';
import { decode } from '../shared/catalog-format.js';
import { buildTitleIndex, getTitleRange } from '../shared/title-index.js';
import { filterIndices } from '../domain/filters/engine.js';

let catalog = null;
let titleIndex = null;
let postersBytes = null;
let latestFilterSequence = 0;
let isDestroyed = false;

function rangeBounds(range, length) {
  const startValue = Array.isArray(range) ? range[0] : range?.start;
  const endValue = Array.isArray(range) ? range[1] : range?.end;
  const start = Number.isInteger(startValue) ? Math.max(0, Math.min(length, startValue)) : 0;
  const end = Number.isInteger(endValue) ? Math.max(start, Math.min(length, endValue)) : length;
  return { start, end };
}

function requestedIndices(message, length) {
  if (message.indices === undefined) return null;
  const input = message.indices;
  if (!Array.isArray(input) && !ArrayBuffer.isView(input)) {
    throw new TypeError('indices must be an array or typed array.');
  }
  const indices = new Uint32Array(input.length);
  for (let position = 0; position < input.length; position += 1) {
    const index = input[position];
    if (!Number.isInteger(index) || index < 0 || index >= length) {
      throw new RangeError(`Requested catalog index ${index} is out of range.`);
    }
    indices[position] = index;
  }
  return indices;
}

function titleAt(index) {
  const start = titleIndex.titleOffsets[index];
  let end = titleIndex.titleOffsets[index + 1];
  if (end > start && titleIndex.titlesText.charCodeAt(end - 1) === 10) end -= 1;
  if (end > start && titleIndex.titlesText.charCodeAt(end - 1) === 13) end -= 1;
  return titleIndex.titlesText.slice(start, end);
}

function post(type, requestId, payload = {}, transfer = []) {
  if (!isDestroyed) self.postMessage({ type, requestId, ...payload }, transfer);
}

async function handleMessage(message, sequence) {
  const { type, requestId } = message;
  try {
    if (type === 'destroy') {
      isDestroyed = true;
      self.removeEventListener('message', onMessage);
      self.close();
      return;
    }

    if (type === 'init') {
      if (message.catalogBuffer) {
        catalog = decode(message.catalogBuffer);
        titleIndex = null;
        postersBytes = null;
      }
      if (message.titlesText !== undefined) {
        if (!catalog) throw new Error('Initialize catalog.bin before titles.txt.');
        titleIndex = buildTitleIndex(message.titlesText, catalog.count);
      }
      if (message.postersBuffer) {
        if (!catalog) throw new Error('Initialize catalog.bin before posters.bin.');
        const expectedBytes = catalog.count * CATALOG_BINARY.posterRecordBytes;
        if (message.postersBuffer.byteLength !== expectedBytes) {
          throw new RangeError(`posters.bin has ${message.postersBuffer.byteLength} bytes; expected ${expectedBytes}.`);
        }
        postersBytes = new Uint8Array(message.postersBuffer);
      }
      post('init:ready', requestId, {
        count: catalog?.count ?? 0,
        hasTitles: Boolean(titleIndex),
        hasPosters: Boolean(postersBytes),
      });
      return;
    }

    if (type === 'filter') {
      if (!catalog) throw new Error('Catalog worker has not been initialized.');
      const columns = titleIndex
        ? { ...catalog, normalizedTitles: titleIndex.normalizedTitles, normalizedTitleOffsets: titleIndex.normalizedTitleOffsets }
        : catalog;
      const filterSequence = sequence;
      const indices = await filterIndices(columns, message.state ?? {}, {
        indices: message.indices ?? null,
        yieldEvery: CLIENT_CONFIG.filterYieldEvery,
        shouldContinue: () => filterSequence === latestFilterSequence,
      });
      if (indices === null || filterSequence !== latestFilterSequence) {
        post('filter:stale', requestId);
        return;
      }
      post('filter:result', requestId, { indices, count: indices.length }, [indices.buffer]);
      return;
    }

    if (type === 'getTitles') {
      if (!titleIndex) throw new Error('Title index has not been initialized.');
      const requested = requestedIndices(message, catalog.count);
      if (requested) {
        const titles = new Array(requested.length);
        for (let position = 0; position < requested.length; position += 1) {
          titles[position] = titleAt(requested[position]);
        }
        post('titles:result', requestId, { indices: requested, titles }, [requested.buffer]);
      } else {
        const { start, end } = rangeBounds(message.range, catalog.count);
        post('titles:result', requestId, { start, titles: getTitleRange(titleIndex, { start, end }) });
      }
      return;
    }

    if (type === 'getPosters') {
      if (!postersBytes) throw new Error('Posters have not been initialized.');
      const requested = requestedIndices(message, catalog.count);
      if (requested) {
        const bytes = new Uint8Array(requested.length * CATALOG_BINARY.posterRecordBytes);
        for (let position = 0; position < requested.length; position += 1) {
          const sourceStart = requested[position] * CATALOG_BINARY.posterRecordBytes;
          const targetStart = position * CATALOG_BINARY.posterRecordBytes;
          bytes.set(postersBytes.subarray(sourceStart, sourceStart + CATALOG_BINARY.posterRecordBytes), targetStart);
        }
        post('posters:result', requestId, { indices: requested, count: requested.length, bytes }, [requested.buffer, bytes.buffer]);
      } else {
        const { start, end } = rangeBounds(message.range, catalog.count);
        const byteStart = start * CATALOG_BINARY.posterRecordBytes;
        const byteEnd = end * CATALOG_BINARY.posterRecordBytes;
        const bytes = postersBytes.slice(byteStart, byteEnd);
        post('posters:result', requestId, { start, count: end - start, bytes }, [bytes.buffer]);
      }
      return;
    }

    throw new Error(`Unknown worker message type: ${String(type)}`);
  } catch (error) {
    post('error', requestId, {
      error: { name: error.name, message: error.message, code: error.code ?? 'WORKER_ERROR' },
    });
  }
}

function onMessage(event) {
  if (isDestroyed) return;
  const message = event.data ?? {};
  let sequence = latestFilterSequence;
  if (message.type === 'filter') sequence = ++latestFilterSequence;
  void handleMessage(message, sequence);
}

self.addEventListener('message', onMessage);
