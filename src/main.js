
import { createStore } from './core/store.js';
import { createUrlState } from './core/url-state.js';
import { createFilterScheduler } from './core/filter-scheduler.js';
import { createDefaultFilterState } from './domain/filters/engine.js';
import { createCatalogLoader } from './data/catalog-loader.js';
import { createFiltersPanel } from './components/filters/index.js';
import { createMovieGrid } from './components/movie-grid/index.js';
import { createServiceWorkerUpdates } from './core/sw-updates.js';

export function createCatalogWorkerClient(worker) {
  let requestSequence = 0;
  let destroyed = false;
  const pending = new Map();

  function onMessage(event) {
    const message = event.data ?? {};
    const entry = pending.get(message.requestId);
    if (!entry) return;
    pending.delete(message.requestId);
    if (message.type === 'error') {
      const error = new Error(message.error?.message ?? 'Catalog worker failed.');
      error.name = message.error?.name ?? 'WorkerError';
      error.code = message.error?.code ?? 'WORKER_ERROR';
      entry.reject(error);
    } else {
      entry.resolve(message);
    }
  }

  function onError(event) {
    const error = event.error ?? new Error(event.message ?? 'Catalog worker crashed.');
    for (const entry of pending.values()) entry.reject(error);
    pending.clear();
  }

  worker.addEventListener('message', onMessage);
  worker.addEventListener('error', onError);

  function request(type, payload = {}, transfer = []) {
    if (destroyed) return Promise.reject(new Error('Catalog worker client has been destroyed.'));
    const requestId = ++requestSequence;
    return new Promise((resolve, reject) => {
      pending.set(requestId, { resolve, reject });
      try {
        worker.postMessage({ type, requestId, ...payload }, transfer);
      } catch (error) {
        pending.delete(requestId);
        reject(error);
      }
    });
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    worker.removeEventListener('message', onMessage);
    worker.removeEventListener('error', onError);
    for (const entry of pending.values()) entry.reject(new Error('Catalog worker client destroyed.'));
    pending.clear();
    worker.terminate();
  }

  return Object.freeze({ request, destroy });
}

function copyCardData(columns) {
  // The catalog's large binary buffer is transferred to the worker. Only the
  // compact columns needed for the visible card face remain on the UI thread.
  return Object.freeze({
    votes: columns.votes.slice(),
    years: columns.years.slice(),
    ratings: columns.ratings.slice(),
    metascores: columns.metascores.slice(),
    flags: columns.flags.slice(),
  });
}

const KIND_TEXT = Object.freeze({
  movie: Object.freeze({
    one: 'filme', many: 'filmes', dataPath: '',
    search: 'Buscar filmes pelo título…', searchLabel: 'Buscar filmes por título',
    empty: 'Nenhum filme com esses filtros.', filters: 'Filtros de filmes',
  }),
  series: Object.freeze({
    one: 'série', many: 'séries', dataPath: 'series/',
    search: 'Buscar séries pelo título…', searchLabel: 'Buscar séries por título',
    empty: 'Nenhuma série com esses filtros.', filters: 'Filtros de séries',
  }),
});

function readKind(windowRef) {
  try {
    return new URLSearchParams(String(windowRef?.location?.search ?? '').replace(/^\?/, '')).get('t') === 's' ? 'series' : 'movie';
  } catch {
    return 'movie';
  }
}

function pluralizeTitles(count, kind) {
  const text = KIND_TEXT[kind];
  return `${count.toLocaleString('pt-BR')} ${count === 1 ? text.one : text.many}`;
}

