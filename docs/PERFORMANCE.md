# Performance measurements

Measurements below are from this execution environment, not estimates. Values that require a production Vite build, real catalog data or a browser are explicitly marked as not measured.

## Filter throughput — 30,000 synthetic records

Command: `npm run measure:worker` (script: `scripts/measure-worker-performance.js`). The benchmark transfers seven typed columns to a Node.js `worker_threads` worker and runs the same `filterIndices()` engine used by `catalog.worker.js`, with the same configured worker yield interval. It uses a deterministic synthetic catalog and does not access the network.

| Measurement | Result |
|---|---:|
| Runtime | Node.js v22.16.0 `worker_threads` |
| Records | 30,000 |
| Repetitions | 5 |
| Matching records | 16,821 |
| Worker-side filter samples | 20.537, 17.164, 16.741, 16.510, 16.923 ms |
| Median worker-side filter | **16.923 ms** |
| Initial transfer/round-trip | 126.083 ms |

The transfer/round-trip includes worker startup/scheduling and is not the steady-state filter time. This is a Node worker-thread measurement of the shared engine, **not** a measurement of the browser's Web Worker implementation, browser scheduling, rendering or mobile hardware. Re-run with `npm run measure:worker` on the deployment hardware/browser for a direct client measurement.

## Raw / gzip / Brotli file sizes

The following static files were generated and measured locally using Node's `gzipSync(level: 9)` and `brotliCompressSync`. Sizes are bytes.

| Static file | Raw | gzip |
|---|---:|---:|
| `public/sw.js` | 6,853 | 2,154 |
| `public/_headers` | 756 | 329 |
| `public/manifest.webmanifest` | 544 | 275 |
| `public/icons/icon-192.png` | 19,675 | 19,662 |
| `public/icons/icon-512.png` | 54,008 | 53,406 |

Icons are only fetched on install/apple-touch, not on first paint; they were
re-encoded losslessly (pixel-identical) on 2026-12-26, saving ~25 KB total.

Production bundle measured 2026-12-26 with Vite 6.4.6 (`npm run build` +
`npm run check:budgets`, Node 24):

| Built asset | Raw | gzip | Brotli | Budget (gzip) |
|---|---:|---:|---:|---:|
| Initial JS | 49,285 | 16,923 | 15,196 | 25 KiB |
| Catalog worker (lazy JS) | 14,090 | 4,838 | 4,394 | 8 KiB |
| CSS | 12,772 | 3,495 | 3,060 | 10 KiB |

The lazy/worker chunk is budget-checked separately since 2026-12-26: before
that, a second `new WorkerCtor(new URL(...))` expression made Vite emit a
duplicate, unbundled worker chunk (~6.4 KB) into `dist/` that no budget saw.

The following output sizes come from the temporary **synthetic CI fixture** (2 movies); they are not production catalog measurements:

| Fixture file | Raw | gzip | Brotli |
|---|---:|---:|---:|
| `catalog.bin` | 70 | 67 | 55 |
| `titles.txt` | 22 | 37 | 26 |
| `posters.bin` | 54 | 35 | 23 |

**Still not measured:** the real catalog+titles size, because `public/data/`
contains no production manifest in this checkout. `scripts/check-budgets.js`
measures it after a real data build (warning 300 KiB / hard fail 500 KiB gzip)
and reports it as “not measured” when the manifest is absent; fixtures are
not substituted.

## Virtualized DOM node count

**Not measured here:** Chromium is installed, but a headless Playwright attempt to load the temporary fixture site over loopback was blocked by the environment (`net::ERR_BLOCKED_BY_ADMINISTRATOR`); the HTTP server was also unreachable from the browser process. Therefore no actual browser DOM node count is claimed. A unit test verifies that `computeGridGeometry()` returns a viewport-bounded pool size independent of catalog length, but that is not a count of actual browser DOM nodes.

Manual measurement after serving a real catalog:

1. Open DevTools Console and run `document.querySelectorAll('#movie-grid .movie-card').length` at the top of the list.
2. Record the count, scroll to approximately 25%, 50%, 75% and the final row, and repeat the command at each point.
3. The count should remain stable for a fixed viewport and column count; it may change after resizing the viewport because the number of visible rows/columns changes.
4. Repeat at 360 CSS pixels and on a modest mobile device. Confirm only the viewport plus the configured overscan is represented by card nodes.

## Heap snapshot / leak check procedure

A heap snapshot was **not captured** in this environment. To check retained nodes in Chrome/Edge DevTools:

1. Open the production site with a real catalog, wait for titles and posters to settle, then open **Memory** and take a baseline Heap snapshot.
2. In **Performance monitor**, note JS heap size and DOM node count. Scroll from top to bottom and back several times; apply/clear filters repeatedly and open/close the mobile filter panel.
3. Force garbage collection (DevTools must have the relevant option enabled), wait for network activity to settle, and take a second Heap snapshot.
4. Repeat the interaction cycle and take a third snapshot. Compare snapshots by **Comparison** and inspect detached `HTMLImageElement`, `article.movie-card`, event-listener closures, `Uint32Array`/`ArrayBuffer` instances and worker message/request maps.
5. Retained card-node counts should plateau at the virtualized pool size. Old posters should not remain referenced after a card is recycled (`src`/`srcset` are removed), and destroyed runtime instances should not retain scroll/resize/message listeners or worker instances.
6. Repeat with CPU throttling 4× and network throttling. Record browser version, device, viewport, catalog count and before/after heap sizes when filling in this document.

## Interpretation

The repository has automated tests for geometry, LRU capacity, listener teardown, store subscriptions, loader aborts, Worker protocol lifecycle and filter behavior. Those checks reduce risk but do not replace browser profiling. No browser heap, actual DOM count, 4× CPU trace, real dataset bundle size or mobile-device measurement is claimed as passed in this report.
