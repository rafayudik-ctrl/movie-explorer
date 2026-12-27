import { CATALOG_BINARY, TITLE_TOOLTIP_DELAY_MS } from '../../config/app.config.js';
import { BORDER_CLASSES, borderTierClassFromFlags } from './flags.js';
import { computeGridGeometry } from './geometry.js';
import { LruCache } from './lru-cache.js';
import { createRuntimeStyleRules } from '../../utils/runtime-style-rules.js';

const POSTER_BASE = 'https://image.tmdb.org/t/p/';
const POSTER_HASH_BYTES = CATALOG_BINARY.posterRecordBytes;
const CACHE_CAPACITY = 300;
const OVERSCAN_ROWS = 2;

const compactNumber = new Intl.NumberFormat('pt-BR', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

function readCssNumber(element, property, fallback, windowRef = globalThis.window) {
  const raw = windowRef?.getComputedStyle?.(element).getPropertyValue(property).trim();
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : fallback;
}

function toPosterHash(bytes, offset) {
  let hash = '';
  let hasNonZero = false;
  for (let index = 0; index < POSTER_HASH_BYTES; index += 1) {
    const code = bytes[offset + index];
    if (code === 0) continue;
    hasNonZero = true;
    if (!((code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122))) {
      return null;
    }
    hash += String.fromCharCode(code);
  }
  return hasNonZero ? hash : null;
}

function makeElement(documentRef, tag, className, text) {
  const element = documentRef.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function createCard(documentRef) {
  const article = makeElement(documentRef, 'article', 'movie-card');
  article.setAttribute('role', 'listitem');

  const surface = makeElement(documentRef, 'div', 'movie-card__surface');
  const poster = makeElement(documentRef, 'div', 'movie-card__poster is-placeholder');
  const image = makeElement(documentRef, 'img', 'movie-card__image');
  image.loading = 'lazy';
  image.decoding = 'async';
  image.width = 160;
  image.height = 240;
  image.alt = 'Pôster';
  image.hidden = true;
  poster.append(image);

  const body = makeElement(documentRef, 'div', 'movie-card__body');
  const title = makeElement(documentRef, 'h2', 'movie-card__title', 'Carregando título…');
  const year = makeElement(documentRef, 'p', 'movie-card__year', '—');
  const stats = makeElement(documentRef, 'dl', 'movie-card__stats');
  const statNodes = {};
  for (const [key, label, fullLabel] of [['rating', 'IMDb', 'Nota IMDb'], ['metascore', 'Meta', 'Metascore'], ['votes', 'Votos', 'Votos no IMDb']]) {
    const item = makeElement(documentRef, 'div', `movie-card__stat movie-card__stat--${key}`);
    const term = makeElement(documentRef, 'dt', '', label);
    term.setAttribute('title', fullLabel);
    item.append(term);
    const value = makeElement(documentRef, 'dd', '', '—');
    item.append(value);
    stats.append(item);
    statNodes[key] = value;
  }
  body.append(title, year, stats);
  const synopsis = makeElement(documentRef, 'div', 'movie-card__synopsis');
  synopsis.hidden = true;
  surface.append(poster, body, synopsis);
  article.append(surface);

  const onImageError = () => {
    if (image.dataset.index !== article.dataset.index || image.dataset.expectedSrc !== image.src) return;
    image.dataset.failedHash = image.dataset.hash ?? '';
    image.removeAttribute('src');
    image.removeAttribute('srcset');
    image.hidden = true;
    poster.classList.add('is-placeholder');
    poster.classList.remove('has-poster');
  };
  image.addEventListener('error', onImageError);

  const onAnimationEnd = (event) => {
    if (event.target !== surface) return;
    surface.classList.remove('is-entering');
  };
  surface.addEventListener('animationend', onAnimationEnd);

  return {
    article,
    surface,
    poster,
    image,
    title,
    year,
    synopsis,
    statNodes,
    onImageError,
    onAnimationEnd,
    index: -1,
  };
}

function formatRating(value) {
  return value > 0 ? (value / 10).toFixed(1).replace('.', ',') : '—';
}

function formatVotes(value) {
  return value > 0 ? compactNumber.format(value) : '—';
}

/**
 * Virtualized fixed-card grid. Only the viewport plus two overscan rows exist
 * in the DOM; title/poster requests are sparse batches to the catalog worker.
 */
export function createMovieGrid(root, {
  workerClient,
  cardData,
  getSynopsis = null,
  consoleRef = globalThis.console,
  windowRef = globalThis.window,
  ResizeObserverCtor = globalThis.ResizeObserver,
  documentRef = globalThis.document,
} = {}) {
  if (!root || !documentRef) throw new TypeError('Movie grid needs a root element and document.');
  if (!cardData || !cardData.years || !cardData.ratings || !cardData.metascores || !cardData.votes || !cardData.flags) {
    throw new TypeError('Movie grid needs compact card metadata columns.');
  }

  root.classList.add('movie-grid');
  root.setAttribute('role', 'list');
  root.setAttribute('aria-label', 'Títulos disponíveis para assistir em casa');
  root.innerHTML = '<div class="movie-grid__spacer"><div class="movie-grid__canvas"></div></div>';
  const canvas = root.querySelector('.movie-grid__canvas');
  const runtimeStyles = createRuntimeStyleRules(documentRef);

  let cardColumns = cardData;
  const cache = new LruCache(CACHE_CAPACITY);
  let titleBatchPending = false;
  let posterBatchPending = false;
  const pool = [];
  const renderWaiters = new Set();
  let items = new Uint32Array(0);
  let postersReady = false;
  let destroyed = false;
  let firstBatch = true;
  let lastGeometry = null;
  let resizeObserver = null;
  let animationFrame = null;

  const requestFrame = windowRef?.requestAnimationFrame?.bind(windowRef)
    ?? ((callback) => setTimeout(() => callback(Date.now()), 16));
  const cancelFrame = windowRef?.cancelAnimationFrame?.bind(windowRef) ?? clearTimeout;

  function cardDimensions() {
    return {
      width: readCssNumber(root, '--movie-card-width', 160, windowRef),
      height: readCssNumber(root, '--movie-card-height', 360, windowRef),
      columnGap: readCssNumber(root, '--movie-column-gap', 18, windowRef),
      rowGap: readCssNumber(root, '--movie-row-gap', 24, windowRef),
    };
  }

  function scheduleRender() {
    if (destroyed || animationFrame !== null) return;
    animationFrame = requestFrame(() => {
      animationFrame = null;
      renderWindow();
    });
  }

  function clearPoster(node) {
    node.image.removeAttribute('src');
    node.image.removeAttribute('srcset');
    node.image.hidden = true;
    node.image.dataset.index = '';
    node.image.removeAttribute('data-hash');
    node.image.removeAttribute('data-expected-src');
    node.image.removeAttribute('data-failed-hash');
    node.poster.classList.add('is-placeholder');
    node.poster.classList.remove('has-poster');
  }

  function clearCard(node) {
    clearPoster(node);
    node.article.removeAttribute('data-index');
    node.article.removeAttribute('aria-posinset');
    node.article.classList.remove(...BORDER_CLASSES, 'is-tip-open', 'is-synopsis-open');
    node.synopsis.hidden = true;
    node.synopsis.textContent = '';
    node.article.hidden = true;
    node.index = -1;
  }

  function ensurePool(required) {
    while (pool.length < required) {
      const node = createCard(documentRef);
      node.slot = pool.length;
      node.article.dataset.ahmeSlot = String(node.slot);
      if (firstBatch) node.surface.classList.add('is-entering');
      pool.push(node);
      canvas.append(node.article);
    }
    while (pool.length > required) {
      const node = pool.pop();
      clearCard(node);
      node.image.removeEventListener('error', node.onImageError);
      node.surface.removeEventListener('animationend', node.onAnimationEnd);
      node.article.remove();
    }
  }

  function setNodePoster(node, catalogIndex, cardWidth) {
    const hash = cache.get(`p:${catalogIndex}`);
    const image = node.image;
    if (!postersReady || !hash) {
      clearPoster(node);
      image.dataset.index = String(catalogIndex);
      return;
    }
    const currentHash = image.dataset.hash;
    image.dataset.index = String(catalogIndex);
    if (image.dataset.failedHash === hash) return;
    if (currentHash === hash && !image.hidden) return;
    image.removeAttribute('src');
    image.removeAttribute('srcset');
    image.dataset.hash = hash;
    image.srcset = `${POSTER_BASE}w185/${hash}.jpg 185w, ${POSTER_BASE}w342/${hash}.jpg 342w`;
    image.dataset.expectedSrc = `${POSTER_BASE}w342/${hash}.jpg`;
    image.sizes = `${cardWidth}px`;
    image.src = image.dataset.expectedSrc;
    image.hidden = false;
    node.poster.classList.remove('is-placeholder');
    node.poster.classList.add('has-poster');
  }

  // `dimensions` is read once per frame by renderWindow(): reading computed
  // styles after every card mutation would force a style recalculation per card.
  function updateNode(node, resultPosition, catalogIndex, geometry, dimensions) {
    const changedRecord = node.index !== catalogIndex;
    if (changedRecord) {
      clearPoster(node);
      node.image.removeAttribute('data-hash');
      // Entry motion is reserved for the first populated viewport batch only;
      // recycling a card must not animate a later movie into the same node.
      if (!firstBatch) node.surface.classList.remove('is-entering');
      node.index = catalogIndex;
    }
    const flags = cardColumns.flags[catalogIndex];
    const tierClass = borderTierClassFromFlags(flags);
    node.article.classList.remove(...BORDER_CLASSES, 'is-tip-open', 'is-synopsis-open');
    if (changedRecord) { node.synopsis.hidden = true; node.synopsis.textContent = ''; }
    if (tierClass) node.article.classList.add(tierClass);

    const column = (resultPosition % geometry.columns);
    const row = Math.floor(resultPosition / geometry.columns);
    const x = geometry.offsetX + column * (dimensions.width + dimensions.columnGap);
    const y = row * geometry.rowPitch;
    runtimeStyles.setCardTransform(node.slot, x, y);
    node.article.hidden = false;
    node.article.dataset.index = String(catalogIndex);
    node.article.setAttribute('aria-posinset', String(resultPosition + 1));
    node.article.setAttribute('aria-setsize', String(items.length));

    const title = cache.get(`t:${catalogIndex}`) ?? 'Carregando título…';
    node.title.textContent = title;
    node.year.textContent = String(cardColumns.years[catalogIndex] || 'Ano desconhecido');
    node.statNodes.rating.textContent = formatRating(cardColumns.ratings[catalogIndex]);
    node.statNodes.metascore.textContent = cardColumns.metascores[catalogIndex] > 0
      ? String(cardColumns.metascores[catalogIndex]) : '—';
    node.statNodes.votes.textContent = formatVotes(cardColumns.votes[catalogIndex]);
    node.image.alt = title === 'Carregando título…' ? 'Pôster' : `Pôster: ${title}`;
    setNodePoster(node, catalogIndex, dimensions.width);
  }

  function cacheTitles(indices, response) {
    const titles = response.titles ?? [];
    const returnedIndices = response.indices;
    for (let position = 0; position < indices.length; position += 1) {
      const index = returnedIndices ? returnedIndices[position] : indices[position];
      cache.set(`t:${index}`, typeof titles[position] === 'string' ? titles[position] : 'Título indisponível');
    }
  }

  function cachePosters(indices, response) {
    const bytes = response.bytes instanceof Uint8Array
      ? response.bytes
      : new Uint8Array(response.bytes);
    if (bytes.byteLength !== indices.length * POSTER_HASH_BYTES) {
      throw new RangeError('Worker returned an invalid poster batch size.');
    }
    for (let position = 0; position < indices.length; position += 1) {
      cache.set(`p:${indices[position]}`, toPosterHash(bytes, position * POSTER_HASH_BYTES));
    }
  }

  function queueMissingData(visibleIndices) {
    if (!workerClient || destroyed || visibleIndices.length === 0) return;
    const activeWorkerClient = workerClient;

    if (!titleBatchPending) {
      const missingTitles = [];
      for (let position = 0; position < visibleIndices.length; position += 1) {
        const index = visibleIndices[position];
        if (!cache.has(`t:${index}`)) missingTitles.push(index);
      }
      if (missingTitles.length) {
        titleBatchPending = true;
        const batch = Uint32Array.from(missingTitles);
        activeWorkerClient.request('getTitles', { indices: batch }).then((response) => {
          if (activeWorkerClient !== workerClient || response.type !== 'titles:result') return;
          cacheTitles(missingTitles, response);
        }).catch((error) => {
          if (activeWorkerClient !== workerClient) return;
          for (const index of missingTitles) cache.set(`t:${index}`, 'Título indisponível');
          if (!destroyed) consoleRef.error('Falha ao obter títulos:', error);
        }).finally(() => {
          if (activeWorkerClient !== workerClient) return;
          titleBatchPending = false;
          scheduleRender();
        });
      }
    }

    if (postersReady && !posterBatchPending) {
      const missingPosters = [];
      for (let position = 0; position < visibleIndices.length; position += 1) {
        const index = visibleIndices[position];
        if (!cache.has(`p:${index}`)) missingPosters.push(index);
      }
      if (missingPosters.length) {
        posterBatchPending = true;
        const batch = Uint32Array.from(missingPosters);
        activeWorkerClient.request('getPosters', { indices: batch }).then((response) => {
          if (activeWorkerClient !== workerClient || response.type !== 'posters:result') return;
          cachePosters(missingPosters, response);
        }).catch((error) => {
          if (activeWorkerClient !== workerClient) return;
          for (const index of missingPosters) cache.set(`p:${index}`, null);
          if (!destroyed) consoleRef.error('Falha ao obter hashes de pôster:', error);
        }).finally(() => {
          if (activeWorkerClient !== workerClient) return;
          posterBatchPending = false;
          scheduleRender();
        });
      }
    }
  }


  function renderWindow() {
    if (destroyed) return;
    const dimensions = cardDimensions();
    const bounds = root.getBoundingClientRect();
    const scrollTop = windowRef?.scrollY ?? windowRef?.pageYOffset ?? 0;
    const viewportHeight = windowRef?.innerHeight ?? documentRef.documentElement.clientHeight;
    const gridTop = bounds.top + scrollTop;
    const geometry = computeGridGeometry({
      itemCount: items.length,
      containerWidth: root.clientWidth,
      cardWidth: dimensions.width,
      cardHeight: dimensions.height,
      columnGap: dimensions.columnGap,
      rowGap: dimensions.rowGap,
      scrollTop,
      viewportHeight,
      gridTop,
      overscanRows: OVERSCAN_ROWS,
    });
    lastGeometry = geometry;
    runtimeStyles.setSpacerHeight(geometry.totalHeight);
    ensurePool(geometry.poolSize);

    const visibleIndices = [];
    for (let slot = 0; slot < geometry.poolSize; slot += 1) {
      const position = geometry.startIndex + slot;
      const node = pool[slot];
      if (position >= geometry.endIndex) {
        clearCard(node);
        continue;
      }
      const catalogIndex = items[position];
      updateNode(node, position, catalogIndex, geometry, dimensions);
      visibleIndices.push(catalogIndex);
    }
    if (firstBatch && items.length > 0) firstBatch = false;
    queueMissingData(visibleIndices);
    for (const resolve of renderWaiters) resolve(true);
    renderWaiters.clear();
  }

  // Hover intent: resting the pointer on the poster or the title for 2 s
  // shows the synopsis overlay. The shard fetch starts on entry, so it is
  // normally ready when the timer fires; without a synopsis, a truncated
  // title still expands in place (the previous tooltip behavior).
  let tipTimer = null;
  let tipCard = null;
  let tipIndex = -1;
  function closeTip() {
    if (tipTimer !== null) clearTimeout(tipTimer);
    tipTimer = null;
    tipCard?.classList.remove('is-tip-open', 'is-synopsis-open');
    const synopsis = tipCard?.querySelector?.('.movie-card__synopsis');
    if (synopsis) { synopsis.hidden = true; synopsis.textContent = ''; }
    tipCard = null;
    tipIndex = -1;
  }
  function onCardOver(event) {
    const zone = event.target?.closest?.('.movie-card__poster, .movie-card__title');
    if (!zone || !root.contains(zone)) return;
    const card = zone.closest('.movie-card');
    const index = Number(card?.dataset.index);
    if (!card || card.hidden || !Number.isInteger(index) || index < 0) return;
    if (card === tipCard && index === tipIndex) return;
    closeTip();
    tipCard = card;
    tipIndex = index;
    const synopsisPromise = typeof getSynopsis === 'function'
      ? Promise.resolve().then(() => getSynopsis(index)).catch(() => null)
      : Promise.resolve(null);
    tipTimer = setTimeout(async () => {
      tipTimer = null;
      const text = await synopsisPromise;
      if (destroyed || tipCard !== card || tipIndex !== index || card.hidden
        || card.dataset.index !== String(index)) return;
      if (text) {
        const synopsis = card.querySelector('.movie-card__synopsis');
        synopsis.textContent = text;
        synopsis.hidden = false;
        card.classList.add('is-synopsis-open');
        return;
      }
      const title = card.querySelector('.movie-card__title');
      if (title && (title.scrollHeight > title.clientHeight + 1 || title.scrollWidth > title.clientWidth + 1)) {
        card.classList.add('is-tip-open');
      }
    }, TITLE_TOOLTIP_DELAY_MS);
  }
  function onCardOut(event) {
    const zone = event.target?.closest?.('.movie-card__poster, .movie-card__title');
    if (!zone) return;
    if (event.relatedTarget && zone.contains(event.relatedTarget)) return;
    // The synopsis overlay sits on top of the poster: moving the pointer
    // onto it (which happens as soon as a long synopsis opens under the
    // cursor) must not close the tip, or it flickers every 2 s. Leaving
    // the card altogether still closes it (onCardLeave below).
    const card = zone.closest('.movie-card');
    if (event.relatedTarget && card?.contains(event.relatedTarget)) return;
    closeTip();
  }
  function onCardLeave(event) {
    if (!tipCard) return;
    const card = event.target?.closest?.('.movie-card');
    if (card !== tipCard) return;
    if (event.relatedTarget && card.contains(event.relatedTarget)) return;
    closeTip();
  }
  root.addEventListener('mouseover', onCardOver);
  root.addEventListener('mouseout', onCardOut);
  root.addEventListener('mouseout', onCardLeave);

  function onScroll(event) {
    // Scrolling inside the synopsis overlay is reading, not leaving.
    if (event?.target?.closest?.('.movie-card__synopsis')) return;
    closeTip(); scheduleRender();
  }
  function onResize() { scheduleRender(); }

  windowRef?.addEventListener?.('scroll', onScroll, { passive: true });
  windowRef?.addEventListener?.('resize', onResize, { passive: true });
  if (typeof ResizeObserverCtor === 'function') {
    resizeObserver = new ResizeObserverCtor(onResize);
    resizeObserver.observe(root);
  }

  function afterRender() {
    return new Promise((resolve) => {
      if (destroyed) {
        resolve(false);
        return;
      }
      renderWaiters.add(resolve);
      if (animationFrame === null) scheduleRender();
    });
  }

  function setItems(nextItems) {
    if (destroyed) return;
    if (!(nextItems instanceof Uint32Array)) throw new TypeError('Grid items must be a Uint32Array of catalog indices.');
    items = nextItems;
    scheduleRender();
  }

  function setWorkerClient(nextWorkerClient) {
    if (destroyed) return;
    workerClient = nextWorkerClient;
    titleBatchPending = false;
    posterBatchPending = false;
    cache.clear();
    scheduleRender();
  }

  function setPostersReady(ready = true) {
    if (destroyed) return;
    postersReady = Boolean(ready);
    scheduleRender();
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    closeTip();
    root.removeEventListener('mouseover', onCardOver);
    root.removeEventListener('mouseout', onCardOut);
    root.removeEventListener('mouseout', onCardLeave);
    windowRef?.removeEventListener?.('scroll', onScroll);
    windowRef?.removeEventListener?.('resize', onResize);
    resizeObserver?.disconnect();
    resizeObserver = null;
    if (animationFrame !== null) cancelFrame(animationFrame);
    animationFrame = null;
    for (const node of pool) {
      clearCard(node);
      node.image.removeEventListener('error', node.onImageError);
      node.surface.removeEventListener('animationend', node.onAnimationEnd);
      node.article.remove();
    }
    pool.length = 0;
    cache.clear();
    titleBatchPending = false;
    posterBatchPending = false;
    for (const resolve of renderWaiters) resolve(false);
    renderWaiters.clear();
    items = new Uint32Array(0);
    cardColumns = null;
    workerClient = null;
    root.replaceChildren();
    runtimeStyles.destroy();
    lastGeometry = null;
  }

  renderWindow();

  return Object.freeze({ setItems, setWorkerClient, setPostersReady, afterRender, destroy, getNodeCount: () => pool.length, getGeometry: () => lastGeometry });
}

export { computeGridGeometry, borderTierClassFromFlags, LruCache };
