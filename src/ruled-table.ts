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
  if (words[tag] === 0x20 && words[tag + 1] === 4) {
    tag += 6;
    if (words[tag] !== 0x24) return tag;
  }
  if (words[tag] === 0x24 && words[tag + 1] === 1 && words[tag + 2] <= 2) tag += 3;
  else if (words[tag] === 0x2a && (words[tag + 1] === 4 || words[tag + 1] === 6)) {
    tag += 2 + words[tag + 1];
  }
  return tag;
}

// A legacy table can start with an empty full-width spacer. Match its
// single-line geometry and wrapped blank exactly, leaving data rows alone.
function legacySpacerCell(words: number[], offset: number): number | undefined {
  const tag = offset + 12;
  const cell = offset + 27;
  const width = words[tag + 2];
  if (!isRuledParagraph(words, offset) || words[offset + 2] !== 27 ||
      words[tag] !== 0x8f || words[tag + 1] !== 7 || width <= 0 ||
      words[tag + 5] !== 8 || words[tag + 6] !== width - 3 ||
      words[tag + 9] !== 0xffff || words[tag + 11] !== 27 || words[tag + 13] !== 0x10) return;
  if (isRuledCell(words, cell) && words[cell + 4] === 0 && words[cell + 5] === width &&
      words[cell + 12] === 10 && words[cell + 13] === 14) return cell;
}

// A plain, full-width cell can be a ruled heading rather than part of a grid.
export function standaloneRuledLineCell(words: number[], offset: number): number | undefined {
  const length = words[offset + 2];
  if (!isExtendedRuledParagraph(words, offset, length)) return legacySpacerCell(words, offset);
  const cell = offset + length;
  const tag = extendedGeometryOffset(words, offset);
  const width = words[tag + 2];
  if (!isRuledCell(words, cell) || width <= 0) return;
  const left = words[cell + 4], right = words[cell + 5];
  // Padded single spans with paragraph alignment occur in dates and body prose.
  const padded = tag >= offset + 7 && words[tag - 3] === 0x24 && words[tag - 2] === 1 &&
    words[tag + 1] === 9 && left === 2 && right === width - 2 && right > left;
  if (!padded && (left !== 0 || right !== width)) return;
  let end = cell + 12;
  while (words[end] >= 0x20 || (padded && words[end] === 10)) end++;
  if (words[end] === 14) return cell;
}

export function isRuledCell(words: number[], offset: number): boolean {
  return words[offset] === 0x1c && words[offset + 1] === 0x30 && words[offset + 2] === 12 &&
    (words[offset + 6] === 0xff || words[offset + 6] === 1) && words[offset + 11] === 0x1f;
}

interface RuledCell {
  left: number;
  right: number;
  text: string;
}

// A visible field inside a cell has a control, a text field and a closing record.
function visibleFieldEnd(words: number[], start: number): number | undefined {
  const control = [0x1c, 0, 12, 0, 7];
  const field = [0x1c, 1, 7, 0, 0, 3, 0x1d];
  if (!control.every((value, i) => words[start + i] === value) ||
      words[start + 6] !== 0x20d || words[start + 8] !== 12 || words[start + 9] !== 0 ||
      words[start + 10] !== 0 || words[start + 11] !== 0x1f ||
      !field.every((value, i) => words[start + 12 + i] === value)) return;
  let end = start + 19;
  while (words[end] >= 0x20) end++;
  if (words[end] === 0x1e && words[end + 1] === 5 && words[end + 2] === 0 &&
      words[end + 3] === 1 && words[end + 4] === 0x1f) return end;
}

// Observed horizontal rules use 8 or 36. A segment may carry a style pair
// after its width, and the final margin can be stored as a trailing width.
function hasBottomRule(words: number[], offset: number): boolean {
  const tag = extendedGeometryOffset(words, offset);
  const end = tag + words[tag + 1];
  let p = tag + 5;
  while (p + 4 <= end) {
    if (words[p + 2] !== 8 && words[p + 2] !== 36) return false;
    p += 4;
    if (p + 2 <= end && words[p] === 8 && words[p + 1] === 3) p += 2;
  }
  return p > tag + 5 && (p === end || p + 2 === end);
}

