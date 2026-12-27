import { CATALOG_BINARY, CLIENT_CONFIG, GENRE_NAMES } from '../config/app.config.js';
import { decode } from '../shared/catalog-format.js';
import { decodeSynopsisShard, getSynopsis } from '../shared/synopses-format.js';

export class CatalogLoadError extends Error {
  constructor(code, message, { cause, status } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'CatalogLoadError';
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

const ERROR_CODES = Object.freeze({
  NETWORK: 'NETWORK',
  FORMAT_INVALID: 'FORMAT_INVALID',
  VERSION_INCOMPATIBLE: 'VERSION_INCOMPATIBLE',
});

function joinUrl(baseUrl, filename) {
  const base = String(baseUrl).endsWith('/') ? String(baseUrl) : `${baseUrl}/`;
  return `${base}${filename}`;
}

function assertManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new CatalogLoadError(ERROR_CODES.FORMAT_INVALID, 'manifest.json must contain an object.');
  }
  if (!Number.isInteger(manifest.formatVersion)) {
    throw new CatalogLoadError(ERROR_CODES.FORMAT_INVALID, 'manifest.json is missing a valid formatVersion.');
  }
  if (manifest.formatVersion !== CATALOG_BINARY.formatVersion) {
    throw new CatalogLoadError(
      ERROR_CODES.VERSION_INCOMPATIBLE,
      `Catalog format version ${manifest.formatVersion} is incompatible with client version ${CATALOG_BINARY.formatVersion}.`,
    );
  }
  if (!Number.isInteger(manifest.count) || manifest.count < 0 || !manifest.files || typeof manifest.files !== 'object') {
    throw new CatalogLoadError(ERROR_CODES.FORMAT_INVALID, 'manifest.json is missing a valid count or files table.');
  }
  if (!Array.isArray(manifest.genres)
    || manifest.genres.length !== GENRE_NAMES.length
    || manifest.genres.some((genre, index) => genre !== GENRE_NAMES[index])) {
    throw new CatalogLoadError(ERROR_CODES.FORMAT_INVALID, 'manifest genre order does not match the client genre bit assignments.');
  }
  if (typeof manifest.version !== 'string' || !/^[a-f0-9]{64}$/i.test(manifest.version)) {
    throw new CatalogLoadError(ERROR_CODES.FORMAT_INVALID, 'manifest.json must contain a SHA-256 version hash.');
  }
  for (const key of ['catalog', 'titles', 'posters']) {
    const filename = manifest.files[key];
    if (typeof filename !== 'string' || filename.includes('/') || filename.includes('\\') || filename.includes('..')) {
      throw new CatalogLoadError(ERROR_CODES.FORMAT_INVALID, `Invalid ${key} filename in manifest.`);
    }
  }
  // Optional sidecars: manifests published before them simply have no
  // synopsis hover; when present, names must be plain file names.
  if (manifest.files.synopses !== undefined) {
    const valid = Array.isArray(manifest.files.synopses)
      && Number.isInteger(manifest.synopsisShardSize) && manifest.synopsisShardSize > 0
      && manifest.files.synopses.every((name) => typeof name === 'string'
        && !name.includes('/') && !name.includes('\\') && !name.includes('..'));
    if (!valid) throw new CatalogLoadError(ERROR_CODES.FORMAT_INVALID, 'Invalid synopsis shards in manifest.');
  }
  return manifest;
}

function combineSignal(controller, externalSignal) {
  if (!externalSignal) return () => {};
  if (externalSignal.aborted) {
    controller.abort(externalSignal.reason);
    return () => {};
  }
  const abort = () => controller.abort(externalSignal.reason);
  externalSignal.addEventListener('abort', abort, { once: true });
  return () => externalSignal.removeEventListener('abort', abort);
}

function isAbortError(error) {
  return error?.name === 'AbortError';
}

function countTitleLines(text) {
  if (text.length === 0) return 0;
  let lines = 1;
  for (let index = 0; index < text.length - 1; index += 1) {
    if (text.charCodeAt(index) === 10) lines += 1;
  }
  return lines;
}

async function readResponse(response, label) {
  if (!response.ok) {
    throw new CatalogLoadError(ERROR_CODES.NETWORK, `${label} request failed with HTTP ${response.status}.`, { status: response.status });
  }
  return response;
}

function classifyDecodeError(error) {
  if (/Unsupported catalog formatVersion/.test(error?.message ?? '')) {
    return new CatalogLoadError(ERROR_CODES.VERSION_INCOMPATIBLE, error.message, { cause: error });
  }
  return new CatalogLoadError(ERROR_CODES.FORMAT_INVALID, `Invalid catalog.bin: ${error.message}`, { cause: error });
}

