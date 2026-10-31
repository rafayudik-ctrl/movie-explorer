import test from 'node:test';
import assert from 'node:assert/strict';
import { createServiceWorkerUpdates } from '../../src/core/sw-updates.js';

class FakeElement extends EventTarget {
  constructor(tagName) {
    super();
    this.tagName = tagName;
    this.children = [];
    this.attributes = {};
    this.className = '';
    this.textContent = '';
    this.type = '';
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  append(...nodes) { this.children.push(...nodes); }
  remove() {
    this.removed = true;
    if (this.parent?.children) this.parent.children = this.parent.children.filter((child) => child !== this);
  }
  click() { this.dispatchEvent(new Event('click')); }
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test('service worker support is optional and unsupported browsers get a silent no-op', () => {
  const updates = createServiceWorkerUpdates({
    windowRef: {},
    documentRef: {},
    navigatorRef: {},
    logger: { debug() { throw new Error('must stay silent'); } },
  });
  assert.doesNotThrow(() => updates.destroy());
});

test('update banner requests skipWaiting only after the user confirms by clicking reload', async () => {
  let reloads = 0;
  const posted = [];
  const waitingWorker = { postMessage: (message) => posted.push(message) };
  const registration = new EventTarget();
  registration.waiting = waitingWorker;
  registration.installing = null;

  const serviceWorker = new EventTarget();
  serviceWorker.controller = {};
  serviceWorker.register = async () => registration;

  const body = {
    children: [],
    prepend(element) { element.parent = this; this.children.unshift(element); },
  };
  const documentRef = {
    body,
    readyState: 'complete',
    createElement: (tagName) => new FakeElement(tagName),
  };
  const windowRef = { location: { reload() { reloads += 1; } } };

  const updates = createServiceWorkerUpdates({ windowRef, documentRef, navigatorRef: { serviceWorker } });
  await flush();
  assert.equal(body.children.length, 1);
  const banner = body.children[0];
  assert.equal(banner.children[0].textContent, 'Atualização disponível.');
  assert.equal(banner.children[1].textContent, 'Recarregar');
  assert.deepEqual(posted, []);
  assert.equal(reloads, 0);

  banner.children[1].click();
  assert.deepEqual(posted, [{ type: 'SKIP_WAITING' }]);
  serviceWorker.dispatchEvent(new Event('controllerchange'));
  assert.equal(reloads, 1);

  updates.destroy();
  assert.equal(banner.removed, true);
  assert.equal(body.children.length, 0);
});

test('service worker registration is deferred until window load while message listeners are ready immediately', async () => {
  let registrations = 0;
  const serviceWorker = new EventTarget();
  serviceWorker.register = async () => { registrations += 1; return new EventTarget(); };
  const windowRef = new EventTarget();
  windowRef.location = { reload() {} };
  const body = { children: [], prepend(element) { element.parent = this; this.children.unshift(element); } };
  const documentRef = { readyState: 'interactive', body, createElement: (tag) => new FakeElement(tag) };
  const updates = createServiceWorkerUpdates({ windowRef, documentRef, navigatorRef: { serviceWorker } });
  assert.equal(registrations, 0);
  serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'CATALOG_UPDATE_AVAILABLE', version: 'new' } }));
  assert.equal(body.children.length, 1);
  windowRef.dispatchEvent(new Event('load'));
  await flush();
  assert.equal(registrations, 1);
  updates.destroy();
});
