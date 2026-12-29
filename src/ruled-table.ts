import { escapeTableCell, renderMarkdownTable } from './markdown-table.js';

export function isRuledParagraph(words: number[], offset: number): boolean {
  const length = words[offset+2];
  if (words[offset] !== 0x1c || words[offset + 1] !== 0x10 || length < 17 ||
      words[offset + length - 1] !== 0x1f) return false;
  if (words[offset + 5] === 1 && words[offset + 7] === 2 && words[offset + 8] === 3 &&
      words[offset + 12] === 0x8f) return true;

  return isExtendedRuledParagraph(words, offset, length);
}

function isExtendedRuledParagraph(words: number[], offset: number, length: number): boolean {
  // Extended ruled-row headers carry geometry in a length-prefixed 0x8f record.
  if (words[offset + length - 4] !== length || words[offset + length - 2] !== 0x10) return false;
  const tag = extendedGeometryOffset(words, offset);
  const geometryLength = words[tag + 1];
  const terminator = offset + length - 6;
  return words[tag] === 0x8f && geometryLength >= 5 && tag + 2 + geometryLength === terminator &&
    words[terminator] === 0xffff && words[terminator + 1] === 0;
}

function extendedGeometryOffset(words: number[], offset: number): number {
  let tag = offset + 4;
  if (words[tag] === 0x24 && words[tag + 1] === 1 && words[tag + 2] === 1) tag += 3;
  else if (words[tag] === 0x20 && words[tag + 1] === 4) tag += 6;
  else if (words[tag] === 0x2a && (words[tag + 1] === 4 || words[tag + 1] === 6)) {
    tag += 2 + words[tag + 1];
  }
  return tag;
}

// A plain, full-width cell can be a ruled heading rather than part of a grid.
export function standaloneRuledLineCell(words: number[], offset: number): number | undefined {
  const length = words[offset + 2];
  if (!isExtendedRuledParagraph(words, offset, length)) return;
  const cell = offset + length;
  const width = words[extendedGeometryOffset(words, offset) + 2];
  if (!isRuledCell(words, cell) || width <= 0 || words[cell + 4] !== 0 || words[cell + 5] !== width) return;
  let end = cell + 12;
  while (words[end] >= 0x20) end++;
  if (words[end] === 14) return cell;
}

export function isRuledCell(words: number[], offset: number): boolean {
  return words[offset] === 0x1c && words[offset + 1] === 0x30 && words[offset + 2] === 12 &&
    words[offset + 6] === 0xff && words[offset + 11] === 0x1f;
}

interface RuledCell {
  left: number;
  right: number;
  text: string;
}

function readRuledRows(words: number[], start: number): { end: number; rows: RuledCell[][]; extended: boolean } | undefined {
  const rows: RuledCell[][] = [];
  let cursor = start;
  const extended = isExtendedRuledParagraph(words, start, words[start + 2]);
  while (isRuledParagraph(words, cursor) &&
      isExtendedRuledParagraph(words, cursor, words[cursor + 2]) === extended) {
    let p = cursor + words[cursor + 2];
    const cells: RuledCell[] = [];
    while (isRuledCell(words, p)) {
      const left = words[p + 4], right = words[p + 5];
      const textStart = p + 12;
      p = textStart;
      // Within a ruled cell, LF is a wrap. The row still requires a 0x0e terminator.
      while (words[p] >= 0x20 || words[p] === 0x0a) p++;
      if (left >= right) return;
      const text = Buffer.from(words.slice(textStart, p).flatMap(word => [word & 255, word >>> 8])).toString('utf16le');
      const previous = cells.at(-1);
      if (previous?.left === left && previous.right === right) {
        previous.text += text;
        continue;
      }
      if (previous && (extended ? left <= previous.right : left !== previous.right + 2)) return;
      cells.push({ left, right, text });
    }
    if (!cells.length || words[p] !== 14) break;
    rows.push(cells);
    cursor = p + 1;
  }
  return { end: cursor, rows, extended };
}

function reconstructGrid(rows: RuledCell[][], extended: boolean): { grid: string[][]; columnCount: number } | undefined {
  if (rows.length < 2) return;
  const starts = [...new Set(rows.flatMap(row => row.map(cell => cell.left)))].sort((a, b) => a - b);
  const end = rows[0].at(-1)!.right;
  if (starts.length < 2 || starts.length > 64 ||
      rows.some(row => row[0].left !== starts[0] || row.at(-1)!.right !== end)) return;
  const grid: string[][] = [];
  for (const row of rows) {
    const columns: string[] = [];
    for (const cell of row) {
      if (extended) while (starts[columns.length] < cell.left) columns.push('');
      if (starts[columns.length] !== cell.left) return;
      const text = cell.text.replace(/^\n+|\n+$/g, '').replace(/\n+/g, ' ');
      columns.push(escapeTableCell(text));
      while (starts[columns.length] < cell.right) columns.push('←M←');
      const next = starts[columns.length];
      if (next === undefined) {
        if (cell.right !== end) return;
      } else if (extended ? next - cell.right < 2 || next - cell.right > 4 : cell.right !== next - 2) return;
    }
    grid.push(columns);
  }
  return { grid, columnCount: starts.length };
}

export function readRuledTable(words: number[], start: number): { end: number; markdown: string } | undefined {
  const table = readRuledRows(words, start);
  if (!table) return;
  const reconstructed = reconstructGrid(table.rows, table.extended);
  if (!reconstructed) return;
  return {
    end: table.end,
    markdown: renderMarkdownTable(reconstructed.grid, reconstructed.columnCount),
  };
}
