/** Register the service worker after load and ask for explicit confirmation before skipWaiting. */
export function createServiceWorkerUpdates({
  windowRef = globalThis.window,
  documentRef = globalThis.document,
  navigatorRef = globalThis.navigator,
} = {}) {
  if (!windowRef || !documentRef || !navigatorRef?.serviceWorker) {
    return Object.freeze({ destroy() {} });
  }

  let destroyed = false;
  let registration = null;
  let banner = null;
  let reloadAfterControllerChange = false;
  let observedInstallingWorker = null;
  let loadListenerAttached = false;

  function removeBanner() {
    if (!banner) return;
    banner.button.removeEventListener('click', onReloadClick);
    banner.root.remove();
    banner = null;
  }

  function showBanner() {
    if (destroyed || banner || !documentRef.body) return;
    const root = documentRef.createElement('section');
    root.className = 'update-banner';
    root.setAttribute('role', 'status');
    root.setAttribute('aria-live', 'polite');
    const message = documentRef.createElement('p');
    message.className = 'update-banner__message';
    message.textContent = 'Atualização disponível.';
    const button = documentRef.createElement('button');
    button.className = 'update-banner__button';
    button.type = 'button';
    button.textContent = 'Recarregar';
    button.addEventListener('click', onReloadClick);
    root.append(message, button);
    documentRef.body.prepend(root);
    banner = { root, button };
  }

  function onReloadClick() {
    if (destroyed) return;
    reloadAfterControllerChange = true;
    const waiting = registration?.waiting ?? registration?.installing;
    if (waiting) {
      waiting.postMessage({ type: 'SKIP_WAITING' });
      return;
    }
    removeBanner();
    windowRef.location.reload();
  }

  function onMessage(event) {
    if (event.data?.type === 'CATALOG_UPDATE_AVAILABLE' || event.data?.type === 'SW_UPDATE_WAITING') {
      showBanner();
    }
  }

  function onControllerChange() {
    if (!reloadAfterControllerChange || destroyed) return;
    reloadAfterControllerChange = false;
    windowRef.location.reload();
  }

  function onWorkerStateChange() {
    if (observedInstallingWorker?.state === 'installed' && navigatorRef.serviceWorker.controller) {
      showBanner();
    }
  }

  function onUpdateFound() {
    observedInstallingWorker?.removeEventListener('statechange', onWorkerStateChange);
    observedInstallingWorker = registration?.installing ?? null;
    observedInstallingWorker?.addEventListener('statechange', onWorkerStateChange);
  }

  async function register() {
    try {
      registration = await navigatorRef.serviceWorker.register('/sw.js', { scope: '/' });
      if (destroyed) return;
      registration.addEventListener('updatefound', onUpdateFound);
      if (registration.waiting && navigatorRef.serviceWorker.controller) showBanner();
    } catch {
      // Offline support is progressive enhancement; registration failures are silent.
    }
  }

  function onWindowLoad() {
    loadListenerAttached = false;
    void register();
  }

  // Observe worker messages immediately, but do not register until window.load.
  navigatorRef.serviceWorker.addEventListener('message', onMessage);
  navigatorRef.serviceWorker.addEventListener('controllerchange', onControllerChange);
  if (documentRef.readyState === 'complete') void register();
  else {
    loadListenerAttached = true;
    windowRef.addEventListener('load', onWindowLoad, { once: true });
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (loadListenerAttached) windowRef.removeEventListener('load', onWindowLoad);
    loadListenerAttached = false;
    navigatorRef.serviceWorker.removeEventListener('message', onMessage);
    navigatorRef.serviceWorker.removeEventListener('controllerchange', onControllerChange);
    registration?.removeEventListener('updatefound', onUpdateFound);
    observedInstallingWorker?.removeEventListener('statechange', onWorkerStateChange);
    removeBanner();
    registration = null;
    observedInstallingWorker = null;
  }

  return Object.freeze({ destroy });
}
