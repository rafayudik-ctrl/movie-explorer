import { DATA_PIPELINE_CONFIG } from '../../src/config/app.config.js';

export class RequestBudgetExceededError extends Error {
  constructor(provider) {
    super(`${provider} request budget exhausted.`);
    this.name = 'RequestBudgetExceededError';
    this.provider = provider;
  }
}

function redactSecrets(message) {
  return String(message).replace(/([?&](?:api[_-]?key|apikey|token|key)=)[^&\s]*/gi, '$1[redacted]');
}

export class HttpStatusError extends Error {
  constructor(provider, status, url, retryAfter = null, body = '') {
    super(`${provider} request failed with HTTP ${status}: ${redactSecrets(url)}`);
    this.body = body;
    this.name = 'HttpStatusError';
    this.provider = provider;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function createLimiter(maxConcurrent) {
  let active = 0;
  const waiting = [];
  return async function limit(task) {
    if (active >= maxConcurrent) await new Promise((resolve) => waiting.push(resolve));
    active += 1;
    try {
      return await task();
    } finally {
      active -= 1;
      waiting.shift()?.();
    }
  };
}

function retryDelay(error, attempt, baseDelayMs, maxDelayMs) {
  if (error instanceof HttpStatusError && error.status === 429 && error.retryAfter) {
    const seconds = Number(error.retryAfter);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1_000);
    const date = Date.parse(error.retryAfter);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }
  return Math.min(maxDelayMs, baseDelayMs * (2 ** attempt));
}

async function readErrorBody(response) {
  try {
    return (await response.text()).slice(0, 300);
  } catch {
    return '';
  }
}

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function isTransportError(error) {
  if (error?.name === 'AbortError' || error?.name === 'TimeoutError') return true;
  const codes = new Set(['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', 'UND_ERR_SOCKET', 'ERR_STREAM_PREMATURE_CLOSE']);
  let current = error;
  while (current) {
    if (codes.has(current.code)) return true;
    current = current.cause;
  }
  return false;
}

/** A bounded, retrying HTTP client. Counters include every attempted HTTP call. */
export function createHttpClient({
  provider,
  fetchImpl = globalThis.fetch,
  maxConcurrent = DATA_PIPELINE_CONFIG.concurrency,
  timeoutMs = DATA_PIPELINE_CONFIG.requestTimeoutMs,
  retryAttempts = DATA_PIPELINE_CONFIG.retryAttempts,
  retryBaseDelayMs = DATA_PIPELINE_CONFIG.retryBaseDelayMs,
  retryMaxDelayMs = DATA_PIPELINE_CONFIG.retryMaxDelayMs,
  maxCalls = Number.POSITIVE_INFINITY,
  headers = {},
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required.');
  const limit = createLimiter(maxConcurrent);
  const stats = { calls: 0, attempts: 0, successes: 0, failures: 0, retries: 0, errors: [] };

  async function execute(url, requestOptions, consumeResponse) {
    if (stats.calls >= maxCalls) throw new RequestBudgetExceededError(provider);
    stats.calls += 1;

    return limit(async () => {
      let lastError;
      for (let attempt = 0; attempt <= retryAttempts; attempt += 1) {
        stats.attempts += 1;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), timeoutMs);
        let responseReceived = false;
        try {
          const response = await fetchImpl(url, {
            ...requestOptions,
            headers: { ...headers, ...(requestOptions.headers ?? {}) },
            signal: controller.signal,
          });
          if (response.status === 429 || response.status >= 500) {
            const statusError = new HttpStatusError(provider, response.status, url, response.headers.get('retry-after'), await readErrorBody(response));
            throw statusError;
          }
          if (!response.ok) {
            const statusError = new HttpStatusError(provider, response.status, url, null, await readErrorBody(response));
            throw statusError;
          }
          responseReceived = true;
          const data = await consumeResponse(response, controller.signal);
          stats.successes += 1;
          return data;
        } catch (error) {
          if (typeof error?.message === 'string') {
            try { error.message = redactSecrets(error.message); } catch { /* immutable native error */ }
          }
          lastError = error;
          const retryable = isTransportError(error) || (!responseReceived && (
            error instanceof HttpStatusError && (error.status === 429 || error.status >= 500)
            || !(error instanceof HttpStatusError)
          ));
          if (!retryable || attempt === retryAttempts) break;
          stats.retries += 1;
          await sleep(retryDelay(error, attempt, retryBaseDelayMs, retryMaxDelayMs));
        } finally {
          clearTimeout(timeout);
        }
      }
      stats.failures += 1;
      if (stats.errors.length < 20) stats.errors.push(lastError?.message ?? String(lastError));
      throw lastError;
    });
  }

  async function getJson(url, requestOptions = {}) {
    return execute(url, requestOptions, (response) => response.json());
  }

  async function consumeResponse(url, consumer, requestOptions = {}) {
    if (typeof consumer !== 'function') throw new TypeError('consumeResponse requires a callback.');
    return execute(url, requestOptions, consumer);
  }

  return Object.freeze({ getJson, consumeResponse, stats, get remainingCalls() { return Math.max(0, maxCalls - stats.calls); } });
}
