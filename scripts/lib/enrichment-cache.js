import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { DATA_PIPELINE_CONFIG } from '../../src/config/app.config.js';

const DAY_MS = 86_400_000;

export async function readJsonCache(filePath) {
  try {
    const parsed = JSON.parse(await readFile(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`Cache must contain a JSON object: ${filePath}`);
    }
    return parsed;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error(`Cannot read cache ${filePath}: ${error.message}`, { cause: error });
  }
}

export async function writeJsonCache(filePath, data) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(data)}\n`, 'utf8');
  await rename(tempPath, filePath);
}

function firstKnownReleaseDate(entry, year) {
  const dates = (entry.releases ?? [])
    .map((release) => release.date)
    .filter((date) => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date))
    .sort();
  if (dates.length > 0) return Date.parse(`${dates[0]}T00:00:00Z`);
  if (Number.isInteger(year) && year > 0) return Date.parse(`${year}-01-01T00:00:00Z`);
  return null;
}

export function getCacheTtlMs(entry, year, now = Date.now()) {
  const releaseTimestamp = firstKnownReleaseDate(entry ?? {}, year);
  const ageDays = releaseTimestamp === null ? Number.POSITIVE_INFINITY : (now - releaseTimestamp) / DAY_MS;
  const ttlDays = ageDays < DATA_PIPELINE_CONFIG.recentReleaseWindowDays
    ? DATA_PIPELINE_CONFIG.recentReleaseTtlDays
    : DATA_PIPELINE_CONFIG.oldReleaseTtlDays;
  return ttlDays * DAY_MS;
}

export function isProviderCacheFresh(entry, provider, year, now = Date.now()) {
  if (!entry || typeof entry !== 'object') return false;
  const timestamp = Date.parse(entry[`${provider}FetchedAt`] ?? '');
  if (!Number.isFinite(timestamp) || timestamp > now) return false;
  return now - timestamp <= getCacheTtlMs(entry, year, now);
}

export function mergeEnrichment(previous, patch, now = new Date()) {
  const next = { ...(previous ?? {}), ...patch };
  next.fetchedAt = now.toISOString();
  return next;
}