export function createCatalogLoader({
  baseUrl = '/data/',
  fetchImpl = globalThis.fetch,
  idleWindow = globalThis.window,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required.');
  const controllers = new Set();
  let destroyed = false;
  let cachedLoad = null;
  let idleHandle = null;
  let idleCancel = null;
  let posterPromise = null;
  let posterRequestVersion = 0;
  // Decoded synopsis shards, most recent last; capped so hovering across
  // the whole catalog cannot retain every shard in RAM.
  const synopsisShardCache = new Map();
  const SYNOPSIS_SHARD_CACHE_LIMIT = 4;

  function createController(externalSignal) {
    if (destroyed) throw new Error('Catalog loader has been destroyed.');
    const controller = new AbortController();
    controllers.add(controller);
    const detach = combineSignal(controller, externalSignal);
    return {
      controller,
      cleanup() {
        detach();
        controllers.delete(controller);
      },
    };
  }

  async function fetchAsset(filename, { signal, cache = 'default', priority } = {}) {
    const options = { signal, cache };
    if (priority) options.priority = priority;
    try {
      const response = await fetchImpl(joinUrl(baseUrl, filename), options);
      return await readResponse(response, filename);
    } catch (error) {
      if (error instanceof CatalogLoadError || isAbortError(error)) throw error;
      throw new CatalogLoadError(ERROR_CODES.NETWORK, `Network error while loading ${filename}: ${error.message}`, { cause: error });
    }
  }

  async function load({ signal } = {}) {
    const scope = createController(signal);
    const { controller } = scope;
    try {
      const manifestResponse = await fetchAsset('manifest.json', { signal: controller.signal, cache: 'no-cache' });
      let manifest;
      try {
        manifest = assertManifest(await manifestResponse.json());
      } catch (error) {
        if (error instanceof CatalogLoadError) throw error;
        throw new CatalogLoadError(ERROR_CODES.FORMAT_INVALID, `Cannot parse manifest.json: ${error.message}`, { cause: error });
      }

      const [catalogResponse, titlesResponse] = await Promise.all([
        fetchAsset(manifest.files.catalog, { signal: controller.signal, cache: 'default' }),
        fetchAsset(manifest.files.titles, { signal: controller.signal, cache: 'default', priority: 'low' }),
      ]);
      let catalogBuffer;
      let titlesText;
      try {
        const [catalogBytes, titlesBytes] = await Promise.all([
          catalogResponse.arrayBuffer(),
          titlesResponse.arrayBuffer(),
        ]);
        catalogBuffer = catalogBytes;
        try {
          titlesText = new TextDecoder('utf-8', { fatal: true }).decode(titlesBytes);
        } catch (error) {
          throw new CatalogLoadError(ERROR_CODES.FORMAT_INVALID, `titles.txt is not valid UTF-8: ${error.message}`, { cause: error });
        }
      } catch (error) {
        if (error instanceof CatalogLoadError || isAbortError(error)) throw error;
        throw new CatalogLoadError(ERROR_CODES.NETWORK, `Failed while reading catalog assets: ${error.message}`, { cause: error });
      }
      let columns;
      try {
        columns = decode(catalogBuffer);
      } catch (error) {
        throw classifyDecodeError(error);
      }
      if (columns.count !== manifest.count) {
        throw new CatalogLoadError(ERROR_CODES.FORMAT_INVALID, `manifest count ${manifest.count} does not match catalog count ${columns.count}.`);
      }
      const actualTitleCount = countTitleLines(titlesText);
      if (actualTitleCount !== manifest.count) {
        throw new CatalogLoadError(ERROR_CODES.FORMAT_INVALID, `titles.txt has ${actualTitleCount} records; expected ${manifest.count}.`);
      }
      cachedLoad = Object.freeze({ manifest, catalogBuffer, columns, titlesText });
      return cachedLoad;
    } catch (error) {
      controller.abort(error);
      throw error;
    } finally {
      scope.cleanup();
    }
  }

  async function retry(options = {}) {
    abort();
    posterRequestVersion += 1;
    cachedLoad = null;
    posterPromise = null;
    synopsisShardCache.clear();
    return load(options);
  }

  /**
   * Synopsis for one catalog index, fetching only its shard. Resolves null
   * when the manifest has no synopses or the title has none; the shard is
   * content-addressed, so the service worker/browser cache serves repeats.
   */
  async function loadSynopsis(index) {
    const manifest = cachedLoad?.manifest;
    const shards = manifest?.files?.synopses;
    if (!Array.isArray(shards) || !Number.isInteger(index) || index < 0 || index >= manifest.count) {
      return null;
    }
    const shardIndex = Math.floor(index / manifest.synopsisShardSize);
    const filename = shards[shardIndex];
    if (!filename) return null;
    let shardPromise = synopsisShardCache.get(shardIndex);
    if (!shardPromise) {
      const scope = createController();
      shardPromise = (async () => {
        try {
          const response = await fetchAsset(filename, { signal: scope.controller.signal, priority: 'low' });
          return decodeSynopsisShard(new Uint8Array(await response.arrayBuffer()));
        } finally {
          scope.cleanup();
        }
      })().catch((error) => {
        synopsisShardCache.delete(shardIndex);
        throw error;
      });
      synopsisShardCache.set(shardIndex, shardPromise);
      while (synopsisShardCache.size > SYNOPSIS_SHARD_CACHE_LIMIT) {
        synopsisShardCache.delete(synopsisShardCache.keys().next().value);
      }
    } else {
      // Refresh recency for the cap above.
      synopsisShardCache.delete(shardIndex);
      synopsisShardCache.set(shardIndex, shardPromise);
    }
    const shard = await shardPromise;
    return getSynopsis(shard, index - shardIndex * manifest.synopsisShardSize);
  }

  /** Drop main-thread references after the catalog and titles have been transferred to the worker. */
  function releaseMainThreadCopies() {
    if (!cachedLoad) return false;
    cachedLoad = Object.freeze({ manifest: cachedLoad.manifest, count: cachedLoad.manifest.count });
    return true;
  }

  function loadPostersAfterIdle({ signal } = {}) {
    if (posterPromise) return posterPromise;
    if (!cachedLoad) return Promise.reject(new Error('Load the catalog before requesting posters.'));
    const scope = createController(signal);
    const { controller } = scope;
    const requestVersion = ++posterRequestVersion;
    if (controller.signal.aborted) {
      scope.cleanup();
      return Promise.reject(new DOMException('Poster request aborted.', 'AbortError'));
    }
    posterPromise = new Promise((resolve, reject) => {
      const run = async () => {
        idleHandle = null;
        idleCancel = null;
        try {
          const response = await fetchAsset(cachedLoad.manifest.files.posters, { signal: controller.signal });
          let buffer;
          try {
            buffer = await response.arrayBuffer();
          } catch (error) {
            if (isAbortError(error)) throw error;
            throw new CatalogLoadError(ERROR_CODES.NETWORK, `Failed while reading posters.bin: ${error.message}`, { cause: error });
          }
          const expectedBytes = cachedLoad.manifest.count * CATALOG_BINARY.posterRecordBytes;
          if (buffer.byteLength !== expectedBytes) {
            throw new CatalogLoadError(ERROR_CODES.FORMAT_INVALID, `posters.bin has ${buffer.byteLength} bytes; expected ${expectedBytes}.`);
          }
          resolve(buffer);
        } catch (error) {
          reject(error);
        } finally {
          scope.cleanup();
        }
      };
      if (idleWindow && typeof idleWindow.requestIdleCallback === 'function') {
        idleHandle = idleWindow.requestIdleCallback(run, { timeout: CLIENT_CONFIG.postersIdleTimeoutMs });
        idleCancel = () => idleWindow.cancelIdleCallback?.(idleHandle);
      } else {
        idleHandle = setTimeout(run, 0);
        idleCancel = () => clearTimeout(idleHandle);
      }
      controller.signal.addEventListener('abort', () => {
        idleCancel?.();
        reject(new DOMException('Poster request aborted.', 'AbortError'));
        scope.cleanup();
      }, { once: true });
    }).catch((error) => {
      if (requestVersion === posterRequestVersion) posterPromise = null;
      throw error;
    });
    return posterPromise;
  }

  function abort(reason) {
    for (const controller of controllers) controller.abort(reason);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    posterRequestVersion += 1;
    abort();
    idleCancel?.();
    controllers.clear();
    cachedLoad = null;
    posterPromise = null;
    synopsisShardCache.clear();
  }

  return Object.freeze({ load, retry, loadPostersAfterIdle, loadSynopsis, releaseMainThreadCopies, abort, destroy });
}

export { ERROR_CODES as CATALOG_LOAD_ERROR_CODES };
