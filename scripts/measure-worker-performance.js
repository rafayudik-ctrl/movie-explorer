import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { GENRE_NAMES } from '../src/config/app.config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const COUNT = 30_000;
const ITERATIONS = 5;
const COMEDY_BIT = (1 << GENRE_NAMES.indexOf('Comedy')) >>> 0;
const ACTION_BIT = (1 << GENRE_NAMES.indexOf('Action')) >>> 0;
const DRAMA_BIT = (1 << GENRE_NAMES.indexOf('Drama')) >>> 0;

function createSyntheticColumns() {
  const columns = {
    count: COUNT,
    ids: new Uint32Array(COUNT),
    votes: new Uint32Array(COUNT),
    genres: new Uint32Array(COUNT),
    years: new Uint16Array(COUNT),
    ratings: new Uint8Array(COUNT),
    metascores: new Uint8Array(COUNT),
    flags: new Uint8Array(COUNT),
  };
  for (let index = 0; index < COUNT; index += 1) {
    columns.ids[index] = index + 1;
    columns.votes[index] = 3_000 + ((index * 7919) % 500_000);
    columns.genres[index] = (index % 5 === 0) ? COMEDY_BIT : ((index % 2 === 0) ? ACTION_BIT : DRAMA_BIT);
    columns.years[index] = 1975 + (index % 52);
    columns.ratings[index] = 50 + (index % 51);
    columns.metascores[index] = index % 4 === 0 ? 0 : index % 101;
    const sequel = index % 9 === 0 ? 0b00000100 : 0;
    const age = (index % 3) << 3;
    columns.flags[index] = sequel | age;
  }
  return columns;
}

function waitForWorker(worker, message, transfer) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      worker.off('message', onMessage);
      reject(error);
    };
    const onMessage = (result) => {
      worker.off('error', onError);
      resolve(result);
    };
    worker.once('error', onError);
    worker.once('message', onMessage);
    worker.postMessage(message, transfer);
  });
}

async function main() {
  const columns = createSyntheticColumns();
  const transfer = ['ids', 'votes', 'genres', 'years', 'ratings', 'metascores', 'flags'].map((key) => columns[key].buffer);
  const worker = new Worker(path.join(ROOT, 'scripts/performance/filter-worker.js'));
  const startRoundTrip = performance.now();
  try {
    const result = await waitForWorker(worker, {
      columns,
      state: {
        genres: ['Action', 'Drama'],
        sequels: false,
        antiComedy: true,
        year: { min: 1985, max: 2025 },
        age: { free: true, teen: true, adult: true },
        search: '',
      },
      iterations: ITERATIONS,
    }, transfer);
    const roundTripMs = performance.now() - startRoundTrip;
    const sorted = [...result.samples].sort((a, b) => a - b);
    const medianMs = sorted[Math.floor(sorted.length / 2)];
    console.log(JSON.stringify({
      environment: `Node ${process.version} worker_threads (shared filter engine; not a browser measurement)`,
      records: COUNT,
      iterations: ITERATIONS,
      matched: result.resultCount,
      workerFilterMs: result.samples.map((value) => Number(value.toFixed(3))),
      medianWorkerFilterMs: Number(medianMs.toFixed(3)),
      initialTransferAndRoundTripMs: Number(roundTripMs.toFixed(3)),
    }, null, 2));
  } finally {
    await worker.terminate();
  }
}

main().catch((error) => {
  console.error(`Worker performance measurement failed: ${error.stack ?? error.message}`);
  process.exitCode = 1;
});
