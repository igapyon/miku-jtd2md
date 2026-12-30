import { readRuby } from './text-records.js';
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
  if (words[tag] === 2 && words[tag + 1] === 3 && words[tag + 2] === 0 &&
      words[tag + 3] === 76 && words[tag + 4] === 0) tag += 5;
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
export function standaloneRuledLineCell(
  words: number[], offset: number, context: 'paragraph' | 'grid' = 'paragraph',
): number | undefined {
  const length = words[offset + 2];
  if (!isExtendedRuledParagraph(words, offset, length)) return legacySpacerCell(words, offset);
  const cell = offset + length;
  const tag = extendedGeometryOffset(words, offset);
  const width = words[tag + 2];
  if (!isRuledCell(words, cell) || width <= 0) return;
  const left = words[cell + 4], right = words[cell + 5];
  // Unaligned inset spans can also be merged headings. Treat them as prose
  // only after the grid reader has declined the paragraph.
  const aligned = tag >= offset + 7 && words[tag - 3] === 0x24 && words[tag - 2] === 1;
  const plain = context === 'paragraph' && tag === offset + 4 &&
    ((words[tag + 5] === 19 && words[tag + 7] === 0) || (words[tag + 5] === 27 && words[tag + 7] === 8)) &&
    words[tag + 6] === 0 && words[tag + 8] === width - 4 &&
    words[tag + 9] === 19 && words[tag + 10] === 0;
  const padded = (aligned || plain) &&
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

export function isRecoverableRuledCell(words: number[], i: number): boolean {
  if (words[i] !== 0x1c || words[i + 1] !== 0x30 || words[i + 2] !== 12 || i + 12 >= words.length) return false;
  const closing = words[i + 11], next = words[i + 12];
  return words[i + 3] === 0 && words[i + 4] < words[i + 5] &&
    words[i + 6] === 0xff && words[i + 7] === 0 && words[i + 8] === 12 &&
    words[i + 9] === 0 && words[i + 10] === 0x30 &&
    ((closing >= 0x20 && closing === next) ||
      (closing === 0x25cb && next === 0x3000) ||
      (closing === 0x0a && next >= 0x3000));
}

// A zero-width empty row carries rules above or below the data rows.
export function isEmptyRuledBoundary(words: number[], offset: number): boolean {
  return isRuledCell(words, offset) && words[offset + 4] === 0 &&
    words[offset + 5] === 0 && (words[offset + 12] === 14 || words[offset + 12] === 12);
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

// A ruled heading followed by a text-free dividing band can stay as prose.
export function ruledHeadingEnd(words: number[], start: number): number | undefined {
  const length = words[start + 2];
  const tag = extendedGeometryOffset(words, start);
  if (!isExtendedRuledParagraph(words, start, length) || words[start + 4] !== 0x20 ||
      words[tag + 1] !== 11 || words[tag + 5] !== 19 || words[tag + 9] !== 19) return;

  const width = words[tag + 2];
  const span = (p: number, left: number, right: number) =>
    isRuledCell(words, p) && words[p + 4] === left && words[p + 5] === right &&
    words[p + 6] === 0xff && words[p + 8] === 12 && words[p + 10] === 0x30;
  const heading = start + length;
  if (width < 10 || !span(heading, 2, width - 4)) return;
  let p = heading + 12;
  if (!(words[p] >= 0x20)) return;
  while (words[p] >= 0x20) p++;
  const fieldEnd = visibleFieldEnd(words, p);
  if (fieldEnd === undefined) return;
  p = fieldEnd + 5;
  if (words[p] === 0x0a) p++;
  if (!span(p, width - 2, width) || words[p + 12] !== 0x0e) return;

  const divider = p + 13;
  const dividerLength = words[divider + 2];
  const dividerTag = extendedGeometryOffset(words, divider);
  if (!isExtendedRuledParagraph(words, divider, dividerLength) ||
      words[dividerTag + 1] !== 23 || words[dividerTag + 2] !== width ||
      words[dividerTag + 9] !== 22 || words[dividerTag + 17] !== 22) return;
  const first = divider + dividerLength;
  if (!span(first, 2, 6) || !span(first + 12, width - 2, width) ||
      words[first + 24] !== 0x0e || !isRuledParagraph(words, first + 25)) return;
  return first + 25;
}

function readRuledRows(words: number[], start: number, extra = false): { end: number; rows: RuledCell[][]; extended: boolean; boundaries: number[]; rowStarts: number[]; firstRecoveredRow?: number } | undefined {
  const rows: RuledCell[][] = [];
  let cursor = start;
  const boundaries: number[] = [];
  const rowStarts: number[] = [];
  let firstRecoveredRow: number | undefined;
  let previousClosed = false;
  const extended = isExtendedRuledParagraph(words, start, words[start + 2]);
  const prefixed = words[start + 4] === 2 && words[start + 5] === 3 && words[start + 7] === 76;
  while (isRuledParagraph(words, cursor) &&
      isExtendedRuledParagraph(words, cursor, words[cursor + 2]) === extended) {
    if (extended && words[extendedGeometryOffset(words, cursor) + 1] === 9 &&
        standaloneRuledLineCell(words, cursor, 'grid') !== undefined) break;
    let p = cursor + words[cursor + 2];
    if (extended && isEmptyRuledBoundary(words, p)) {
      // Leave page breaks for the renderer after closing the preceding grid.
      if (words[p + 12] === 12) break;
      if (rows.length > 0 && boundaries.at(-1) !== rows.length) boundaries.push(rows.length);
      cursor = p + 13;
      continue;
    }
    const cells: RuledCell[] = [];
    let damaged = false;
    while (isRuledCell(words, p) || (extended && isRecoverableRuledCell(words, p)) ||
        ((prefixed || extra) && words[p] === 0x1c && words[p + 1] === 0x30 && words[p + 2] === 12 &&
          (words[p + 6] === 0 || words[p + 6] === 2 || (extra && words[p + 6] === 3)) && words[p + 11] === 0x1f)) {
      const replaced = words[p + 11] !== 0x1f;
      if (replaced) damaged = true;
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
      // The original marker can follow the body, just before another cell or the row end.
      if (replaced && words[p] === 0x1f && (words[p + 1] === 14 || words[p + 1] === 0x1c)) p++;
      // Some ruled separator rows contain an empty zero-width cell between their margins.
      if (left === right && !text && cells.length === 1 && cells[0].right === left &&
          isRuledCell(words, p) && words[p + 4] > left && words[p + 12] === 14) continue;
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
    const closed = extended && hasBottomRule(words, cursor);
    if (previousClosed && closed && cells.length === 1 && cells[0].text.trim() &&
        followsBlankGrid(rows, boundaries, cells[0])) break;
    // Only reuse a damaged row's spans when an intact row confirms every column.
    if (damaged) {
      const limit = firstRecoveredRow ?? rows.length;
      if (cells.length < 2 || !rows.some((row, index) => index < limit && row.length === cells.length &&
          row.every((cell, i) => cell.left === cells[i].left && cell.right === cells[i].right))) break;
      firstRecoveredRow ??= rows.length;
    }
    rowStarts.push(cursor);
    rows.push(cells);
    previousClosed = false;
    if (closed) {
      boundaries.push(rows.length);
      const length = words[extendedGeometryOffset(words, cursor) + 1];
      previousClosed = length >= 5 + 4 * cells.length && (length - 5) % 4 === 0;
    }
    cursor = p + 1;
  }
  return { end: cursor, rows, extended, boundaries, rowStarts, firstRecoveredRow };
}

// A form may switch back to full-width prompts after a two-column writing area.
// Require a ruled heading and at least two empty rows with identical dividers.
function followsBlankGrid(rows: RuledCell[][], boundaries: number[], prompt: RuledCell): boolean {
  const heading = rows[0];
  if (rows.length < 3 || boundaries.length !== rows.length || heading.length !== 1 ||
      !heading[0].text.trim() || heading[0].left !== prompt.left || heading[0].right !== prompt.right) return false;
  const spans = rows[1];
  return spans.length === 2 && spans[0].left === prompt.left && spans[1].right === prompt.right &&
    rows.slice(1).every(row => row.length === spans.length && row.every((cell, i) =>
      !cell.text.trim() && cell.left === spans[i].left && cell.right === spans[i].right));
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

function reconstructGrid(rows: RuledCell[][], extended: boolean, boundaries: number[] = []): { grid: string[][]; columnCount: number } | undefined {
  if (rows.length < 2) return;
  const headerEnd = boundaries[0] ?? 0;
  const starts = [...new Set(rows.flatMap(row => row.map(cell => cell.left)))].sort((a, b) => a - b);
  const end = rows.reduce((right, row) => Math.max(right, row.at(-1)!.right), 0);
  const body = rows.slice(headerEnd);
  const alignedHeader = extended && headerEnd >= 3 && body.length >= 3 &&
    body.every(row => row.length === starts.length && row.every((cell, i) =>
      cell.left === starts[i] && cell.right === body[0][i].right)) &&
    rows[0][0].left === starts[0] && rows[0].at(-1)!.right === end;
  if (starts.length < 2 || starts.length > 64 ||
      rows.some((row, i) => (row[0].left !== starts[0] && !(alignedHeader && i < headerEnd)) || (!extended && row.at(-1)!.right !== end))) return;
  const heading = rows.slice(0, headerEnd);
  const verticalHeading = extended && headerEnd >= 5 && headerEnd <= 9 &&
    heading[0].length >= 5 &&
    heading.every(row => row.length === heading[0].length && row.every((cell, i) =>
      cell.left === heading[0][i].left && cell.right === heading[0][i].right &&
      (i === 0 || /^\p{Script=Han}?$/u.test(cell.text.trim())))) &&
    heading.slice(0, -1).every(row => !row[0].text.trim()) &&
    heading.at(-1)![0].text.trim().length >= 2 &&
    heading[0].slice(1).every((_, i) => heading.filter(row => row[i + 1].text.trim()).length >= 3);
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
      } else if (extended ? (next - cell.right < 2 && !(verticalHeading && next === cell.right)) || next - cell.right > 4 : cell.right !== next - 2) return;
    }
    // Extended rows can omit trailing cells on a physical continuation line.
    while (columns.length < starts.length) columns.push('');
    grid.push(columns);
  }
  if (verticalHeading) {
    const header = grid[0].map((cell, i) => cell === '←M←' ? cell :
      grid.slice(0, headerEnd).map(row => row[i].trim()).join(''));
    for (let i = 1; i < boundaries.length; i++) {
      const start = boundaries[i - 1], end = boundaries[i];
      const band = rows.slice(start, end);
      const first = band[0][0];
      if (first.text.trim() ||
          !band.every(row => row[0].left === first.left && row[0].right === first.right)) continue;
      const width = first.right - first.left;
      let label: string;
      if (width === 4) {
        const letters = band.map(row => row[0].text.trim()).filter(Boolean);
        if (letters.length < 4 || !letters.every(letter => /^(?:\p{Script=Han}|の)$/u.test(letter))) continue;
        label = letters.join('');
      } else if (width === 8) {
        // These records preserve the empty position as a full-width space.
        const lines = band.map(row => row[0].text.replace(/\n$/, ''));
        if (!lines.every(line => /^(?:\p{Script=Han}|　){2}$/u.test(line))) continue;
        const slots = lines.map(line => [...line]);
        const columns = [0, 1].map(column => slots.map(line => line[column]).join('').replaceAll('　', ''));
        if (columns.some(column => [...column].length < 3)) continue;
        label = columns.join('');
      } else {
        continue;
      }
      grid[start][0] = label;
      for (let row = start + 1; row < end; row++) grid[row][0] = '↑M↑';
    }
    grid.splice(0, headerEnd, header);
  }
  return { grid, columnCount: starts.length };
}

// An underline in a blank field can split its cell without adding a column.
function restoreSplitBlankFields(rows: RuledCell[][], boundaries: number[]): RuledCell[][] {
  const header = rows.find(row => row.length > 1);
  if (!header) return rows;
  const matches = (a: RuledCell, b: RuledCell) => a.left === b.left && a.right === b.right;
  const dataRows = rows.filter(row => row.length > 1);
  const oneLineHeader = dataRows.length === 3 && header.filter(cell => cell.text.trim()).length >= 3;
  const headerStart = rows.indexOf(header);
  const headerLines = rows.slice(headerStart, headerStart + 3);
  const multilineHeader = dataRows.length === 5 &&
    boundaries.includes(headerStart) && boundaries.includes(headerStart + 4) && rows[headerStart + 3]?.length === 1 &&
    headerLines.every(line => line.length === header.length &&
      line.every((cell, i) => matches(cell, header[i]))) &&
    header.slice(1).every((_, i) => headerLines.some(line => line[i + 1].text.trim()));
  if ((!oneLineHeader && !multilineHeader) ||
      rows.some(row => row.length === 1 && (row[0].text.trim() || row[0].right !== header[0].right))) return rows;
  if (!rows.some(row => row !== header && row.length === header.length &&
      row.every((cell, i) => matches(cell, header[i])))) return rows;

  return rows.map(row => {
    if (row.length !== header.length + 1) return row;
    const split = row.findIndex((cell, i) => i < header.length && !matches(cell, header[i]));
    if (split <= 0 || split >= header.length - 1) return row;
    const [left, right] = row.slice(split, split + 2);
    const field = header[split];
    if (left.left !== field.left || right.right !== field.right || right.left - left.right <= 4 || left.text.trim() ||
        right.text.trim() || !(multilineHeader ? headerLines.some(line => line[split].text.trim()) : field.text.trim()) ||
        !row.slice(split + 2).every((cell, i) => matches(cell, header[split + 1 + i]))) return row;
    return [...row.slice(0, split), { ...field, text: '' }, ...row.slice(split + 2)];
  });
}

// Some forms store an empty right margin as a cell even on horizontal
// rules. Its start can round by one unit; the data spans must match exactly.
function emptyMarginEnd(words: number[], p: number, width: number, margin: number): number | undefined {
  if (isRuledCell(words, p) && Math.abs(words[p + 4] - margin) <= 1 &&
      words[p + 5] === width && words[p + 12] === 14) return p + 13;
}

function formRuleEnd(
  words: number[], start: number, rule: number, width: number, margin: number,
): number | undefined {
  if (!isRuledParagraph(words, start) || !isExtendedRuledParagraph(words, start, words[start + 2]) ||
      words[start + 4] !== 0x8f || words[start + 6] !== width ||
      words[start + 8] !== 1 || words[start + 9] !== rule || words[start + 11] !== 36 ||
      words[start + words[start + 2] - 7] !== width - margin) return;
  let p = start + words[start + 2];
  if (words[p - 10] !== rule - 4 || words[p - 9] !== 0 || words[p - 8] !== 0) return;
  if (isRuledCell(words, p) && words[p + 4] === 0 && words[p + 5] === 0) p += 12;
  return emptyMarginEnd(words, p, width, margin);
}

function readFormText(words: number[], p: number): { text: string; end: number } | undefined {
  let plain = '', text = '';
  while (words[p] >= 0x20 || words[p] === 0x0a || words[p] === 0x1c) {
    if (words[p] !== 0x1c) {
      plain += String.fromCharCode(words[p++]);
      continue;
    }
    if (isRuledCell(words, p)) break;
    const ruby = readRuby(words, p);
    if (ruby) {
      // Escape input separately from the generated HTML, including table delimiters.
      const base = escapeTableCell(ruby.base), reading = escapeTableCell(ruby.reading);
      text += escapeTableCell(plain) + `<ruby>${base}<rt>${reading}</rt></ruby>`;
      plain = '';
      p = ruby.end;
      continue;
    }
    const end = visibleFieldEnd(words, p);
    if (end === undefined) return;
    for (let j = p + 19; j < end; j++) plain += String.fromCharCode(words[j]);
    p = end + 5;
  }
  return { text: text + escapeTableCell(plain.trim()), end: p };
}

// Rules 38, 39 and 37 enclose a heading and a writing area. Multiple physical
// lines between two rules belong to the same row, including wrapped labels.
function readInsetForm(words: number[], start: number): { end: number; markdown: string; recovered: false } | undefined {
  const width = words[start + 6];
  const margin = width - words[start + words[start + 2] - 7];
  if (margin <= 0 || margin >= width) return;
  let p = formRuleEnd(words, start, 38, width, margin);
  if (p === undefined) return;
  const spans: { left: number; right: number }[] = [];
  const grid: string[][] = [[], []];
  for (const [band, rule] of [39, 37].entries()) {
    const row = grid[band];
    let lines = 0;
    while (isRuledParagraph(words, p) && words[p + 4] === 0x8f && words[p + 6] === width &&
        words[p + 8] === 1 && words[p + 9] === 35) {
      // Three geometry words precede the spans, and four describe the margin.
      const count = (words[p + 5] - 7) / 4;
      if (!Number.isInteger(count) || count < 2 || count > 64 || (spans.length && count !== spans.length)) return;
      if (!isExtendedRuledParagraph(words, p, words[p + 2]) ||
          words[p + words[p + 2] - 7] !== width - margin) return;
      const tag = p + 9;
      p += words[p + 2];
      if (words[p - 10] !== 35 || words[p - 9] !== 0 || words[p - 8] !== 0) return;
      for (let i = 0; i < count; i++) {
        const segment = tag + 4 * i;
        const left = words[p + 4], right = words[p + 5];
        const gap = words[segment + 3] - (right - left);
        if (!isRuledCell(words, p) || (words[segment] !== 35 && words[segment] !== 19) ||
            words[segment + 1] !== 0 || words[segment + 2] !== 0 ||
            right <= left || right >= margin - 1 || gap < 0 || gap > 2 ||
            (i > 0 && left <= spans[i - 1].right)) return;
        if (band === 0 && lines === 0) spans.push({ left, right });
        else if (spans[i].left !== left || spans[i].right !== right) return;
        const part = readFormText(words, p + 12);
        if (!part) return;
        row[i] ??= '';
        if (part.text) row[i] += (row[i] ? '<br>' : '') + part.text;
        p = part.end;
      }
      const next = emptyMarginEnd(words, p, width, margin);
      if (next === undefined) return;
      p = next;
      lines++;
    }
    if (!lines) return;
    const end = formRuleEnd(words, p, rule, width, margin);
    if (end === undefined) return;
    p = end;
  }
  if (grid[0].some(value => !value)) return;
  return { end: p, markdown: renderMarkdownTable(grid, spans.length), recovered: false };
}

// A final full-width rule may enclose one multi-line, two-column field.
function readFinalFormField(words: number[], start: number): { end: number; markdown: string; recovered: boolean } | undefined {
  const top = extendedGeometryOffset(words, start);
  if (words[top + 1] !== 23 || words[top + 5] !== 23 || words[top + 7] !== 20 ||
      words[top + 9] !== 21 || words[top + 11] !== 20 || words[top + 13] !== 22 ||
      words[top + 15] !== 20 || words[top + 17] !== 21 || words[top + 19] !== 20) return;
  const table = readRuledRows(words, start);
  if (!table || table.end !== words.length || table.rows.length < 5 || !table.extended) return;
  const rows = table.rows, first = rows[1], outer = rows[0], last = rows.at(-1)!;
  if (outer.length !== 1 || outer[0].text.trim() || first.length !== 3 || first[2].text.trim() ||
      first[2].left !== outer[0].left || first[2].right !== outer[0].right ||
      last.length !== 1 || last[0].text.trim() || last[0].left !== outer[0].left || last[0].right !== outer[0].right ||
      words[top + 8] + words[top + 12] + 2 !== first[0].right - first[0].left ||
      words[top + 16] + words[top + 20] + 2 !== first[1].right - first[1].left) return;
  const bottom = extendedGeometryOffset(words, table.rowStarts.at(-1)!);
  if (words[bottom + 1] !== 15 || words[bottom + 5] !== 21 || words[bottom + 7] !== 20 ||
      words[bottom + 8] !== first[0].right - first[0].left || words[bottom + 9] !== 21 ||
      words[bottom + 11] !== 20 || words[bottom + 12] !== first[1].right - first[1].left) return;
  const lines = rows.slice(1, -1);
  if (!lines.every(row => row.length === 3 && !row[2].text.trim() &&
      row.every((cell, i) => cell.left === first[i].left && cell.right === first[i].right))) return;
  const text = [0, 1].map(column => lines.map(row => row[column].text.trim()).filter(Boolean).join(' '));
  if (!text[0]) return;
  return { end: table.end, markdown: renderMarkdownTable([['', ''], text.map(escapeTableCell)], 2), recovered: false };
}

// A short two-column grid may be followed by a separate full-width form heading.
function readFormFields(words: number[], start: number): { end: number; markdown: string; recovered: boolean } | undefined {
  const firstTag = extendedGeometryOffset(words, start);
  if (words[firstTag + 1] !== 17 || words[firstTag + 5] !== 22 || words[firstTag + 7] !== 20 ||
      words[firstTag + 9] !== 22 || words[firstTag + 11] !== 20) return;
  const table = readRuledRows(words, start);
  if (!table || !table.extended || table.rows.length < 6 || table.rows[0].length !== 1) return;
  const margin = table.rows[0][0];
  const first = table.rows[1];
  if (margin.text.trim() || first.length !== 3 || first[2].text.trim() ||
      first[2].left !== margin.left || first[2].right !== margin.right ||
      words[firstTag + 8] !== first[0].right - first[0].left ||
      words[firstTag + 12] !== first[1].right - first[1].left - 4) return;
  const grid: string[][] = [['', '']];
  let index = 1;
  while (index + 1 < table.rows.length) {
    const row = table.rows[index], border = table.rows[index + 1];
    if (row.length !== 3 || !row[0].text.trim() || row[2].text.trim() ||
        !row.every((cell, i) => cell.left === first[i].left && cell.right === first[i].right) ||
        border.length !== 1 || border[0].text.trim() || border[0].left !== margin.left || border[0].right !== margin.right) return;
    const tag = extendedGeometryOffset(words, table.rowStarts[index + 1]);
    const closed = words[tag + 1] === 15 && words[tag + 5] === 23 && words[tag + 7] === 20 &&
      words[tag + 8] === first[0].right - first[0].left && words[tag + 9] === 21 &&
      words[tag + 11] === 20 && words[tag + 12] === first[1].right - first[1].left;
    const middle = words[tag + 1] === 17 && words[tag + 5] === 23 && words[tag + 7] === 20 &&
      words[tag + 8] === first[0].right - first[0].left && words[tag + 9] === 23 &&
      words[tag + 11] === 20 && words[tag + 12] === first[1].right - first[1].left - 4;
    if (!closed && !middle) return;
    grid.push(row.slice(0, 2).map(cell => escapeTableCell(cell.text.trim())));
    index += 2;
    if (closed) {
      const following = table.rows[index];
      if (grid.length < 3 || following?.length !== 2 || !following[0].text.trim() || following[1].text.trim() ||
          following[0].left !== first[0].left || following[0].right !== first[1].right ||
          following[1].left !== margin.left || following[1].right !== margin.right) return;
      return { end: table.rowStarts[index], markdown: renderMarkdownTable(grid, 2), recovered: false };
    }
  }
}

// Read two multiline fields followed by a one-line field before a change of columns.
function readOpeningFormFields(words: number[], start: number): { end: number; markdown: string; recovered: boolean } | undefined {
  const tag = extendedGeometryOffset(words, start);
  if (words[tag + 1] !== 15 || words[tag + 5] !== 35 || words[tag + 7] !== 0 ||
      words[tag + 9] !== 27 || words[tag + 11] !== 8 || words[tag + 13] !== 8 || words[tag + 14] !== 1) return;
  const table = readRuledRows(words, start, true);
  if (!table || !table.extended || table.rows.length < 8 ||
      table.boundaries[0] !== 3 || table.boundaries[1] !== 6 || table.boundaries[2] !== 7) return;
  const first = table.rows[0], following = table.rows[7];
  if (first.length !== 3 || first[0].text.trim() || following.length !== 3 || following[0].text.trim() ||
      following[0].left !== first[0].left || following[0].right !== first[0].right ||
      following[1].left !== first[1].left || following[1].right >= first[1].right ||
      following[2].left >= first[2].left || following[2].right !== first[2].right) return;
  const grid: string[][] = [['', '']];
  let begin = 0;
  for (const boundary of table.boundaries.slice(0, 3)) {
    const band = table.rows.slice(begin, boundary);
    if (!band.every((row, i) => {
      const t = extendedGeometryOffset(words, table.rowStarts[begin + i]);
      const closed = i === band.length - 1;
      const underlined = !closed && i === 0;
      return row.length === 3 && !row[0].text.trim() && row.every((cell, column) =>
        cell.left === first[column].left && cell.right === first[column].right) &&
        words[t + 5] === (closed ? 43 : 35) && words[t + 7] === (closed ? 8 : 0) &&
        words[t + 8] === first[1].right - first[1].left + 1 &&
        words[t + 9] === (closed || underlined ? 27 : 19) && words[t + 11] === (closed || underlined ? 8 : 0) &&
        (words[t + 1] === 13 || (words[t + 1] === 15 && words[t + 13] === 8 && words[t + 14] === 1)) &&
        words[t + 12] === first[2].right - first[2].left - (words[t + 1] === 15 ? 2 : 0);
    })) return;
    const text = [1, 2].map(column => band.map(row => row[column].text.trim()).filter(Boolean).join(' '));
    if (!text[0]) return;
    grid.push(text.map(escapeTableCell));
    begin = boundary;
  }
  return { end: table.rowStarts[7], markdown: renderMarkdownTable(grid, 2), recovered: false };
}

// A form header may share a merged pair of columns above repeated entry lines.
function readMergedEntryGrid(words: number[], start: number): { end: number; markdown: string; recovered: boolean } | undefined {
  const top = extendedGeometryOffset(words, start);
  if (words[top + 1] !== 17 || words[top + 5] !== 35 || words[top + 7] !== 0 ||
      words[top + 9] !== 27 || words[top + 11] !== 8 || words[top + 13] !== 8 ||
      words[top + 14] !== 0 || words[top + 15] !== 8) return;
  const table = readRuledRows(words, start, true);
  if (!table || !table.extended || table.boundaries[0] !== 6 || table.rows.length < 7) return;
  const header = table.rows[0], first = table.rows[1], following = table.rows[6];
  if (header.length !== 3 || first.length !== 4 || following.length !== 3 ||
      header[0].text.trim() || header[1].text.trim() || !header[2].text.trim() ||
      first[0].text.trim() || first[0].left !== header[0].left || first[0].right !== header[0].right ||
      first[1].left !== header[1].left || first[1].right !== header[1].right ||
      first[2].left !== header[2].left || first[3].right !== header[2].right ||
      first[3].left - first[2].right !== 2 ||
      following[0].left !== first[0].left || following[0].right !== first[0].right ||
      following[1].left !== first[1].left || following[1].right !== first[2].right ||
      following[2].left !== first[3].left || following[2].right !== first[3].right) return;
  if (words[top + 8] !== first[1].right - first[1].left + 1 ||
      words[top + 12] + words[top + 16] + 2 !== header[2].right - header[2].left) return;
  const lines = table.rows.slice(1, 6);
  if (!lines.every((row, i) => {
    const tag = extendedGeometryOffset(words, table.rowStarts[i + 1]);
    const closed = i === lines.length - 1;
    return row.length === 4 && !row[0].text.trim() && row.every((cell, column) =>
      cell.left === first[column].left && cell.right === first[column].right) &&
      words[tag + 1] === 23 && words[tag + 5] === (closed ? 43 : 35) &&
      words[tag + 7] === (closed ? 8 : 0) && words[tag + 8] === first[1].right - first[1].left + 1 &&
      words[tag + 9] === (i === 0 || closed ? 27 : 19) && words[tag + 11] === (i === 0 || closed ? 8 : 0) &&
      words[tag + 12] === first[2].right - first[2].left && words[tag + 13] === 27 && words[tag + 15] === 8 &&
      words[tag + 16] + words[tag + 20] + 6 === first[3].right - first[3].left &&
      words[tag + 17] === 8 && words[tag + 18] === 0 && words[tag + 19] === 8;
  })) return;
  const left = lines.map(row => row[1].text.trim()).filter(Boolean).join(' ');
  const middle = lines.map(row => row[2].text.trim()).filter(Boolean).join(' ');
  if (!left || !middle) return;
  const grid: string[][] = [[escapeTableCell(left), escapeTableCell(header[2].text.trim()), '←M←']];
  lines.forEach((row, i) => grid.push(['↑M↑', i === 0 ? escapeTableCell(middle) : '↑M↑', escapeTableCell(row[3].text.trim())]));
  return { end: table.rowStarts[6], markdown: renderMarkdownTable(grid, 3), recovered: false };
}

// A narrow label can span a list of lines inside the adjacent wide field.
function readMergedListField(words: number[], start: number): { end: number; markdown: string; recovered: boolean } | undefined {
  const top = extendedGeometryOffset(words, start);
  if (words[top + 1] !== 13 || words[top + 5] !== 35 || words[top + 7] !== 0 ||
      words[top + 9] !== 19 || words[top + 11] !== 0) return;
  const table = readRuledRows(words, start, true);
  if (!table || !table.extended || table.boundaries[0] !== 5 || table.rows.length < 7) return;
  const first = table.rows[0], following = table.rows[5];
  if (first.length !== 3 || first[0].text.trim() || following.length !== 5 ||
      following[0].left !== first[0].left || following[0].right !== first[0].right ||
      following[1].left !== first[1].left || following[1].right !== first[1].right ||
      following[2].left !== first[2].left || following[4].right !== first[2].right ||
      words[top + 8] !== first[1].right - first[1].left + 1 ||
      words[top + 12] !== first[2].right - first[2].left) return;
  const lines = table.rows.slice(0, 5);
  if (!lines.every((row, i) => {
    const tag = extendedGeometryOffset(words, table.rowStarts[i]);
    const closed = i === lines.length - 1;
    return row.length === 3 && !row[0].text.trim() && row.every((cell, column) =>
      cell.left === first[column].left && cell.right === first[column].right) &&
      row[2].text.trim() && words[tag + 1] === (closed ? 15 : 13) &&
      words[tag + 5] === (closed ? 43 : 35) && words[tag + 7] === (closed ? 8 : 0) &&
      words[tag + 8] === first[1].right - first[1].left + 1 &&
      words[tag + 9] === (closed ? 27 : 19) && words[tag + 11] === (closed ? 8 : 0) &&
      words[tag + 12] === first[2].right - first[2].left - (closed ? 2 : 0) &&
      (!closed || (words[tag + 13] === 8 && words[tag + 14] === 1));
  })) return;
  const label = lines.map(row => row[1].text.trim()).filter(Boolean).join(' ');
  if (!label) return;
  const contents = lines.map(row => row[2].text.trim()).join('\n');
  const grid = [['', ''], [escapeTableCell(label), escapeTableCell(contents)]];
  return { end: table.rowStarts[5], markdown: renderMarkdownTable(grid, 2), recovered: false };
}

// A narrow label can continue down the left of a short list of choices.
function readContinuedChoiceField(words: number[], start: number): { end: number; markdown: string; recovered: false } | undefined {
  const tag = extendedGeometryOffset(words, start);
  const firstSpan = start + words[start + 2];
  if (words[tag + 1] !== 13 || words[tag + 5] !== 19 || words[tag + 9] !== 19 ||
      words[firstSpan + 7] !== 2) return;

  const table = readRuledRows(words, start, true);
  if (!table?.extended || table.firstRecoveredRow !== undefined || table.rows.length < 4) return;

  const count = table.boundaries[0];
  if ((count !== 3 && count !== 5) || table.rows.length <= count) return;
  const rows = table.rows.slice(0, count);
  const first = rows[0];
  if (first.length !== 2 || !rows.every((row, index) => {
    const rowStart = table.rowStarts[index];
    const rowTag = extendedGeometryOffset(words, rowStart);
    const labelStart = rowStart + words[rowStart + 2];
    const closed = index === rows.length - 1;
    return row.length === 2 && row.every((cell, column) =>
      cell.left === first[column].left && cell.right === first[column].right) &&
      (words[labelStart + 7] === 2 || (count === 5 && words[labelStart + 7] === 0)) &&
      words[rowTag + 1] === (closed ? 15 : 13) &&
      words[rowTag + 5] === (closed ? 27 : 19) &&
      words[rowTag + 9] === (closed ? 27 : 19) &&
      new RegExp(`^[${index + 1}${String.fromCharCode(0xff11 + index)}][\\s　]`).test(row[1].text.trim());
  })) return;
  const labels = rows.map(row => row[0].text.trim());
  if (count === 3 ? !labels[0] || !labels[1] || labels[2] :
      labels.some((label, index) => Boolean(label) !== (index === 2))) return;

  const label = labels.filter(Boolean).join('\n');
  const choices = rows.map(row => row[1].text.trim()).join('\n');
  return {
    end: table.rowStarts[count],
    markdown: renderMarkdownTable([['', ''], [escapeTableCell(label), escapeTableCell(choices)]], 2),
    recovered: false,
  };
}

// A final ruled strip can contain several fields with text on two physical lines.
function readFormFooter(words: number[], start: number): { end: number; markdown: string; recovered: boolean } | undefined {
  const top = extendedGeometryOffset(words, start);
  if (words[top + 1] !== 21 || words[top + 5] !== 35 || words[top + 7] !== 0 ||
      ![9, 13, 17].every(offset => words[top + offset] === 19 && words[top + offset + 2] === 0)) return;
  const table = readRuledRows(words, start, true);
  if (!table || !table.extended || table.rows.length !== 3) return;
  const [first, second, border] = table.rows;
  if (first.length !== 5 || second.length !== 5 || border.length !== 1 ||
      first[0].text.trim() || second[0].text.trim() || border[0].text.trim() ||
      !second.every((cell, i) => cell.left === first[i].left && cell.right === first[i].right) ||
      border[0].left !== first[0].left || border[0].right !== first[0].right ||
      first.slice(1).filter(cell => cell.text.trim()).length + second.slice(1).filter(cell => cell.text.trim()).length < 2) return;
  const middle = extendedGeometryOffset(words, table.rowStarts[1]);
  const bottom = extendedGeometryOffset(words, table.rowStarts[2]);
  if (words[middle + 1] !== 21 || words[middle + 5] !== 35 || words[middle + 7] !== 0 ||
      ![9, 13, 17].every(offset => words[middle + offset] === 19 && words[middle + offset + 2] === 0) ||
      words[bottom + 1] !== 23 || words[bottom + 5] !== 37 ||
      words[bottom + 7] !== 20 || ![9, 13, 17].every(offset =>
        words[bottom + offset] === 21 && words[bottom + offset + 2] === 20) ||
      !first.slice(1).every((cell, i) => {
        const width = cell.right - cell.left;
        const offset = 8 + i * 4;
        return words[top + offset] === width + (i === 0 ? 1 : 0) &&
          words[middle + offset] === words[top + offset] &&
          words[bottom + offset] === width + (i === 0 ? 1 : i === 3 ? -2 : 0);
      }) || words[bottom + 21] !== 20 || words[bottom + 22] !== 1) return;
  const fields = first.slice(1).map((cell, i) => escapeTableCell(
    [cell.text.trim(), second[i + 1].text.trim()].filter(Boolean).join(' ')));
  return { end: table.end, markdown: renderMarkdownTable([fields], 4), recovered: false };
}

// A ruled header can precede data rows separated by empty margin-only lines.
function readSegmentedHeaderGrid(words: number[], start: number): { end: number; markdown: string; recovered: boolean } | undefined {
  const tag = extendedGeometryOffset(words, start);
  if (words[tag + 1] !== 17 || words[tag + 7] !== 36 || words[tag + 9] !== 20) return;
  const table = readRuledRows(words, start, true);
  if (!table || !table.extended || table.rows.length < 9) return;
  const rows = table.rows;
  const margin = rows[0][0];
  const isMargin = (row: RuledCell[]) => row.length === 1 && !row[0].text.trim() &&
    row[0].left === margin.left && row[0].right === margin.right;
  const group = rows[1], labels = rows[3];
  if (!isMargin(rows[0]) || !isMargin(rows[2]) || group.length !== 3 || labels.length !== 6 ||
      group[0].text.trim() || !labels.slice(1).every(cell => cell.text.trim()) ||
      group[0].left !== margin.left || group[0].right !== margin.right ||
      group[1].left !== labels[1].left || group[1].right !== labels[2].right ||
      group[2].left !== labels[3].left || group[2].right !== labels[5].right ||
      !group.slice(1).every(cell => cell.text.trim())) return;
  const top = extendedGeometryOffset(words, table.rowStarts[0]);
  const middle = extendedGeometryOffset(words, table.rowStarts[2]);
  if (words[top + 1] !== 17 || words[top + 7] !== 36 || words[top + 9] !== 20 ||
      words[top + 13] !== 20 || words[top + 10] !== group[1].right - group[1].left ||
      words[top + 14] !== group[2].right - group[2].left - 2 ||
      words[middle + 1] !== 29 || words[middle + 7] !== 36 ||
      ![9, 13, 17, 21, 25].every(offset => words[middle + offset] === 20) ||
      !labels.slice(1).every((cell, i) => words[middle + 10 + i * 4] ===
        cell.right - cell.left - (i === 4 ? 2 : 0))) return;
  const grid: string[][] = [
    [escapeTableCell(group[1].text.trim()), '←M←', escapeTableCell(group[2].text.trim()), '←M←', '←M←'],
    labels.slice(1).map(cell => escapeTableCell(cell.text.trim())),
  ];
  let index = 4;
  while (index + 1 < rows.length && isMargin(rows[index])) {
    const line = rows[index + 1];
    if (line.length !== labels.length || !line.every((cell, i) =>
        cell.left === labels[i].left && cell.right === labels[i].right) || line[0].text.trim()) break;
    const rule = extendedGeometryOffset(words, table.rowStarts[index]);
    if (words[rule + 1] !== 29 || words[rule + 7] !== 36 ||
        ![9, 13, 17, 21, 25].every(offset => words[rule + offset] === 20) ||
        words[rule + 8] + words[rule + 10] !== labels[1].right - labels[1].left ||
        !labels.slice(2).every((cell, i) => words[rule + 14 + i * 4] === cell.right - cell.left - (i === 3 ? 2 : 0))) return;
    grid.push(line.slice(1).map(cell => escapeTableCell(cell.text.trim())));
    index += 2;
  }
  if (grid.length < 4 || !rows[index] || !isMargin(rows[index]) || !rows[index + 1]) return;
  const bottom = extendedGeometryOffset(words, table.rowStarts[index]);
  if (words[bottom + 1] !== 33 || words[bottom + 7] !== 36 ||
      ![9, 13, 17, 21, 25, 29].every(offset => words[bottom + offset] === 20) ||
      words[bottom + 8] + words[bottom + 10] !== labels[1].right - labels[1].left ||
      words[bottom + 14] + words[bottom + 18] + 2 !== labels[2].right - labels[2].left ||
      !labels.slice(3).every((cell, i) => words[bottom + 22 + i * 4] ===
        cell.right - cell.left - (i === 2 ? 2 : 0))) return;
  return { end: table.rowStarts[index + 1], markdown: renderMarkdownTable(grid, 5), recovered: false };
}

// Merge lines inside full-width rules in a two-column form with an empty side margin.
function readPrefixedTwoColumnForm(words: number[], start: number): { end: number; markdown: string; recovered: boolean } | undefined {
  const table = readRuledRows(words, start);
  if (!table || table.rows.length < 7) return;
  const outer = table.rows[0];
  const first = table.rows[1];
  if (outer.length !== 1 || outer[0].text.trim() || first.length !== 3 || first[0].text.trim() ||
      outer[0].left !== 0 || first[0].left !== 0 || first[0].right - first[0].left > 2 ||
      first[1].left - first[0].right !== 2 || first[2].left - first[1].right !== 2 ||
      outer[0].right - first[2].right !== 2) return;
  const top = extendedGeometryOffset(words, table.rowStarts[0]);
  const startsWithRule = words[top + 1] === 9 && words[top + 5] === 8 &&
    words[top + 6] === outer[0].right - 7 && words[top + 7] === 8 && words[top + 8] === 1 &&
    table.boundaries[0] === 1;
  const continuesOnPage = words[top + 1] === 7 && words[top + 5] === 8 &&
    words[top + 6] === outer[0].right - 5 && table.boundaries[0] > 1;
  if (!startsWithRule && !continuesOnPage) return;
  const grid: string[][] = [['', '']];
  let end = 1;
  for (const boundary of table.boundaries.slice(startsWithRule ? 1 : 0)) {
    const band = table.rows.slice(end, boundary);
    if (!band.length || !band.every((row, index) => {
      const tag = extendedGeometryOffset(words, table.rowStarts[end + index]);
      const closed = index === band.length - 1;
      const style = closed ? 27 : 19;
      const line = closed ? 8 : 0;
      const rightWidth = first[2].right - first[2].left;
      const hasEndStyle = closed && words[tag + 1] === 15 && words[tag + 13] === 8 && words[tag + 14] === 1;
      if (!closed && row.length === 2 && row.every(cell => !cell.text.trim()) &&
          row[0].left === first[1].left + 2 && row[0].right === first[1].right &&
          row[1].left === first[2].left && row[1].right === first[2].right &&
          words[tag + 1] === 15 && words[tag + 5] === 36 && words[tag + 7] === 39 &&
          words[tag + 8] === 0 && words[tag + 9] === 0 && words[tag + 10] === first[1].right - first[1].left &&
          words[tag + 11] === 19 && words[tag + 12] === 0 && words[tag + 13] === 0 && words[tag + 14] === rightWidth) return true;
      const aligned = row.length === 3 && !row[0].text.trim() &&
        row.every((cell, column) => cell.left === first[column].left && cell.right === first[column].right);
      const splitRule = closed && words[tag + 1] === 17 && words[tag + 5] === 27 && words[tag + 7] === 8 &&
        words[tag + 9] === 8 && words[tag + 10] === 0 && words[tag + 11] === 8 &&
        words[tag + 8] + words[tag + 12] + 2 === first[1].right - first[1].left &&
        words[tag + 13] === 27 && words[tag + 15] === 8 && words[tag + 16] === rightWidth;
      if (aligned && splitRule) return true;
      return aligned && (words[tag + 1] === 13 || hasEndStyle) && words[tag + 5] === style && words[tag + 7] === line &&
        words[tag + 8] === first[1].right - first[1].left && words[tag + 9] === style && words[tag + 11] === line &&
        words[tag + 12] === rightWidth - (hasEndStyle ? 2 : 0);
    })) break;
    const text = [1, 2].map(column => band.map(row => row.length === 3 ? row[column].text.trim() : '').filter(Boolean).join(' '));
    if (!text[0]) return;
    grid.push(text.map(escapeTableCell));
    end = boundary;
  }
  if (grid.length < 4) return;
  if (end === table.rows.length && continuesOnPage) {
    const paragraph = table.end;
    const next = paragraph + words[paragraph + 2] + 1;
    const cell = next + words[next + 2];
    if (words[paragraph] !== 0x1c || words[paragraph + 1] !== 0x10 ||
        words[paragraph + words[paragraph + 2]] !== 10 || words[next] !== 0x1c || words[next + 1] !== 0x10) return;
    const nextGrid = isRuledParagraph(words, next) && isRuledCell(words, cell) &&
      words[cell + 4] === outer[0].left && words[cell + 5] === outer[0].right;
    const nextText = words[cell] >= 0x20;
    if (!nextGrid && !nextText) return;
    return { end: table.end, markdown: renderMarkdownTable(grid, 2), recovered: false };
  }
  if (end === table.rows.length || table.rows[end].length !== 1 || table.rows[end][0].text.trim() ||
      table.rows[end][0].left !== outer[0].left || table.rows[end][0].right !== outer[0].right) return;
  return { end: table.rowStarts[end], markdown: renderMarkdownTable(grid, 2), recovered: false };
}

// Restore a two-column form bounded by an outer rule and repeated horizontal rules.
function readPrefixedFormWithoutMargin(words: number[], start: number): { end: number; markdown: string; recovered: boolean } | undefined {
  const table = readRuledRows(words, start);
  if (!table || table.rows.length < 7 || table.boundaries[0] !== 1 ||
      table.boundaries.at(-1) !== table.rows.length) return;
  const outer = table.rows[0], first = table.rows[1];
  if (outer.length !== 1 || outer[0].text.trim() || outer[0].left !== 0 || first.length !== 2 ||
      first[0].left !== 2 || first[1].left - first[0].right !== 2 || outer[0].right - first[1].right !== 2) return;
  const top = extendedGeometryOffset(words, table.rowStarts[0]);
  if (words[top + 1] !== 11 || words[top + 5] !== 8 || words[top + 6] !== outer[0].right - 8 ||
      words[top + 7] !== 8 || words[top + 8] !== 1 || words[top + 9] !== 8 || words[top + 10] !== 2) return;
  const grid: string[][] = [['', '']];
  let begin = 1;
  for (const boundary of table.boundaries.slice(1)) {
    const band = table.rows.slice(begin, boundary);
    if (!band.length || !band.every((row, index) => {
      const tag = extendedGeometryOffset(words, table.rowStarts[begin + index]);
      const closed = index === band.length - 1;
      const style = closed ? 27 : 19;
      const rule = closed ? 8 : 0;
      return row.length === 2 && row.every((cell, i) => cell.left === first[i].left && cell.right === first[i].right) &&
        words[tag + 1] === (closed ? 17 : 13) && words[tag + 5] === style && words[tag + 7] === rule &&
        words[tag + 8] === first[0].right - first[0].left && words[tag + 9] === style && words[tag + 11] === rule &&
        words[tag + 12] === first[1].right - first[1].left - (closed ? 5 : 0) &&
        (!closed || (words[tag + 13] === 8 && words[tag + 14] === 1 && words[tag + 15] === 8 && words[tag + 16] === 2));
    })) return;
    const text = [0, 1].map(column => band.map(row => row[column].text.trim()).filter(Boolean).join(' '));
    if (!text[0]) return;
    grid.push(text.map(escapeTableCell));
    begin = boundary;
  }
  if (grid.length < 4 || begin !== table.rows.length) return;
  return { end: table.end, markdown: renderMarkdownTable(grid, 2), recovered: false };
}

// Read only three-column forms whose two physical lines are closed by the same rules.
function readPrefixedGrid(words: number[], start: number): { end: number; markdown: string; recovered: boolean } | undefined {
  const table = readRuledRows(words, start);
  if (!table || table.rows.length < 7 || table.rows.length % 2 !== 1 ||
      table.rows[0].length !== 1 || table.rows[0][0].text.trim()) return;
  const top = extendedGeometryOffset(words, table.rowStarts[0]);
  const outer = table.rows[0][0];
  if (outer.left !== 0 || outer.right !== words[top + 2] || words[top + 1] !== 11 ||
      words[top + 5] !== 8 || words[top + 6] !== outer.right - 6 ||
      words[top + 7] !== 8 || words[top + 8] !== 1 || words[top + 9] !== 8) return;
  const rows = table.rows.slice(1);
  const spans = rows[0];
  if (spans.length !== 3 || !rows.every(row => row.length === 3 && row.every((cell, i) =>
      cell.left === spans[i].left && cell.right === spans[i].right))) return;
  const grid: string[][] = [['', '', '']];
  let parentStarted = false;
  for (let i = 0; i < rows.length; i += 2) {
    const first = rows[i], second = rows[i + 1];
    const a = extendedGeometryOffset(words, table.rowStarts[i + 1]);
    const b = extendedGeometryOffset(words, table.rowStarts[i + 2]);
    const width = spans.map(cell => cell.right - cell.left);
    if (words[a + 1] !== 17 || words[b + 1] !== 21 ||
        !width.every((value, column) => words[a + 5 + column * 4] === 19 &&
          words[a + 7 + column * 4] === 0 && words[a + 8 + column * 4] === value) ||
        words[b + 9] !== 27 || words[b + 11] !== 8 || words[b + 12] !== width[1] ||
        words[b + 13] !== 27 || words[b + 15] !== 8 || words[b + 16] !== width[2] - 3 ||
        words[b + 17] !== 8 || words[b + 18] !== 1 || words[b + 19] !== 8 ||
        !first[1].text.trim() || second[1].text.trim()) return;
    const label = [first[0].text, second[0].text].join('').replace(/\n/g, '').trim();
    if (label && parentStarted) return;
    if (label) parentStarted = true;
    else if (!parentStarted) return;
    grid.push([label || '↑M↑', first[1].text.trim(),
      [first[2].text.trim(), second[2].text.trim()].filter(Boolean).join(' ')]
      .map(escapeTableCell));
    if (words[b + 5] === 27 && words[b + 7] === 8 && words[b + 8] === width[0]) parentStarted = false;
    else if (words[b + 5] !== 19 || words[b + 7] !== 0 || words[b + 8] !== width[0]) return;
  }
  if (parentStarted) return;
  return { end: table.end, markdown: renderMarkdownTable(grid, 3), recovered: false };
}

// The edge bands around an isolated field carry rules but no text.
function readEmptyFieldEdge(words: number[], start: number, width: number, side: 'top' | 'bottom'): number | undefined {
  const length = words[start + 2];
  const tag = start + 4;
  const top = side === 'top';
  if (length !== (top ? 31 : 29) || !isExtendedRuledParagraph(words, start, length) ||
      words[tag] !== 0x8f || words[tag + 2] !== width ||
      words[tag + 5] !== (top ? 38 : 37)) return;

  const first = start + length;
  const outerLeft = words[first + 16];
  if (top && (outerLeft <= 2 || outerLeft >= width)) return;
  const spans = top ? [[0, 2], [outerLeft, width]] : [[0, 2]];
  for (const [index, [left, right]] of spans.entries()) {
    const p = first + index * 12;
    if (!isRuledCell(words, p) || words[p + 4] !== left || words[p + 5] !== right ||
        words[p + 6] !== 0xff || words[p + 7] !== 0 || words[p + 8] !== 12 ||
        words[p + 9] !== 0 || words[p + 10] !== 0x30) return;
  }
  const end = first + spans.length * 12;
  if (words[end] === 0x0e) return end + 1;
}

// A standalone form line can mix a closed label span and an open value span.
function readMixedFormLine(words: number[], start: number, edgeLeft?: number): { end: number; markdown: string; recovered: boolean } | undefined {
  const length = words[start + 2];
  const tag = start + 4;
  if (!isExtendedRuledParagraph(words, start, length) || words[tag] !== 0x8f) return;
  const geometryLength = words[tag + 1];
  const width = words[tag + 2];
  const trailingMargin = geometryLength === 15 && words[tag + 5] === 35;
  const closedValue = geometryLength === 13 && words[tag + 5] === 35;
  if (geometryLength !== 15 && !closedValue) return;

  const flags = [0xff, 3, closedValue ? 3 : 0xff];
  if (trailingMargin) flags.push(0xff);

  let cursor = start + length;
  const cells: RuledCell[] = [];
  for (const flag of flags) {
    if (words[cursor] !== 0x1c || words[cursor + 1] !== 0x30 ||
        words[cursor + 2] !== 12 || words[cursor + 6] !== flag ||
        words[cursor + 7] !== 0 || words[cursor + 8] !== 12 ||
        words[cursor + 9] !== 0 || words[cursor + 10] !== 0x30 ||
        words[cursor + 11] !== 0x1f) return;

    const left = words[cursor + 4], right = words[cursor + 5];
    const previous = cells.at(-1);
    if (left >= right || (previous && left <= previous.right)) return;
    cursor += 12;
    let text = '';
    while (words[cursor] >= 0x20) text += String.fromCharCode(words[cursor++]);
    cells.push({ left, right, text });
  }
  const [margin, label, value, outer] = cells;
  if (margin.left !== 0 || margin.right !== 2 || margin.text ||
      !label.text.trim() || value.left !== label.right + 2 || words[cursor] !== 0x0e) return;
  if (outer) {
    if (outer.text || outer.left !== value.right + 2 || outer.right !== width ||
        (edgeLeft !== undefined && outer.left !== edgeLeft) ||
        words[tag + 8] !== label.right - label.left + 1) return;
  } else if (value.right !== width - 2 || (!closedValue && !value.text.trim())) return;

  return {
    end: (closedValue ? readEmptyFieldEdge(words, cursor + 1, width, 'bottom') : undefined) ?? cursor + 1,
    markdown: renderMarkdownTable([[escapeTableCell(label.text.trim()), escapeTableCell(value.text.trim())]], 2),
    recovered: false,
  };
}

export function readRuledTable(words: number[], start: number): { end: number; markdown: string; recovered: boolean } | undefined {
  const prefixed = words[start + 4] === 2 && words[start + 5] === 3 && words[start + 7] === 76;
  if (prefixed) return readPrefixedTwoColumnForm(words, start) ??
    readPrefixedFormWithoutMargin(words, start) ?? readPrefixedGrid(words, start);
  const finalField = readFinalFormField(words, start);
  if (finalField) return finalField;
  const fields = readFormFields(words, start);
  if (fields) return fields;
  const openingFields = readOpeningFormFields(words, start);
  if (openingFields) return openingFields;
  const mergedEntries = readMergedEntryGrid(words, start);
  if (mergedEntries) return mergedEntries;
  const continuedChoices = readContinuedChoiceField(words, start);
  if (continuedChoices) return continuedChoices;
  const mergedList = readMergedListField(words, start);
  if (mergedList) return mergedList;
  const footer = readFormFooter(words, start);
  if (footer) return footer;
  const segmented = readSegmentedHeaderGrid(words, start);
  if (segmented) return segmented;
  if (words[start + 4] === 0x8f && words[start + 9] === 38) {
    const form = readInsetForm(words, start);
    if (form) return form;
  }
  const width = words[start + 6];
  const afterTop = readEmptyFieldEdge(words, start, width, 'top');
  if (afterTop !== undefined && words[afterTop + 6] === width &&
      words[afterTop + 9] === 35 && words[afterTop + 5] === 15) {
    const field = readMixedFormLine(words, afterTop, words[start + words[start + 2] + 16]);
    if (field) return field;
  }
  const mixedLine = readMixedFormLine(words, start);
  if (mixedLine) return mixedLine;
  const table = readRuledRows(words, start);
  if (!table) return;
  let mergedBands = false;
  let rows = table.extended ? restoreSplitBlankFields(table.rows, table.boundaries) : table.rows;
  if (table.extended && rows.length >= 8 && rows[0].length === 2 && rows[0].every(cell => !cell.text.trim())) {
    const separators = rows.flatMap((row, i) => row.length === 2 && row.every(cell => !cell.text.trim()) ? [i] : []);
    const data = rows.find(row => row.length === 6);
    const hasHorizontalRules = data && separators.every((index, position) => {
      const tag = extendedGeometryOffset(words, table.rowStarts[index]);
      const style = position === 0 ? 22 : position === separators.length - 1 ? 21 : 23;
      const widths = [data[1].right - data[1].left, data[2].right - data[2].left,
        data[3].right - data[3].left - 2, data[4].right - data[4].left];
      const offsets = [5, 9, 13, 19];
      return words[tag + 1] === 25 && words[tag + 2] === data[5].right &&
        offsets.every((offset, i) => words[tag + offset] === style && words[tag + offset + 1] === 0 &&
          words[tag + offset + 2] === 20 && words[tag + offset + 3] === widths[i]) &&
        words[tag + 17] === 20 && words[tag + 18] === 1;
    });
    if (data && hasHorizontalRules && separators.length >= 3 && separators[0] === 0 && separators.at(-1) === rows.length - 1 &&
        !data[0].text.trim() && !data[5].text.trim() &&
        rows.every(row => row.length === 2 ? row.every((cell, i) =>
          cell.left === data[i === 0 ? 0 : 5].left && cell.right === data[i === 0 ? 0 : 5].right && !cell.text.trim()) :
          row.length >= 3 && row.every(cell => data.some(span => span.left === cell.left && span.right === cell.right)) &&
          row[0].left === data[0].left && row.at(-1)!.right === data[5].right &&
          !row[0].text.trim() && !row.at(-1)!.text.trim()) &&
        separators.slice(1).every((position, i) => {
          const band = rows.slice(separators[i] + 1, position);
          const populated = data.slice(1, 5).filter(span => band.some(row =>
            row.some(cell => cell.left === span.left && cell.text.trim())));
          return band.length >= 2 && populated.length >= 2;
        })) {
      const merged = separators.slice(1).map((position, i) => data.slice(1, 5).map((cell, column) => ({
        ...cell, text: rows.slice(separators[i] + 1, position).map(row => row.find(item => item.left === data[column + 1].left)?.text.trim() ?? '').filter(Boolean).join(' '),
      })));
      rows = [data.slice(1, 5).map(cell => ({ ...cell, text: '' })), ...merged];
      mergedBands = true;
    }
  }
  const gridBoundaries = mergedBands ? [] : table.boundaries;
  joinVerticalLabels(rows, gridBoundaries);
  let reconstructed = reconstructGrid(rows, table.extended, gridBoundaries);
  let end = table.end;
  if (!reconstructed && table.extended && !mergedBands) {
    const split = table.boundaries[0];
    const first = rows[0], next = rows[split];
    if (split >= 3 && next?.length >= 4 && first.length >= 4 &&
        first[0].left === next[0].left && first.at(-1)!.right === next.at(-1)!.right &&
        next.slice(1).filter(cell => !first.some(other => other.left === cell.left)).length >= 3) {
      reconstructed = reconstructGrid(rows.slice(0, split), true);
      end = table.rowStarts[split];
    }
  }
  if (!reconstructed && table.extended && !mergedBands) {
    for (const split of table.boundaries) {
      const band = rows.slice(split, split + 3);
      if (split < 3 || band.length !== 3 || !table.boundaries.includes(split + 3)) continue;
      const [label, ...blanks] = band;
      const span = label[0];
      if (label.length !== 1 || !span.text.trim() || !blanks.every(line =>
          line.length === 1 && !line[0].text.trim() &&
          line[0].left === span.left && line[0].right === span.right)) continue;
      const before = rows.slice(0, split);
      if (!before.every(line => line.length >= 2 && line[0].left === span.left &&
          line.at(-1)!.right === span.right)) continue;
      reconstructed = reconstructGrid(before, true);
      if (reconstructed) {
        end = table.rowStarts[split];
        break;
      }
    }
  }
  // A ruled inset grid can sit inside a wider form, with empty side margins.
  if (!reconstructed && table.extended) {
    const first = rows[0];
    if (first?.length === 4 && rows[1] && !first[0].text.trim() && !first[3].text.trim() &&
        first[0].right - first[0].left <= 4 && first[3].right - first[3].left <= 4 &&
        first[1].text.trim() && first[2].text.trim()) {
      const divider = rows[1];
      const rule = extendedGeometryOffset(words, table.rowStarts[1]);
      const hasDivider = divider?.length === 2 && divider.every((cell, index) => {
        const margin = first[index === 0 ? 0 : 3];
        return cell.left === margin.left && cell.right === margin.right && !cell.text.trim();
      }) && words[rule + 1] >= 17 && words[rule + 9] === 23 && words[rule + 11] === 20 &&
        words[rule + 13] === 23 && words[rule + 15] === 20;
      const dataStart = 2;
      let split = dataStart;
      while (split < rows.length && rows[split].length === 4 && rows[split].every((cell, index) =>
          cell.left === first[index].left && cell.right === first[index].right && !cell.text.trim())) split++;
      const next = rows[split];
      if (hasDivider && split - dataStart >= 2 && next?.length === 1 && !next[0].text.trim() &&
          next[0].left === first[3].left && next[0].right === first[3].right) {
        reconstructed = reconstructGrid([first, ...rows.slice(dataStart, split)].map(row => row.slice(1, 3)), true);
        end = table.rowStarts[split];
      }
    }
  }
  if (!reconstructed) return;
  return {
    end,
    recovered: table.firstRecoveredRow !== undefined && table.rowStarts[table.firstRecoveredRow] < end,
    markdown: renderMarkdownTable(reconstructed.grid, reconstructed.columnCount),
  };
}
