/**
 * Pure geometry for a fixed-size, window-virtualized grid.
 * endRow is exclusive; startIndex/endIndex are positions in the filtered list.
 */
export function computeGridGeometry({
  itemCount,
  containerWidth,
  cardWidth,
  cardHeight,
  columnGap = 0,
  rowGap = 0,
  scrollTop = 0,
  viewportHeight = 0,
  gridTop = 0,
  overscanRows = 2,
}) {
  const values = [itemCount, containerWidth, cardWidth, cardHeight, columnGap, rowGap, scrollTop, viewportHeight, gridTop, overscanRows];
  if (values.some((value) => !Number.isFinite(value))
    || !Number.isInteger(itemCount) || itemCount < 0
    || cardWidth <= 0 || cardHeight <= 0
    || containerWidth < 0 || columnGap < 0 || rowGap < 0 || overscanRows < 0) {
    throw new RangeError('Invalid virtual grid geometry input.');
  }

  const columns = Math.max(1, Math.floor((containerWidth + columnGap) / (cardWidth + columnGap)));
  const rowCount = itemCount === 0 ? 0 : Math.ceil(itemCount / columns);
  const rowPitch = cardHeight + rowGap;
  const totalHeight = rowCount === 0 ? 0 : (rowCount * cardHeight) + ((rowCount - 1) * rowGap);
  const gridWidth = (columns * cardWidth) + ((columns - 1) * columnGap);
  const offsetX = Math.max(0, (containerWidth - gridWidth) / 2);

  if (rowCount === 0) {
    return Object.freeze({
      columns, rowCount, totalHeight, rowPitch, gridWidth, offsetX,
      startRow: 0, endRow: 0, poolRows: 0, poolSize: 0, startIndex: 0, endIndex: 0,
    });
  }

  const relativeTop = Math.max(0, scrollTop - gridTop);
  const firstVisibleRow = Math.min(rowCount - 1, Math.floor(relativeTop / rowPitch));
  const viewportRows = Math.max(1, Math.ceil(Math.max(1, viewportHeight) / rowPitch));
  const poolRows = Math.min(rowCount, viewportRows + (overscanRows * 2));
  const desiredStartRow = Math.max(0, firstVisibleRow - overscanRows);
  const startRow = Math.min(desiredStartRow, Math.max(0, rowCount - poolRows));
  const endRow = Math.min(rowCount, startRow + poolRows);

  return Object.freeze({
    columns,
    rowCount,
    totalHeight,
    rowPitch,
    gridWidth,
    offsetX,
    startRow,
    endRow,
    poolRows,
    poolSize: poolRows * columns,
    startIndex: Math.min(itemCount, startRow * columns),
    endIndex: Math.min(itemCount, endRow * columns),
  });
}
