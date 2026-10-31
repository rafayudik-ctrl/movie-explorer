import test from 'node:test';
import assert from 'node:assert/strict';
import { computeGridGeometry } from '../../src/components/movie-grid/geometry.js';

test('virtual grid calculates the column count from fixed card dimensions', () => {
  const result = computeGridGeometry({
    itemCount: 20,
    containerWidth: 340,
    cardWidth: 150,
    cardHeight: 300,
    columnGap: 10,
    rowGap: 20,
    viewportHeight: 600,
  });
  assert.equal(result.columns, 2);
  assert.equal(result.rowCount, 10);
  assert.equal(result.gridWidth, 310);
  assert.equal(result.offsetX, 15);
});

test('virtual grid includes overscan around the visible row range', () => {
  const result = computeGridGeometry({
    itemCount: 30,
    containerWidth: 500,
    cardWidth: 150,
    cardHeight: 300,
    columnGap: 10,
    rowGap: 20,
    gridTop: 100,
    scrollTop: 820,
    viewportHeight: 650,
    overscanRows: 1,
  });
  assert.equal(result.columns, 3);
  assert.equal(result.startRow, 1);
  assert.equal(result.endRow, 6);
  assert.equal(result.poolRows, 5);
  assert.equal(result.poolSize, 15);
  assert.equal(result.startIndex, 3);
  assert.equal(result.endIndex, 18);
});

test('total height is exact and empty catalogs have zero height', () => {
  const result = computeGridGeometry({
    itemCount: 9,
    containerWidth: 340,
    cardWidth: 150,
    cardHeight: 300,
    columnGap: 10,
    rowGap: 20,
    gridTop: 0,
    scrollTop: 0,
    viewportHeight: 620,
    overscanRows: 1,
  });
  assert.equal(result.columns, 2);
  assert.equal(result.rowCount, 5);
  assert.equal(result.totalHeight, 1_580);
  assert.equal(result.startRow, 0);
  assert.equal(result.endRow, 4);

  const empty = computeGridGeometry({
    itemCount: 0,
    containerWidth: 320,
    cardWidth: 150,
    cardHeight: 300,
  });
  assert.equal(empty.totalHeight, 0);
  assert.equal(empty.startIndex, 0);
  assert.equal(empty.endIndex, 0);
});

test('visible range clamps safely at the end of a long list', () => {
  const result = computeGridGeometry({
    itemCount: 100,
    containerWidth: 340,
    cardWidth: 150,
    cardHeight: 300,
    columnGap: 10,
    rowGap: 20,
    gridTop: 0,
    scrollTop: 100_000,
    viewportHeight: 600,
    overscanRows: 2,
  });
  assert.equal(result.endRow, result.rowCount);
  assert.equal(result.endIndex, 100);
  assert.equal(result.poolSize, result.columns * 6);
  assert.equal(result.startRow, result.rowCount - 6);
});

test('invalid dimensions are rejected before computing virtual ranges', () => {
  assert.throws(() => computeGridGeometry({ itemCount: 5, containerWidth: 0, cardWidth: 0, cardHeight: 200 }), RangeError);
  assert.throws(() => computeGridGeometry({ itemCount: -1, containerWidth: 300, cardWidth: 150, cardHeight: 200 }), RangeError);
});

test('virtual pool size is viewport-bounded and independent of catalog size', () => {
  const config = {
    containerWidth: 760,
    cardWidth: 160,
    cardHeight: 350,
    columnGap: 16,
    rowGap: 24,
    gridTop: 0,
    scrollTop: 18_000,
    viewportHeight: 900,
    overscanRows: 2,
  };
  const small = computeGridGeometry({ ...config, itemCount: 1_000 });
  const large = computeGridGeometry({ ...config, itemCount: 100_000 });
  assert.equal(small.poolSize, large.poolSize);
  assert.ok(large.poolSize < 100);
});