function readRuledRows(words: number[], start: number): { end: number; rows: RuledCell[][]; extended: boolean; boundaries: number[] } | undefined {
  const rows: RuledCell[][] = [];
  let cursor = start;
  const boundaries: number[] = [];
  let previousClosed = false;
  const extended = isExtendedRuledParagraph(words, start, words[start + 2]);
  while (isRuledParagraph(words, cursor) &&
      isExtendedRuledParagraph(words, cursor, words[cursor + 2]) === extended) {
    if (extended && words[extendedGeometryOffset(words, cursor) + 1] === 9 &&
        standaloneRuledLineCell(words, cursor) !== undefined) break;
    let p = cursor + words[cursor + 2];
    const cells: RuledCell[] = [];
    while (isRuledCell(words, p)) {
      const left = words[p + 4], right = words[p + 5];
      p += 12;
      let text = '';
      // Within a ruled cell, LF is a wrap. The row still requires a 0x0e terminator.
      while (true) {
        while (words[p] >= 0x20 || words[p] === 0x0a) text += String.fromCharCode(words[p++]);
        if (words[p] !== 0x1c) break;
        const end = visibleFieldEnd(words, p);
        if (end === undefined) break;
        for (let i = p + 19; i < end; i++) text += String.fromCharCode(words[i]);
        p = end + 5;
      }
      if (left >= right) return;
      const previous = cells.at(-1);
      if (previous?.left === left && previous.right === right) {
        previous.text += text;
        continue;
      }
      if (previous && (extended ? left <= previous.right : left !== previous.right + 2)) return;
      cells.push({ left, right, text });
    }
    if (!cells.length || words[p] !== 14) break;
    const previous = rows.at(-1);
    if (previousClosed && previous && previous.length >= 2 &&
        previous.length <= 64 && cells.length === previous.length &&
        cells[0].left === previous[0].left && cells.at(-1)!.right === previous.at(-1)!.right &&
        !cells.slice(1).some(cell => previous.some(other => other.left === cell.left))) break;
    rows.push(cells);
    previousClosed = false;
    if (extended && hasBottomRule(words, cursor)) {
      boundaries.push(rows.length);
      const length = words[extendedGeometryOffset(words, cursor) + 1];
      previousClosed = length >= 5 + 4 * cells.length && (length - 5) % 4 === 0;
    }
    cursor = p + 1;
  }
  return { end: cursor, rows, extended, boundaries };
}

// Some forms distribute a vertical label over physical lines, including blank
// spacer lines. Require a bounded band, a stable narrow span and adjacent data.
function joinVerticalLabels(rows: RuledCell[][], boundaries: number[]): void {
  for (let i = 1; i < boundaries.length; i++) {
    const start = boundaries[i - 1];
    let end = boundaries[i];
    // A double rule may occupy its own row with only the two empty margins.
    const last = rows[end - 1];
    if (last.length === 2 && rows[start].length > 2 && last.every(cell => !cell.text.trim()) &&
        last[0].right === rows[start][0].right && last[1].left === rows[start].at(-1)!.left) end--;
    if (end - start < 3 || rows[start].length > 64) continue;
    const band = rows.slice(start, end);
    if (!band.every(row => row.length === rows[start].length)) continue;
    for (const [column, first] of rows[start].entries()) {
      if (first.right - first.left !== 4 || first.text.trim() || !band.every(row =>
          row[column].left === first.left && row[column].right === first.right)) continue;
      const letters = band.map(row => row[column].text.trim()).filter(Boolean);
      if (letters.length < 3 || !letters.every(letter => /^\p{Script=Han}$/u.test(letter))) continue;
      // Avoid joining one-character codes populated on every data line.
      if (!band.some(row => !row[column].text.trim() && !row[column + 1]?.text.trim())) continue;
      if (band.filter(row => (row[column + 1]?.text.trim().length ?? 0) >= 2).length < 2) continue;
      first.text = letters.join('');
      for (let j = 1; j < band.length; j++) band[j][column].text = '↑M↑';
    }
  }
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
  joinVerticalLabels(table.rows, table.boundaries);
  const reconstructed = reconstructGrid(table.rows, table.extended);
  if (!reconstructed) return;
  return {
    end: table.end,
    markdown: renderMarkdownTable(reconstructed.grid, reconstructed.columnCount),
  };
}
