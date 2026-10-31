import { FILTERS } from './registry.js';

function cloneDefault(value) {
  if (Array.isArray(value)) return [...value];
  if (value && typeof value === 'object') return { ...value };
  return value;
}

export function createDefaultFilterState() {
  const state = {};
  for (const filter of FILTERS) state[filter.id] = cloneDefault(filter.defaults);
  return state;
}

/** Normalize known filter values only; unknown URL/state properties are ignored. */
export function normalizeFilterState(input = {}) {
  const state = {};
  for (const filter of FILTERS) {
    state[filter.id] = filter.normalize(input?.[filter.id]);
  }
  return state;
}

export function compileFilters(inputState, columns) {
  const state = normalizeFilterState(inputState);
  const predicates = [];
  for (const filter of FILTERS) {
    if (!filter.isActive(state)) continue;
    const predicate = filter.compile(state, columns);
    if (predicate) predicates.push({ cost: filter.cost, predicate, id: filter.id });
  }
  predicates.sort((a, b) => a.cost - b.cost);
  return predicates;
}

/**
 * Applies compiled filters in one traditional loop, preserving source order.
 * yieldEvery is used only by the worker so newer requests can supersede long scans.
 */
export async function filterIndices(columns, inputState, {
  indices = null,
  yieldEvery = 0,
  shouldContinue = null,
} = {}) {
  if (!columns || !Number.isInteger(columns.count)) {
    throw new TypeError('filterIndices() expects decoded catalog columns.');
  }
  const predicates = compileFilters(inputState, columns);
  const sourceLength = indices === null ? columns.count : indices.length;
  const result = new Uint32Array(sourceLength);
  let resultLength = 0;

  for (let position = 0; position < sourceLength; position += 1) {
    if (shouldContinue && !shouldContinue()) return null;
    const index = indices === null ? position : indices[position];
    if (!Number.isInteger(index) || index < 0 || index >= columns.count) {
      throw new RangeError(`Catalog index ${index} is out of range.`);
    }
    let included = true;
    for (let filterIndex = 0; filterIndex < predicates.length; filterIndex += 1) {
      if (!predicates[filterIndex].predicate(index)) {
        included = false;
        break;
      }
    }
    if (included) result[resultLength++] = index;
    if (yieldEvery > 0 && (position + 1) % yieldEvery === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  return result.slice(0, resultLength);
}
