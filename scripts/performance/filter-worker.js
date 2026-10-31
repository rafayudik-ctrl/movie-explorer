import { parentPort } from 'node:worker_threads';
import { performance } from 'node:perf_hooks';
import { CLIENT_CONFIG } from '../../src/config/app.config.js';
import { filterIndices } from '../../src/domain/filters/engine.js';

parentPort.on('message', async ({ columns, state, iterations }) => {
  const samples = [];
  let resultCount = 0;
  for (let index = 0; index < iterations; index += 1) {
    const started = performance.now();
    const result = await filterIndices(columns, state, { yieldEvery: CLIENT_CONFIG.filterYieldEvery });
    samples.push(performance.now() - started);
    resultCount = result.length;
  }
  parentPort.postMessage({ samples, resultCount });
});
