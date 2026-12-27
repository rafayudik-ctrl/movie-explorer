import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { BUILD_BUDGETS } from '../src/config/app.config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = path.join(ROOT, 'dist');
const DATA_DIR = path.join(ROOT, 'public', 'data');

function resolveDistAsset(value, distDir = DIST_DIR) {
  const url = new URL(value, 'https://ahme.invalid');
  if (url.origin !== 'https://ahme.invalid' || !url.pathname.startsWith('/')) {
    throw new Error(`Build asset must be a local absolute path: ${value}`);
  }
  const resolved = path.resolve(distDir, `.${url.pathname}`);
  if (!resolved.startsWith(`${distDir}${path.sep}`)) throw new Error(`Asset path escapes dist: ${value}`);
  return resolved;
}

function sizeOf(bytes) {
  return {
    raw: bytes.byteLength,
    gzip: gzipSync(bytes, { level: 9 }).byteLength,
    brotli: brotliCompressSync(bytes).byteLength,
  };
}

function assetRefs(html, expression) {
  const values = new Set();
  for (const match of html.matchAll(expression)) values.add(match[1]);
  return [...values];
}

export async function checkBudgets({ distDir = DIST_DIR, dataDir = DATA_DIR, logger = console } = {}) {
  const indexPath = path.join(distDir, 'index.html');
  const html = await readFile(indexPath, 'utf8');
  if (/<script\b(?![^>]*\bsrc\s*=)[^>]*>/i.test(html)) throw new Error('Inline script detected in built index.html.');
  if (/<style\b|\sstyle\s*=/i.test(html)) throw new Error('Inline style detected in built index.html.');

  const scriptPaths = assetRefs(html, /<script\b[^>]*\bsrc=["']([^"']+\.js(?:\?[^"']*)?)["']/gi);
  const preloadPaths = assetRefs(html, /<link\b[^>]*\brel=["']modulepreload["'][^>]*\bhref=["']([^"']+\.js(?:\?[^"']*)?)["']/gi);
  const initialJsPaths = [...new Set([...scriptPaths, ...preloadPaths])];
  if (initialJsPaths.length === 0) throw new Error('No initial JavaScript entry assets were found in dist/index.html.');
  const initialJs = await Promise.all(initialJsPaths.map((asset) => readFile(resolveDistAsset(asset, distDir))));
  const initialJsGzip = initialJs.reduce((sum, bytes) => sum + gzipSync(bytes, { level: 9 }).byteLength, 0);
  const initialJsBrotli = initialJs.reduce((sum, bytes) => sum + brotliCompressSync(bytes).byteLength, 0);

  const cssPaths = assetRefs(html, /<link\b[^>]*\brel=["']stylesheet["'][^>]*\bhref=["']([^"']+\.css(?:\?[^"']*)?)["']/gi);
  const cssBytes = await Promise.all(cssPaths.map((asset) => readFile(resolveDistAsset(asset, distDir))));
  const cssGzip = cssBytes.reduce((sum, bytes) => sum + gzipSync(bytes, { level: 9 }).byteLength, 0);
  const cssBrotli = cssBytes.reduce((sum, bytes) => sum + brotliCompressSync(bytes).byteLength, 0);

  // Every other JS chunk in dist/assets (the catalog worker today) is also
  // downloaded by visitors, just not referenced from index.html.
  const initialAssetNames = new Set(initialJsPaths.map((asset) => path.basename(asset.split('?')[0])));
  let lazyJsPaths = [];
  try {
    lazyJsPaths = (await readdir(path.join(distDir, 'assets')))
      .filter((name) => name.endsWith('.js') && !initialAssetNames.has(name))
      .sort()
      .map((name) => `/assets/${name}`);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const lazyJs = await Promise.all(lazyJsPaths.map((asset) => readFile(resolveDistAsset(asset, distDir))));
  const lazyJsGzip = lazyJs.reduce((sum, bytes) => sum + gzipSync(bytes, { level: 9 }).byteLength, 0);
  const lazyJsBrotli = lazyJs.reduce((sum, bytes) => sum + brotliCompressSync(bytes).byteLength, 0);

  const summary = {
    initialJavaScript: { raw: initialJs.reduce((sum, bytes) => sum + bytes.byteLength, 0), gzip: initialJsGzip, brotli: initialJsBrotli },
    lazyJavaScript: { raw: lazyJs.reduce((sum, bytes) => sum + bytes.byteLength, 0), gzip: lazyJsGzip, brotli: lazyJsBrotli },
    lazyJavaScriptFiles: lazyJsPaths,
    css: { raw: cssBytes.reduce((sum, bytes) => sum + bytes.byteLength, 0), gzip: cssGzip, brotli: cssBrotli },
    initialJavaScriptFiles: initialJsPaths,
    cssFiles: cssPaths,
    catalogAndTitles: null,
  };

  if (initialJsGzip > BUILD_BUDGETS.initialJavaScriptGzipBytes) {
    throw new Error(`Initial JavaScript gzip budget exceeded: ${initialJsGzip} > ${BUILD_BUDGETS.initialJavaScriptGzipBytes} bytes.`);
  }
  if (lazyJsGzip > BUILD_BUDGETS.lazyJavaScriptGzipBytes) {
    throw new Error(`Lazy JavaScript (worker) gzip budget exceeded: ${lazyJsGzip} > ${BUILD_BUDGETS.lazyJavaScriptGzipBytes} bytes.`);
  }
  if (cssGzip > BUILD_BUDGETS.cssGzipBytes) {
    throw new Error(`CSS gzip budget exceeded: ${cssGzip} > ${BUILD_BUDGETS.cssGzipBytes} bytes.`);
  }

  for (const [summaryKey, directory, label] of [
    ['catalogAndTitles', dataDir, 'public/data/manifest.json'],
    ['seriesCatalogAndTitles', path.join(dataDir, 'series'), 'public/data/series/manifest.json'],
  ]) {
    try {
      const manifest = JSON.parse(await readFile(path.join(directory, 'manifest.json'), 'utf8'));
      const catalogPath = path.join(directory, path.basename(manifest.files.catalog));
      const titlesPath = path.join(directory, path.basename(manifest.files.titles));
      const [catalog, titles] = await Promise.all([readFile(catalogPath), readFile(titlesPath)]);
      const catalogSize = sizeOf(catalog);
      const titlesSize = sizeOf(titles);
      const combinedGzip = catalogSize.gzip + titlesSize.gzip;
      summary[summaryKey] = {
        catalog: catalogSize,
        titles: titlesSize,
        combinedGzip,
        combinedRaw: catalog.byteLength + titles.byteLength,
      };
      if (combinedGzip > BUILD_BUDGETS.catalogTitlesMaxGzipBytes) {
        throw new Error(`Catalog + titles gzip budget exceeded (${label}): ${combinedGzip} > ${BUILD_BUDGETS.catalogTitlesMaxGzipBytes} bytes.`);
      }
      if (combinedGzip > BUILD_BUDGETS.catalogTitlesWarningGzipBytes) {
        logger.warn(`Warning: ${label} catalog + titles gzip size is ${combinedGzip} bytes (warning threshold ${BUILD_BUDGETS.catalogTitlesWarningGzipBytes}).`);
      }
    } catch (error) {
      if (error.code === 'ENOENT' && error.path?.endsWith('manifest.json')) {
        logger.warn(`Catalog + titles budget not measured: ${label} is absent (no production catalog is checked in).`);
      } else {
        throw error;
      }
    }
  }

  logger.log('Static transfer budgets:', JSON.stringify(summary, null, 2));
  return summary;
}

async function main() {
  await checkBudgets();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Budget check failed: ${error.stack ?? error.message}`);
    process.exitCode = 1;
  });
}