/** Browser application bootstrap. All resources have an explicit destroy path. */
export async function startClient({
  baseUrl = '/data/',
  fetchImpl = globalThis.fetch,
  // Injection seam for tests. A factory (not a Worker constructor) keeps a
  // single literal `new Worker(new URL(...))` below, which is the only form
  // Vite bundles; a second constructor expression emitted a duplicate,
  // unbundled worker chunk into dist/.
  createWorker = null,
  windowRef = globalThis.window,
  documentRef = globalThis.document,
  ResizeObserverCtor = globalThis.ResizeObserver,
  consoleRef = globalThis.console,
  signal,
} = {}) {
  if (!documentRef) throw new Error('A document is required to start the application.');

  const countNode = documentRef.getElementById('catalog-count');
  const errorBox = documentRef.getElementById('load-error');
  const errorMessage = documentRef.getElementById('load-error-message');
  const retryButton = documentRef.getElementById('retry-button');
  const skeleton = documentRef.getElementById('catalog-skeleton');
  const emptyState = documentRef.getElementById('empty-state');
  const gridRoot = documentRef.getElementById('movie-grid');
  const filtersRoot = documentRef.getElementById('filters-root');
  const filtersTop = documentRef.getElementById('filters-top');
  const searchForm = documentRef.getElementById('search-form');
  const searchInput = documentRef.getElementById('movie-search');
  const kindTabs = documentRef.getElementById('kind-tabs');

  for (const [name, element] of Object.entries({ kindTabs, countNode, errorBox, errorMessage, retryButton, skeleton, emptyState, gridRoot, filtersRoot, filtersTop, searchForm, searchInput })) {
    if (!element) throw new Error(`Required UI element #${name} is missing from index.html.`);
  }

  let kind = readKind(windowRef);
  const joinBase = (selected) => `${baseUrl}${KIND_TEXT[selected].dataPath}`;
  let loader = createCatalogLoader({ baseUrl: joinBase(kind), fetchImpl, idleWindow: windowRef });
  const store = createStore(createDefaultFilterState());
  const urlState = createUrlState(store, { windowRef, getKind: () => kind });
  const searchLabel = documentRef.querySelector('label[for="movie-search"]');

  function applyKindTexts() {
    const text = KIND_TEXT[kind];
    searchInput.placeholder = text.search;
    if (searchLabel) searchLabel.textContent = text.searchLabel;
    emptyState.textContent = text.empty;
    filtersRoot.setAttribute('aria-label', text.filters);
    for (const button of kindTabs.querySelectorAll('[data-kind]')) {
      button.setAttribute('aria-pressed', String(button.dataset.kind === kind));
    }
  }
  applyKindTexts();
  const filtersPanel = createFiltersPanel(filtersRoot, store, {
    topRoot: filtersTop,
    windowRef,
    // After a genre click, bring the first row of movies back into view.
    onGenreChange() {
      const top = gridRoot.getBoundingClientRect().top + (windowRef.scrollY ?? 0) - 16;
      if ((windowRef.scrollY ?? 0) > top) windowRef.scrollTo?.(0, Math.max(0, top));
    },
  });

  let worker = null;
  let workerClient = null;
  let grid = null;
  let scheduler = null;
  let destroyed = false;
  let hasAttemptedLoad = false;
  let loadToken = 0;

  function updateSearchValue(state) {
    if (searchInput.value !== state.search) searchInput.value = state.search;
  }

  const unsubscribeSearch = store.subscribe(updateSearchValue);
  updateSearchValue(store.get());

  function onSearchInput() {
    const previous = store.get();
    store.set({ ...previous, search: searchInput.value });
  }

  function onSearchSubmit(event) {
    event.preventDefault();
    onSearchInput();
  }

  function setLoadingState() {
    countNode.textContent = 'Carregando catálogo…';
    errorBox.hidden = true;
    emptyState.hidden = true;
    skeleton.hidden = false;
    gridRoot.hidden = true;
  }

  function showLoadError(error) {
    skeleton.hidden = true;
    gridRoot.hidden = true;
    errorBox.hidden = false;
    errorMessage.textContent = kind === 'series'
      ? `Não foi possível carregar as séries. Se elas ainda não foram publicadas, rode o workflow de atualização. ${error?.message ?? ''}`.trim()
      : `Não foi possível carregar o catálogo. ${error?.message ?? 'Erro desconhecido.'}`;
    countNode.textContent = 'Catálogo indisponível';
    consoleRef.error('Falha ao carregar At Home Movie Explorer:', error);
  }

  function updateResults(indices) {
    if (destroyed) return;
    grid.setItems(indices);
    countNode.textContent = pluralizeTitles(indices.length, kind);
    emptyState.hidden = indices.length !== 0;
    gridRoot.hidden = indices.length === 0;
  }

  async function applyCurrentFilters() {
    if (!workerClient || !grid || destroyed) return;
    const activeClient = workerClient;
    try {
      const result = await activeClient.request('filter', { state: store.get() });
      if (destroyed || activeClient !== workerClient || result.type !== 'filter:result') return;
      updateResults(result.indices);
    } catch (error) {
      if (!destroyed) {
        consoleRef.error('Falha ao aplicar filtros:', error);
        countNode.textContent = 'Não foi possível filtrar o catálogo';
      }
    }
  }

  async function loadPosters(activeLoader, activeWorkerClient, activeGrid, activeSignal) {
    try {
      const postersBuffer = await activeLoader.loadPostersAfterIdle({ signal: activeSignal });
      if (destroyed || activeWorkerClient !== workerClient) return;
      await activeWorkerClient.request('init', { postersBuffer }, [postersBuffer]);
      if (!destroyed && activeGrid === grid) activeGrid.setPostersReady(true);
    } catch (error) {
      if (!destroyed && error?.name !== 'AbortError') {
        consoleRef.warn('Pôsteres indisponíveis; os cards usarão placeholders.', error);
      }
    }
  }

  async function loadCatalog({ retry = false } = {}) {
    if (destroyed) return;
    const token = ++loadToken;
    const stale = () => destroyed || token !== loadToken;
    setLoadingState();
    if (workerClient) {
      workerClient.destroy();
      workerClient = null;
      worker = null;
    } else if (worker) {
      worker.terminate();
      worker = null;
    }
    grid?.destroy();
    grid = null;

    try {
      if (!createWorker && typeof globalThis.Worker !== 'function') {
        throw new Error('Este navegador não oferece suporte a Web Workers, necessários para processar o catálogo.');
      }
      const loaded = retry || hasAttemptedLoad
        ? await loader.retry({ signal })
        : await loader.load({ signal });
      if (stale()) return;
      hasAttemptedLoad = true;
      const cardData = copyCardData(loaded.columns);
      worker = createWorker
        ? createWorker()
        : new Worker(new URL('./workers/catalog.worker.js', import.meta.url), { type: 'module' });
      workerClient = createCatalogWorkerClient(worker);
      const activeWorkerClient = workerClient;
      await activeWorkerClient.request('init', {
        catalogBuffer: loaded.catalogBuffer,
        titlesText: loaded.titlesText,
      }, [loaded.catalogBuffer]);
      if (stale()) { activeWorkerClient.destroy(); return; }
      loader.releaseMainThreadCopies();

      gridRoot.hidden = false;
      const activeLoader = loader;
      grid = createMovieGrid(gridRoot, {
        workerClient: activeWorkerClient,
        cardData,
        getSynopsis: (index) => activeLoader.loadSynopsis(index),
        consoleRef,
        windowRef,
        ResizeObserverCtor,
        documentRef,
      });

      let firstFilter;
      let requestedState;
      do {
        requestedState = store.get();
        firstFilter = await activeWorkerClient.request('filter', { state: requestedState });
        if (stale() || activeWorkerClient !== workerClient) return;
        // Controls remain usable while assets load. If the state changed during
        // the initial scan, repeat with the newest state before revealing results.
      } while (firstFilter.type !== 'filter:result' || store.get() !== requestedState);
      updateResults(firstFilter.indices);
      skeleton.hidden = true;
      errorBox.hidden = true;

      if (!scheduler) scheduler = createFilterScheduler(store, applyCurrentFilters);
      await grid.afterRender();
      if (!destroyed && activeWorkerClient === workerClient) {
        void loadPosters(loader, activeWorkerClient, grid, signal);
      }
    } catch (error) {
      if (error?.name === 'AbortError' || stale()) return;
      showLoadError(error);
    }
  }

  function onRetryClick() {
    void loadCatalog({ retry: true });
  }

  function switchKind(nextKind) {
    if (destroyed || nextKind === kind || !Object.hasOwn(KIND_TEXT, nextKind)) return;
    kind = nextKind;
    applyKindTexts();
    // The text search belongs to one list; the other filters are kept.
    store.set({ ...store.get(), search: '' });
    // Release the previous dataset (worker, grid, buffers) before loading the other one.
    loader.destroy();
    loader = createCatalogLoader({ baseUrl: joinBase(kind), fetchImpl, idleWindow: windowRef });
    hasAttemptedLoad = false;
    urlState.sync();
    windowRef.scrollTo?.(0, 0);
    void loadCatalog();
  }

  function onKindTabClick(event) {
    const button = event.target?.closest?.('[data-kind]');
    if (button && kindTabs.contains(button)) switchKind(button.dataset.kind);
  }

  kindTabs.addEventListener('click', onKindTabClick);
  searchInput.addEventListener('input', onSearchInput);
  searchForm.addEventListener('submit', onSearchSubmit);
  retryButton.addEventListener('click', onRetryClick);
  signal?.addEventListener('abort', onExternalAbort, { once: true });

  function onExternalAbort() { destroy(); }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    scheduler?.destroy();
    scheduler = null;
    unsubscribeSearch();
    searchInput.removeEventListener('input', onSearchInput);
    searchForm.removeEventListener('submit', onSearchSubmit);
    retryButton.removeEventListener('click', onRetryClick);
    kindTabs.removeEventListener('click', onKindTabClick);
    signal?.removeEventListener('abort', onExternalAbort);
    filtersPanel.destroy();
    grid?.destroy();
    grid = null;
    urlState.destroy();
    store.destroy();
    if (workerClient) workerClient.destroy();
    else worker?.terminate();
    workerClient = null;
    worker = null;
    loader.destroy();
    errorBox.hidden = true;
  }

  await loadCatalog();
  return Object.freeze({ store, get loader() { return loader; }, get kind() { return kind; }, switchKind, get workerClient() { return workerClient; }, get grid() { return grid; }, retry: onRetryClick, destroy });
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const startupController = new AbortController();
  let activeRuntime = null;
  const serviceWorkerUpdates = createServiceWorkerUpdates({ windowRef: window, documentRef: document, navigatorRef: navigator });
  const onPageHide = () => {
    serviceWorkerUpdates.destroy();
    startupController.abort();
    activeRuntime?.destroy();
    activeRuntime = null;
  };
  window.addEventListener('pagehide', onPageHide, { once: true });
  startClient({ signal: startupController.signal }).then((runtime) => {
    activeRuntime = runtime;
    if (startupController.signal.aborted) activeRuntime.destroy();
  }).catch((error) => {
    window.removeEventListener('pagehide', onPageHide);
    if (error.name !== 'AbortError') console.error('At Home Movie Explorer não inicializou:', error);
  });
}
