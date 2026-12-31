import { isEmbeddedReference } from './embedded-reference.js';
import { isTextFieldEnd, readRuby } from './text-records.js';
import { escapeMarkdownText } from './markdown-text.js';
import { escapeTableCell, renderMarkdownTable } from './markdown-table.js';

export function isRuledParagraph(words: number[], offset: number): boolean {
  const length = words[offset+2];
  if (words[offset] !== 0x1c || words[offset + 1] !== 0x10 || length < 17 ||
      words[offset + length - 1] !== 0x1f) return false;
  if (words[offset + 5] === 1 && words[offset + 7] === 2 && words[offset + 8] === 3 &&
      words[offset + 12] === 0x8f) return true;

  return isExtendedRuledParagraph(words, offset, length);
}
function isExtendedRuledParagraph(
  words: number[], offset: number, length: number, tag = extendedGeometryOffset(words, offset),
): boolean {
  // Extended ruled-row headers carry geometry in a length-prefixed 0x8f record.
  if (words[offset + length - 4] !== length || words[offset + length - 2] !== 0x10) return false;
  const geometryLength = words[tag + 1];
  const terminator = offset + length - 6;
  return words[tag] === 0x8f && geometryLength >= 5 && tag + 2 + geometryLength === terminator &&
    words[terminator] === 0xffff && words[terminator + 1] === 0;
}

function spacedGridGeometry(words: number[], start: number): number | undefined {
  if (words[start + 4] !== 2 || words[start + 5] !== 3 || words[start + 6] !== 0 ||
      words[start + 7] !== 102 || words[start + 8] !== 0 || words[start + 9] !== 32 ||
      words[start + 10] !== 4) return;
  let tag = start + 15;
  if (words[tag] === 36 && words[tag + 1] === 1 && words[tag + 2] === 2) tag += 3;
  if (words[tag] !== 0x8f) return;
  if (words[tag + 4] === 3 && [35, 43, 53, 59, 69].includes(words[tag + 1])) return tag;
  if (words[tag + 4] === 0 && words[tag + 1] === 9 && words[tag + 8] === words[tag + 2] - 4 &&
      [19, 21, 22].includes(words[tag + 5])) return tag;
  if (words[tag + 4] === 1 || (words[tag + 4] === 5 && [15, 19, 21, 23].includes(words[tag + 1]))) return tag;
}

function hasSplitCaptionRule(words: number[], start: number): boolean {
  return words[start + 4] === 2 && words[start + 5] === 3 && words[start + 6] === 0 &&
    words[start + 7] === 102 && words[start + 8] === 0 && words[start + 9] === 0x8f &&
    words[start + 10] === 7 && words[start + 14] === 34;
}

function extendedGeometryOffset(words: number[], offset: number): number {
  if (words[offset + 4] === 2 && words[offset + 5] === 3 && words[offset + 7] === 102) {
    for (const tag of [offset + 9, offset + 15]) {
      if (words[tag] === 143 && words[tag + 2] === 204 && words[tag + 4] === 3 &&
          [27, 33, 35, 37].includes(words[tag + 1])) return tag;
    }
  }
  if (words[offset + 4] === 2 && words[offset + 5] === 3 && words[offset + 7] === 102) {
    const direct = offset + 9;
    const inset = offset + 15;
    if (words[direct] === 0x8f && words[direct + 1] === 7 &&
        words[direct + 2] === 204 && words[direct + 4] === 107) return direct;
    if (words[inset] === 0x8f && words[inset + 1] === 11 &&
        words[inset + 2] === 204 && [53, 71].includes(words[inset + 4])) return inset;
  }
  const compact = offset + 9;
  if (words[offset + 4] === 2 && words[offset + 5] === 3 &&
      words[offset + 7] === 102 && words[compact] === 0x8f &&
      words[compact + 2] === 204 && words[compact + 4] === 1 &&
      [19, 35].includes(words[compact + 1])) return compact;
  const staffLabel = offset + 15;
  if (words[offset + 2] === 53 && words[offset + 4] === 2 && words[offset + 5] === 3 &&
      words[offset + 7] === 102 && words[offset + 9] === 32 && words[offset + 10] === 4 &&
      words[staffLabel] === 36 && words[staffLabel + 1] === 1 && words[staffLabel + 2] === 1 &&
      words[staffLabel + 3] === 0x8f && words[staffLabel + 4] === 27 &&
      words[staffLabel + 5] === 204 && words[staffLabel + 7] === 1) return staffLabel + 3;
  if (words[offset + 2] === 32 && words[offset + 7] === 102 &&
      [143, 15, 204, 0, 1, 35, 0, 0, 68, 35, 0, 0, 22, 35, 0, 0, 106]
        .every((value, i) => words[compact + i] === value)) return compact;
  if (words[offset + 2] === 23 &&
      [80, 2, 2, 65532, 143, 7, 176, 0, 0, 8, 173, 0, 0]
        .every((value, i) => words[offset + 4 + i] === value)) return offset + 8;
  const spaced = spacedGridGeometry(words, offset);
  if (spaced !== undefined) return spaced;
  let tag = offset + 4;
  if (hasSplitCaptionRule(words, offset)) return tag + 5;
  if (words[tag] === 2 && words[tag + 1] === 3 && words[tag + 2] === 0 &&
      (words[tag + 3] === 76 || (words[tag + 3] === 102 && words[tag + 6] === 15 &&
        words[tag + 10] === 8 && words[tag + 14] === 8 && words[tag + 18] === 8)) && words[tag + 4] === 0) tag += 5;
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
  if (context === 'paragraph' && width === 176 && words[tag + 4] === 1) {
    // These single cells carry the vertical sides of a running example box.
    const prose = left === 4 && right === width - 4 &&
      words[tag + 1] === 11 &&
      [35, 0, 0, 170, 35, 0, 0, 0].every((value, i) => words[tag + 5 + i] === value);
    const caption = left === 8 && right === 28 && words[tag + 1] === 19 &&
      [38, 0, 36, 2, 164, 1, 0, 19, 100, 1, 36, 143, 34, 0, 0, 0]
        .every((value, i) => words[tag + 5 + i] === value);
    if (prose) {
      let end = cell + 12;
      while (words[end] >= 0x20 || words[end] === 10) end++;
      if (words[end] === 14 || words[end] === 12) return cell;
    }
    if (prose || caption) {
      const row = readRuledRows(words, offset, true, 1)?.rows[0];
      if (row?.length === 1 && (prose || row[0].text.trim() === '＜記載例＞')) return cell;
    }
    // The blank left margin can carry the opening strokes of an equipment table.
    if (left === 4 && right === 12 && words[tag + 1] === 43 &&
        words[tag + 5] === 35 && words[tag + 9] === 38 &&
        [0x3000, 0x3000, 10, 14].every((value, i) => words[cell + 12 + i] === value) &&
        readEquipmentCapacityGrid(words, cell + 16)) return cell;
  }
  if (context === 'paragraph' && width === 176 && words[tag + 4] === 0 && words[cell + 12] === 14) {
    const full = left === 0 && right === width && words[tag + 1] === 7 &&
      [8, 173, 0].every((value, i) => words[tag + 5 + i] === value);
    const inset = left === 2 && right === width - 2 && words[tag + 1] === 9 &&
      [19, 0, 0, 172, 19, 0].every((value, i) => words[tag + 5 + i] === value);
    if (full || inset) return cell;
  }
  // A full-width blank may carry just the top stroke of a right-hand box.
  // Require the matching margin and closing stroke on its first text line.
  if (context === 'paragraph' && tag === offset + 4 && words[tag + 1] === 7 &&
      words[tag + 5] === 8 && left === 0 && right === width &&
      words[cell + 12] === 10 && words[cell + 13] === 14) {
    const margin = words[tag + 4];
    const next = cell + 14;
    const lower = extendedGeometryOffset(words, next);
    if (margin > 0 && margin < width - 4 && words[tag + 6] === width - margin - 3 &&
        isRuledParagraph(words, next) && words[lower + 1] === 9 && words[lower + 2] === width &&
        words[lower + 4] === margin && words[lower + 5] === 27 && words[lower + 7] === 8 &&
        words[lower + 8] === width - margin - 4) return cell;
  }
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
    words[offset + 5] === 0 && (words[offset + 12] === 14 || words[offset + 12] === 12 ||
      (words[offset + 12] === 10 && words[offset + 13] === 14));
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

// A short frame followed by an empty right margin encloses one line of
// prose. Leave its text and formatting to the ordinary paragraph renderer.
function insetHeadingEnd(words: number[], start: number, top: number): number | undefined {
  const width = words[top + 2], right = words[top + 6] + 1;
  if (words[top + 4] !== 0 || words[top + 5] !== 8 || right <= 2 || right + 2 >= width ||
      words[top + 8] !== width - right - 2) return;
  const edge = start + words[start + 2];
  if (!isRuledCell(words, edge) || words[edge + 4] !== 0 || words[edge + 5] !== width ||
      words[edge + 12] !== 10 || words[edge + 13] !== 14) return;
  const line = edge + 14;
  const tag = extendedGeometryOffset(words, line);
  if (!isRuledParagraph(words, line) || !isExtendedRuledParagraph(words, line, words[line + 2]) ||
      words[tag + 1] !== 11 || words[tag + 2] !== width || words[tag + 4] !== 0 ||
      words[tag + 5] !== 27 || words[tag + 7] !== 8 || words[tag + 8] !== right - 2 ||
      words[tag + 9] !== 19 || words[tag + 12] !== width - right - 3) return;
  const title = line + words[line + 2];
  if (!isRuledCell(words, title) || words[title + 4] !== 2 || words[title + 5] !== right) return;
  let margin = title + 12;
  while (words[margin] >= 32) margin++;
  if (margin === title + 12 || !isRuledCell(words, margin) || words[margin + 4] !== right + 2 ||
      words[margin + 5] !== width || words[margin + 12] !== 14) return;
  return margin + 13;
}

// A ruled heading followed by a text-free dividing band can stay as prose.
// The notification form uses two margin cells to position the filing
// number and a single wide text cell for the addressee and declaration.
function notificationProseEnd(words: number[], start: number): number | undefined {
  const tag = start + 4;
  if (words[tag] !== 143 || words[tag + 2] !== 232 || words[tag + 4] !== 5) return;
  const opening = [143, 11, 232, 0, 5, 38, 0, 36, 38, 34, 0, 0, 184];
  const closing = [143, 15, 232, 0, 5, 39, 0, 36, 38, 37, 0, 36, 182, 34, 0, 0, 0];
  const deputyClosing = [143, 17, 232, 0, 5, 39, 0, 36, 38, 37, 0, 36, 178, 36, 3, 34, 0, 0, 0];
  if ([opening, closing, deputyClosing].some(shape => shape.every((value, i) => words[tag + i] === value))) {
    const boundary = readRuledRows(words, start, true, 1);
    const cells = boundary?.rows[0];
    if (boundary && cells && cells[0].left === 0 && cells[0].right === 4 &&
        cells.every(cell => !cell.text.trim()) &&
        (cells.length === 1 || (cells.length === 2 && cells[1].left === 48 && cells[1].right === 232))) {
      return boundary.end;
    }
  }
  if (words[start + 2] !== 23 || words[start + 4] !== 0x8f ||
      words[start + 5] !== 11 || words[start + 6] !== 232 || words[start + 8] !== 5 ||
      ![35, 0, 0].every((value, i) => words[start + 9 + i] === value)) return;
  const numberField = [38, 35, 0, 0, 184].every((value, i) => words[start + 12 + i] === value);
  const fullLine = [222, 35, 0, 0, 0].every((value, i) => words[start + 12 + i] === value);
  if (!numberField && !fullLine) return;
  const table = readRuledRows(words, start, true, 1);
  const row = table?.rows[0];
  if (!table || !row || row.length !== (numberField ? 3 : 2) ||
      row[0].left !== 0 || row[0].right !== 4 || row[0].text.trim() ||
      row[1].left !== 8 || row[1].right !== (numberField ? 44 : 228)) return;
  if (numberField && (row[2].left !== 48 || row[2].right !== 232 || row[2].text.trim())) return;
  return table.end;
}

export function ruledHeadingEnd(words: number[], start: number): number | undefined {
  const boxed = boxedSectionTitleEnd(words, start) ?? notificationProseEnd(words, start);
  if (boxed !== undefined) return boxed;
  const length = words[start + 2];
  const tag = extendedGeometryOffset(words, start);
  if (!isExtendedRuledParagraph(words, start, length)) return;
  if (words[tag + 1] === 7) {
    if (!hasSplitCaptionRule(words, start)) return insetHeadingEnd(words, start, tag);
    // There is a short caption between the two blank spans and the party table.
    const first = start + length, second = first + 12;
    const width = words[tag + 2], split = words[tag + 4];
    if (split <= 1 || words[tag + 6] !== 0 || words[tag + 7] !== 0 || words[tag + 8] !== width - split - 3 ||
        !isRuledCell(words, first) || words[first + 4] !== 0 || words[first + 5] !== split - 1 ||
        !isRuledCell(words, second) || words[second + 4] !== split + 3 || words[second + 5] !== width ||
        words[second + 12] !== 14) return;
    const caption = second + 13;
    let next = caption;
    while (words[next] >= 32 && next - caption < 128) next++;
    if (next === caption || words[next++] !== 10 || !isRuledParagraph(words, next)) return;
    const below = extendedGeometryOffset(words, next);
    if (words[below + 1] === 15 && words[below + 2] === width && words[below + 5] === 8 &&
        words[below + 9] === 8 && words[below + 13] === 8) return caption;
    return;
  }
  if (words[start + 4] !== 0x20 || words[tag + 1] !== 11 ||
      words[tag + 5] !== 19 || words[tag + 9] !== 19) return;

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

// After the header divider some 0x66 forms omit the spacing record.
// Accept this shorter paragraph only while reading an already opened grid.
function isCompactEntry(words: number[], offset: number): boolean {
  const length = words[offset + 2];
  return words[offset] === 0x1c && words[offset + 1] === 0x10 && length >= 22 &&
    words[offset + length - 1] === 0x1f && words[offset + 4] === 2 && words[offset + 5] === 3 && words[offset + 6] === 0 &&
    words[offset + 7] === 102 && words[offset + 8] === 0 && words[offset + 13] === 1 &&
    isExtendedRuledParagraph(words, offset, length, offset + 9);
}

function readRuledRows(
  words: number[], start: number, extra = false, maxRows = Infinity, hasObjectOutput?: (offset: number) => boolean,
): { end: number; rows: RuledCell[][]; extended: boolean; boundaries: number[]; rowStarts: number[]; firstRecoveredRow?: number } | undefined {
  const rows: RuledCell[][] = [];
  let cursor = start;
  const boundaries: number[] = [];
  const rowStarts: number[] = [];
  let firstRecoveredRow: number | undefined;
  let previousClosed = false;
  const extended = isExtendedRuledParagraph(words, start, words[start + 2]);
  const prefixed = words[start + 4] === 2 && words[start + 5] === 3 && words[start + 7] === 76;
  const top = extra ? spacedGridGeometry(words, start) : undefined;
  const groupSize = top !== undefined && words[top + 4] === 1 && words[top + 5] === 38
    ? words[top + 1] : 0;
  const compactBody = groupSize === 35 || groupSize === 47 || groupSize === 53;
  while (rows.length < maxRows) {
    // A parcel form can anchor several drawings between physical lines.
    // Never skip a frame that the caller will render as an image or a box.
    if (groupSize === 35 && rows.length && boundaries.length < 2 && hasObjectOutput) {
      while (isEmbeddedReference(words, cursor)) {
        const next = afterFloatingObject(words, cursor);
        if (next === undefined || hasObjectOutput(cursor)) return;
        cursor = next;
      }
    }
    const compact = compactBody && boundaries.length > 0 && isCompactEntry(words, cursor);
    if (!compact && (!isRuledParagraph(words, cursor) ||
        isExtendedRuledParagraph(words, cursor, words[cursor + 2]) !== extended)) break;
    if (extended && cursor !== start &&
        words[extendedGeometryOffset(words, cursor) + 4] === 53 &&
        words[extendedGeometryOffset(words, start) + 4] !== 53) break;
    // A two-part opening rule belongs to the following caption, even when
    // it is stored immediately after the last row of the preceding form.
    if (cursor !== start && hasSplitCaptionRule(words, cursor)) break;
    if (extended && words[extendedGeometryOffset(words, cursor) + 1] === 9 &&
        standaloneRuledLineCell(words, cursor, 'grid') !== undefined) break;
    let p = cursor + words[cursor + 2];
    if (extended && isEmptyRuledBoundary(words, p)) {
      // Leave page breaks for the renderer after closing the preceding grid.
      if (words[p + 12] === 12) break;
      if (rows.length > 0 && boundaries.at(-1) !== rows.length) boundaries.push(rows.length);
      cursor = p + (words[p + 12] === 10 ? 14 : 13);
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
        // The vote summary carries empty formatting fields in its right margin.
        if (left === 80 && right === 204 && !text.trim() &&
            words[extendedGeometryOffset(words, cursor) + 4] === 53 &&
            [11, 2].some(kind => [
              28, 0, 21, 0, 86, 0, 1030, 16, 0, kind, 0, 0, 0, kind === 11 ? 9 : 0,
              0, 0, 0, 21, 0, 0, 31, 28, 1, 7, 0, 0, 0, 29, 8, 30, 5, 0, 1, 31,
            ].every((value, i) => words[p + i] === value))) {
          p += 34;
          continue;
        }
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
    if (extended && previous?.length === 2 && cells.length === 1 &&
        previous.every(cell => !cell.text.trim()) && cells[0].text.trim() &&
        cells[0].left === previous[0].left && cells[0].right === previous[1].right) {
      const bottom = extendedGeometryOffset(words, rowStarts.at(-1)!);
      const continuation = p + 1;
      // A ruled writing area can close before full-width prose in the same
      // paragraph family. Require the two bottom strokes and a prose continuation.
      if (words[bottom + 1] === 13 && words[bottom + 5] === 27 && words[bottom + 7] === 8 &&
          words[bottom + 9] === 27 && words[bottom + 11] === 8 &&
          isRuledParagraph(words, continuation) && words[continuation + 4] === 32) {
        const next = continuation + words[continuation + 2];
        if (isRuledCell(words, next) && words[next + 4] === cells[0].left &&
            words[next + 5] === cells[0].right) break;
      }
    }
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

// A narrow label band is rendered separately. The visible grid starts after it.
// Saved wrap record following a floating object in observed form documents.
const floatingObjectWrap = [28, 1, 7, 0, 0, 1, 29, 2, 30, 5, 0, 1, 31];

function afterFloatingObject(words: number[], offset: number): number | undefined {
  if (!isEmbeddedReference(words, offset) ||
      !floatingObjectWrap.every((word, index) => words[offset + 14 + index] === word)) return;
  return offset + 14 + floatingObjectWrap.length;
}

// A floating label can be anchored at the wrap before a full-width
// continuation line. Match the continuation and the grid that follows it.
export function gridAfterLabelWrap(words: number[], offset: number): number | undefined {
  if (words[offset - 1] !== 10 || words[offset - 2] < 32 ||
      !isEmbeddedReference(words, offset)) return;
  const line = afterFloatingObject(words, offset);
  if (line === undefined) return;
  if (!isRuledParagraph(words, line) || words[line + 2] !== 25 ||
      words[line + 4] !== 32 || words[line + 5] !== 4 || words[line + 10] !== 143) return;
  const width = words[line + 12];
  const cell = line + 25;
  if (!isRuledCell(words, cell) || words[cell + 4] !== 0 ||
      words[cell + 5] !== width || words[cell + 12] < 32) return;
  let end = cell + 12;
  while (words[end] >= 32) end++;
  if (words[end] !== 14) return;

  const grid = end + 1;
  if (!isRuledParagraph(words, grid) || words[grid + 4] !== 143 ||
      words[grid + 6] !== width || words[grid + 9] !== 19) return;
  const labelBand = grid + words[grid + 2];
  if (!isRuledCell(words, labelBand) || words[labelBand + 4] <= 0 ||
      words[labelBand + 5] >= width || !isRuledCell(words, labelBand + 12) ||
      words[labelBand + 16] !== words[labelBand + 5] + 2) return;
  const table = readRuledTable(words, grid);
  if (table && isEmbeddedReference(words, table.end)) return grid;
}

interface RuledTableOptions {
  hasObjectOutput?: (offset: number) => boolean;
  parcelUnits?: ReadonlyMap<number, string>;
  renderCell?: (begin: number, end: number) => string;
  locatedBoxes?: ReadonlyMap<number, string>;
}

interface RuledTableResult {
  end: number;
  markdown: string;
  recovered: boolean;
  noteOffset?: number;
}

function readGridBesideLabel(
  words: number[], start: number, options?: RuledTableOptions,
): RuledTableResult | undefined {
  if (words[start + 4] !== 0x8f || words[start + 9] !== 19) return;
  const label = start + words[start + 2];
  if (!isRuledCell(words, label)) return;
  const labelWrap = words[label + 12] === 10;
  const mixedFlags = !labelWrap && words[start + 2] === 33;
  if (mixedFlags && !options?.renderCell) return;
  const columnCount = labelWrap ? 4 : mixedFlags ? 3 : 2;
  const dataFlags = labelWrap ? [255, 2, 2, 2] : mixedFlags ? [255, 255, 2] : [255, 255];
  let noteOffset: number | undefined;

  const spans: [number, number][] = [];
  const rows: string[][] = [];
  let cursor = start;
  let p = label + 12 + Number(labelWrap);
  while (true) {
    const header = rows.length === 0;
    const cells: string[] = [];
    let nextLeft = words[label + 5] + 2;
    while (words[p] === 0x1c && words[p + 1] === 0x30 && words[p + 2] === 12 &&
        words[p + 6] === (header ? 255 : dataFlags[cells.length]) &&
        words[p + 7] === 0 && words[p + 8] === 12 && words[p + 9] === 0 &&
        words[p + 10] === 48 && words[p + 11] === 31) {
      const left = words[p + 4], right = words[p + 5];
      if (cells.length >= columnCount || left !== nextLeft || right <= left) return;
      const span = spans[cells.length];
      if (header) spans.push([left, right]);
      else if (span[0] !== left || span[1] !== right) return;
      nextLeft = right + 2;
      const begin = p + 12;
      p = begin;
      while (words[p] >= 32) p++;
      if (p === begin && (header || labelWrap || cells.length !== 0)) return;
      if (mixedFlags) cells.push(options!.renderCell!(begin, p));
      else cells.push(escapeTableCell(words.slice(begin, p).map(word => String.fromCharCode(word)).join('').trim()));
    }
    if (cells.length !== columnCount || words[p] !== 14 || nextLeft !== words[start + 6]) return;
    rows.push(cells);
    cursor = p + 1;
    if (mixedFlags && isEmbeddedReference(words, cursor)) {
      // The floating note sits between two rows, followed by the wrap record.
      const next = afterFloatingObject(words, cursor);
      if (next === undefined ||
          !isRuledParagraph(words, next) || words[next + 4] !== 32) break;
      if (noteOffset !== undefined || !options?.locatedBoxes?.has(cursor)) return;
      noteOffset = cursor;
      cursor = next;
    }
    if (!isRuledParagraph(words, cursor) || words[cursor + 4] !== 32) break;
    const band = cursor + words[cursor + 2];
    if (!isRuledCell(words, band) || (!mixedFlags && words[band + 6] !== (labelWrap ? 255 : 1)) ||
        words[band + 4] !== words[label + 4] ||
        words[band + 5] !== words[label + 5]) return;
    p = band + 12;
  }
  if (rows.length < 3) return;
  return { end: cursor, markdown: renderMarkdownTable(rows, columnCount), recovered: false, noteOffset };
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

function reconstructGrid(
  rows: RuledCell[][], extended: boolean, boundaries: number[] = [], allowTouchingBoundaries = false,
): { grid: string[][]; columnCount: number } | undefined {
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
      } else if (extended
        ? (next - cell.right < 2 && !(verticalHeading && next === cell.right) &&
          !(allowTouchingBoundaries && next === cell.right)) || next - cell.right > 4
        : cell.right !== next - 2) return;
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

// Some qualification matrices indent the second left column by four units in
// selected bands. The differing starts represent the same logical column.
function normalizeGasQualificationMatrix(rows: RuledCell[][], boundaries: number[]): RuledCell[][] | undefined {
  const headerEnd = boundaries[0];
  if (headerEnd !== 7) return;
  const roles = [
    [64, 76, '保安統括者'], [80, 92, '保安技術管理者'], [96, 108, '保安主任者'],
    [112, 124, '保安係員'], [128, 140, '保安企画推進員'], [144, 156, '最高保安責任者'],
    [160, 172, '保安監督者'],
  ] as const;
  const heading = (left: number, right: number) => rows.slice(0, headerEnd)
    .map(row => row.find(cell => cell.left === left && cell.right === right)?.text ?? '')
    .join('').replace(/\s/g, '');
  if (heading(4, 60) !== '事業所類型' ||
      roles.some(([left, right, text]) => heading(left, right) !== text)) return;
  const allowed = rows.every(row => row.every(cell => {
    if (cell.left === 4) return [8, 12, 60].includes(cell.right);
    if (cell.left === 12 || cell.left === 16) return [60, 172].includes(cell.right);
    return roles.some(([left, right]) => cell.left === left && cell.right === right);
  }));
  if (!allowed || !rows.some(row => row.some(cell => cell.left === 16))) return;
  return rows.map(row => row.map(cell => cell.left === 16 ? { ...cell, left: 12 } : cell));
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

// The right span is an unruled margin. The horizontal strokes in the left
// span close the pronunciation, name and date fields independently.
function readInsetIdentityFields(words: number[], start: number): RuledTableResult | undefined {
  if (words[start + 4] !== 143 || words[start + 5] !== 11 ||
      words[start + 9] !== 27 || words[start + 11] !== 8) return;
  const table = readRuledRows(words, start);
  if (!table?.extended || table.firstRecoveredRow !== undefined || table.rows.length < 7) return;
  const [first, name, blank, divider, dateLabel, date, after] = table.rows;
  if (first.length !== 2 || after.length < 2 || after[0].right === first[0].right) return;
  const rows = [first, name, blank, divider, dateLabel, date];
  if (!rows.every(row => row.length === 2 && row.every((cell, index) =>
      cell.left === first[index].left && cell.right === first[index].right) && !row[1].text.trim())) return;
  const rules = [27, 19, 19, 27, 19, 27];
  if (!table.rowStarts.slice(0, 6).every((offset, index) => {
    const geometry = extendedGeometryOffset(words, offset);
    return words[geometry + 1] === (index === 5 ? 13 : 11) &&
      words[geometry + 5] === rules[index] && words[geometry + 7] === (rules[index] === 27 ? 8 : 0) &&
      words[geometry + 8] === first[0].right - first[0].left;
  })) return;
  if (blank[0].text.trim() || divider[0].text.trim() ||
      ![first, name, dateLabel, date].every(row => row[0].text.trim())) return;
  const fields = [
    ['', ''],
    [escapeTableCell(first[0].text.trim()), ''],
    [escapeTableCell(name[0].text.trim()), ''],
    [escapeTableCell(dateLabel[0].text.trim()), escapeTableCell(date[0].text.trim())],
  ];
  return { end: table.rowStarts[6], markdown: renderMarkdownTable(fields, 2), recovered: false };
}

// A paired heading can precede independent grids with different row breaks.
export function parallelHeadingDividers(
  words: number[], start: number, hasObjectOutput: (offset: number) => boolean,
): Map<number, string> | undefined {
  if (words[start + 4] !== 32) return;
  const tag = extendedGeometryOffset(words, start);
  if (words[tag + 1] !== 15 || words[tag + 4] !== 1 ||
      ![5, 9, 13].every(index => words[tag + index] === 35 &&
        words[tag + index + 1] === 0 && words[tag + index + 2] === 0)) return;
  const first = start + words[start + 2];
  if (!isRuledCell(words, first) || words[first + 6] !== 1) return;
  let second = first + 12;
  while (words[second] >= 32) second++;
  if (second === first + 12 || !isRuledCell(words, second) || words[second + 6] !== 1 ||
      words[first + 5] + words[first + 4] !== words[second + 4] ||
      words[second + 5] + words[first + 4] !== words[tag + 2]) return;
  let end = second + 12;
  while (words[end] >= 32) end++;
  if (end === second + 12 || words[end] !== 14 || !isRuledParagraph(words, end + 1)) return;
  const separator = end + 1 + words[end + 3];
  if (!isRuledCell(words, separator) || words[separator + 4] !== 0 ||
      words[separator + 5] !== 0 || words[separator + 12] !== 14) return;
  const dividers = new Map([[second, ' / ']]);
  const row = separator + 13;
  if (!isRuledParagraph(words, row)) return dividers;
  let cell = row + words[row + 2];
  const starts: number[] = [];
  for (const heading of [first, second]) {
    const left = words[heading + 4], right = words[heading + 5];
    if (!isRuledCell(words, cell) || words[cell + 6] !== 1 || words[cell + 4] !== left) return dividers;
    starts.push(cell);
    const numberEnd = cell + 13;
    if (!/^[0-9０-９]$/.test(String.fromCharCode(words[cell + 12])) ||
        !isRuledCell(words, numberEnd) || words[numberEnd + 6] !== 255 ||
        words[numberEnd + 4] <= words[cell + 5] || words[numberEnd + 5] !== right) return dividers;
    starts.push(numberEnd);
    cell = numberEnd + 12;
    const textStart = cell;
    while (words[cell] >= 32) cell++;
    if (cell === textStart) return dividers;
  }
  if (words[cell] === 14) {
    dividers.set(starts[1], ' ');
    dividers.set(starts[2], ' / ');
    dividers.set(starts[3], ' ');
    addParallelRowDividers(words, cell + 1, first, second, words[tag + 2], dividers, hasObjectOutput);
  }
  return dividers;
}

function addParallelRowDividers(
  words: number[], start: number, first: number, second: number, width: number,
  dividers: Map<number, string>, hasObjectOutput: (offset: number) => boolean,
): void {
  const leftEnd = words[first + 5];
  const rightStart = words[second + 4];
  let cursor = start;
  while (true) {
    const next = afterFloatingObject(words, cursor);
    if (next !== undefined && !hasObjectOutput(cursor)) {
      cursor = next;
      continue;
    }
    if (!isRuledParagraph(words, cursor) || words[cursor + 4] !== 32) return;
    const tag = extendedGeometryOffset(words, cursor);
    if (words[tag + 2] !== width || words[tag + 4] !== 1) return;
    let p = cursor + words[cursor + 2];
    if (isRuledCell(words, p) && words[p + 4] === 0 &&
        words[p + 5] === 0 && words[p + 12] === 14) {
      cursor = p + 13;
      continue;
    }
    let leftHasText = false;
    let firstRightText: number | undefined;
    let previousRight = -1;
    let pendingNumberSide: boolean | undefined;
    const numberDividers: number[] = [];
    while (isRuledCell(words, p)) {
      const offset = p;
      const left = words[p + 4], right = words[p + 5];
      const onLeft = left >= words[first + 4] && right <= leftEnd;
      const onRight = left >= rightStart && right <= words[second + 5];
      if (left >= right || left <= previousRight || (!onLeft && !onRight)) return;
      previousRight = right;
      p += 12;
      if (onRight && firstRightText === undefined && words[p] === 10) leftHasText = false;
      const textStart = p;
      let visible = false;
      let wrapped = false;
      while (words[p] >= 32 || words[p] === 10) {
        const word = words[p++];
        if (String.fromCharCode(word).trim()) {
          visible = true;
          if (onLeft) leftHasText = true;
        } else if (word === 10) {
          wrapped = true;
          if (onLeft || !visible) leftHasText = false;
        }
      }
      if (visible && onRight) firstRightText ??= offset;
      if (pendingNumberSide === onLeft && visible && !wrapped) numberDividers.push(offset);
      if (wrapped || visible || pendingNumberSide !== onLeft) pendingNumberSide = undefined;
      const heading = onLeft ? first : second;
      if (left === words[heading + 4] && words[offset + 6] === 1 &&
          p === textStart + 1 && /^[0-9０-９]$/.test(String.fromCharCode(words[textStart]))) {
        pendingNumberSide = onLeft;
      }
    }
    if (words[p] !== 14) return;
    for (const offset of numberDividers) dividers.set(offset, ' ');
    if (leftHasText && firstRightText !== undefined) dividers.set(firstRightText, ' / ');
    cursor = p + 1;
  }
}

export function readParallelReasonTable(
  words: number[], start: number, hasObjectOutput: (offset: number) => boolean,
): RuledTableResult | undefined {
  const dividers = parallelHeadingDividers(words, start, hasObjectOutput);
  if (!dividers || dividers.size < 4) return;
  const first = start + words[start + 2];
  const second = dividers.keys().next().value!;
  const headings = [first, second].map((cell, index) => ({
    left: words[cell + 4],
    right: words[cell + 5],
    text: String.fromCharCode(...words.slice(cell + 12, index === 0 ? second : words.indexOf(14, cell + 12))),
  }));
  const [left, right] = headings;
  const width = words[extendedGeometryOffset(words, start) + 2];
  const sides = headings.map(heading => ({
    ...heading, groups: [] as string[],
    number: '', labels: [] as string[], descriptions: [] as string[],
    ended: false,
  }));
  const contact: string[] = [];
  let cursor = words.indexOf(14, second + 12) + 1;
  let seenContactGeometry = false;
  while (cursor < words.length) {
    const afterObject = afterFloatingObject(words, cursor);
    if (afterObject !== undefined && !hasObjectOutput(cursor)) {
      cursor = afterObject;
      continue;
    }
    if (!isRuledParagraph(words, cursor) || words[cursor + 4] !== 32) return;
    const tag = extendedGeometryOffset(words, cursor);
    if (words[tag + 2] !== width || words[tag + 4] !== 1) return;
    const runs: Array<{ offset: number; kind: 'horizontal' | 'vertical' | 'margin' }> = [];
    let x = 0;
    for (let p = tag + 5; p + 3 < tag + 2 + words[tag + 1]; p += 4) {
      const [kind, , edge, span] = words.slice(p, p + 4);
      if (!span) break;
      if (kind < 33 || kind > 39 || (edge !== 0 && edge !== 36)) return;
      runs.push({ offset: x, kind: edge === 36 ? 'horizontal' : kind <= 34 ? 'margin' : 'vertical' });
      x += span;
    }
    // The stored run widths include padding differently from the cell coordinates.
    const split = runs.findIndex(run => run.offset >= left.right - left.left - 4);
    if (split < 1 || runs[split].offset > right.left - left.left) return;
    const leftRuns = runs.slice(0, split);
    const rightRuns = runs.slice(split);
    const contactGeometry = rightRuns.length === 1 && x - rightRuns[0].offset === width - right.left;
    // A full-width right-side run is the successor of a closed right-hand list.
    if (contactGeometry && sides[1].groups.length > 0 && !sides[1].number) {
      sides[1].ended = true;
      seenContactGeometry = true;
    } else if (seenContactGeometry) return;

    for (const [index, sideRuns] of [leftRuns, rightRuns].entries()) {
      const side = sides[index];
      if (side.ended || !sideRuns.every(run => run.kind === 'horizontal') || !side.number) continue;
      if (Number(side.number.normalize('NFKC')) !== side.groups.length + 1 || !side.descriptions.length) return;
      // Read each vertical character column top to bottom, keeping full-width blanks as slots.
      const labels = side.labels.map(label => [...label]);
      const columns = Math.max(0, ...labels.map(label => label.length));
      if (columns === 2 && labels.slice(1).some(row => row.length !== columns)) return;
      const label = Array.from({ length: columns }, (_, column) =>
        labels.map(row => row[column] ?? '').join('').replaceAll('　', '')).join('');
      const [firstDescription, ...rest] = side.descriptions;
      const lines = label ? [`${side.number} ${label}`, firstDescription, ...rest] :
        [`${side.number} ${firstDescription}`, ...rest];
      side.groups.push(escapeTableCell(lines.join('\n')));
      side.number = '';
      side.labels = [];
      side.descriptions = [];
    }
    let p = cursor + words[cursor + 2];
    for (;;) {
      while (words[p] === 10) p++;
      if (seenContactGeometry &&
          [28, 48, 12, 0, left.left, left.left + 8, 0, 0, 12, 0, 48, 31, 10]
            .every((word, index) => words[p + index] === word)) {
        p += 13;
        continue;
      }
      if (!isRuledCell(words, p)) break;
      const cellLeft = words[p + 4];
      const cellRight = words[p + 5];
      const flag = words[p + 6];
      const begin = p + 12;
      p = begin;
      while (words[p] >= 32 || words[p] === 10) p++;
      if (p - begin > 256) return;
      const text = String.fromCharCode(...words.slice(begin, p)).replaceAll('\n', '').replace(/^ +| +$/g, '');
      if (!text.trim()) continue;
      if (contactGeometry && seenContactGeometry && cellLeft === right.left && cellRight === width) {
        contact.push(escapeTableCell(text.trim()));
        continue;
      }
      const side = sides.find(side => cellLeft >= side.left && cellRight <= side.right);
      if (!side || side.ended || cellLeft >= cellRight) return;
      if (cellLeft === side.left && cellRight < side.right && flag === 1 && /^[0-9０-９]$/.test(text.trim())) {
        if (side.number) return;
        side.number = text.trim();
      } else if (cellRight === side.right) {
        side.descriptions.push(text.trim());
      } else if (cellRight - cellLeft === 8 && /^[\p{Script=Han}　]{1,2}$/u.test(text)) {
        side.labels.push(text);
      } else {
        return;
      }
    }
    if (words[p] !== 14) return;
    cursor = p + 1;
    if (seenContactGeometry && leftRuns.every(run => run.kind === 'horizontal') &&
        sides[0].groups.length > 0 && !sides[0].number) {
      const [leftSide, rightSide] = sides;
      if (leftSide.groups.length < 2 || leftSide.groups.length !== rightSide.groups.length ||
          sides.some(side => side.labels.length || side.descriptions.length)) return;
      const table = renderMarkdownTable([
        headings.map(heading => escapeTableCell(heading.text)),
        ...leftSide.groups.map((group, index) => [group, rightSide.groups[index]]),
      ], 2);
      return { end: cursor, markdown: [table, ...contact].join('\n\n'), recovered: false };
    }
  }
}

function readParallelPartyFields(
  words: number[], start: number, options?: RuledTableOptions,
): RuledTableResult | undefined {
  // This prefixed form stores both column headings in a single cell.
  const prefix = [2, 3, 0, 102, 0];
  if (!prefix.every((word, index) => words[start + 4 + index] === word) ||
      !isExtendedRuledParagraph(words, start, words[start + 2])) return;
  const tag = start + 9;
  const width = words[tag + 2];
  if (words[tag + 1] !== 15 || words[tag + 4] !== 1 ||
      words[tag + 5] !== 8 || words[tag + 9] !== 8 || words[tag + 13] !== 8) return;
  const heading = start + words[start + 2];
  if (!isRuledCell(words, heading) || words[heading + 4] !== 0 || words[heading + 5] !== width) return;
  let p = heading + 12;
  while (words[p] >= 32 && p - heading < 256) p++;
  if (words[p] === 10) p++;
  if (words[p] !== 14) return;
  const headings = String.fromCharCode(...words.slice(heading + 12, p)).trim().split(/ {8,}/).map(heading => heading.trim());
  if (headings.length !== 2 || headings.some(heading => !/^＜[^＜＞]+＞$/.test(heading))) return;
  const rows = [headings.map(escapeTableCell)];
  const middle = width / 2;
  p++;
  for (let band = 0; band < 4; band++) {
    const fields = [new Map<number, string[]>(), new Map<number, string[]>()];
    for (const closing of [false, true]) {
      if (options?.locatedBoxes?.has(p) ||
          !prefix.every((word, index) => words[p + 4 + index] === word) ||
          !isExtendedRuledParagraph(words, p, words[p + 2], p + 9) ||
          words[p + 11] !== width || words[p + 13] !== 1 ||
          words[p + 14] !== (closing ? 43 : 35) || words[p + 16] !== (closing ? 8 : 0)) return;
      p += words[p + 2];
      let lastRight = 0;
      while (words[p] === 0x1c && words[p + 1] === 0x30) {
        const left = words[p + 4], right = words[p + 5], flag = words[p + 6];
        const begin = p + 12;
        if (left < lastRight || right <= left || right > width || (left < middle && right > middle)) return;
        lastRight = right;
        if (!isRuledCell(words, p) && !(flag === 2 &&
            words[p + 2] === 12 && words[p + 8] === 12 && words[p + 10] === 0x30 &&
            words[p + 11] === 0x1f && (words[begin] === 10 || words[begin] === 14))) return;
        p = begin;
        while ((words[p] >= 32 || words[p] === 10) && p - begin < 256) p++;
        const text = options?.renderCell?.(begin, p) ?? escapeTableCell(String.fromCharCode(...words.slice(begin, p)).trim());
        if (text) {
          const side = fields[left < middle ? 0 : 1];
          const parts = side.get(left) ?? [];
          parts.push(text);
          side.set(left, parts);
        }
      }
      if (words[p++] !== 14) return;
    }
    if (fields.some(side => side.size === 0)) return;
    rows.push(fields.map(side => [...side.entries()].sort(([a], [b]) => a - b)
      .map(([, lines]) => lines.join('<br>')).join(' / ')));
  }
  // The following paragraph exits the prefixed form without another geometry record.
  if (![28, 16, 15, 0, ...prefix, 65535, 0, 15, 0, 16, 31]
    .every((word, index) => words[p + index] === word)) return;
  return { end: p, markdown: renderMarkdownTable(rows, 2), recovered: false };
}

// A right-inset box has a spanning title and a label shared by two fields.
// The middle rule crosses only the field columns, leaving the shared label open.
function readRightInsetFieldBox(words: number[], start: number, options?: RuledTableOptions): RuledTableResult | undefined {
  if (words[start + 4] !== 143 || words[start + 5] !== 9 ||
      words[start + 9] !== 27 || words[start + 11] !== 8) return;
  const width = words[start + 6];
  const margin = words[start + 8];
  if (margin <= 0 || width - margin < 12 || words[start + 12] !== width - margin - 4 ||
      words[start + 13] !== 19 || words[start + 14] !== 0) return;

  const spans: Array<[number, number]> = [];
  const values: string[][] = [];
  let cursor = start;
  for (const band of [0, 1, 2, 3]) {
    if (!isRuledParagraph(words, cursor) || words[cursor + 4] !== 143 ||
        words[cursor + 6] !== width || words[cursor + 8] !== margin ||
        words[cursor + 5] !== (band === 0 ? 9 : 17) ||
        (band !== 0 && (words[cursor + 21] !== 19 || words[cursor + 22] !== 0 ||
          options?.locatedBoxes?.has(cursor)))) return;
    let p = cursor + words[cursor + 2];
    if (!isRuledCell(words, p) || words[p + 4] !== 0 || words[p + 5] !== margin ||
        words[p + 12] !== 10) return;
    p += 13;
    const texts: string[] = [];
    const count = band === 0 || band === 2 ? 1 : 3;
    for (let column = 0; column < count; column++) {
      if (!isRuledCell(words, p)) return;
      const left = words[p + 4], right = words[p + 5];
      if (band === 0) {
        if (left !== margin + 2 || right !== width - 2) return;
      } else {
        const geometry = cursor + 9 + 4 * column;
        const style = band === 3 ? 27 : 19;
        const stroke = style === 27 ? 8 : 0;
        if (words[geometry] !== style || words[geometry + 1] !== 0 ||
            words[geometry + 2] !== stroke) return;
        if (band === 1) {
          if (left !== (spans.at(-1)?.[1] ?? margin) + 2 || right <= left ||
              right - left !== words[geometry + 3]) return;
          spans.push([left, right]);
        } else if (left !== spans[column][0] || right !== spans[column][1] ||
            words[geometry + 3] !== right - left) return;
      }
      const begin = p + 12;
      p = begin;
      while ((words[p] >= 32 || words[p] === 10) && p - begin < 256) p++;
      texts.push(options?.renderCell?.(begin, p) ??
        escapeTableCell(String.fromCharCode(...words.slice(begin, p)).trim()));
    }
    if (band === 2 && !spans.every(([left, right], column) => {
      const geometry = cursor + 9 + 4 * column;
      return words[geometry] === (column ? 23 : 19) && words[geometry + 1] === 0 &&
        words[geometry + 2] === (column ? 20 : 0) && words[geometry + 3] === right - left;
    })) return;
    if (words[p] !== 14) return;
    cursor = p + 1;
    values.push(texts);
  }

  const [[title], [before, first, firstValue], [label], [after, second, secondValue]] = values;
  if (!title || before || !first || !label || after || !second || spans.at(-1)?.[1] !== width - 2) return;
  return { end: cursor, recovered: false, markdown: renderMarkdownTable([
    [title, '←M←', '←M←'],
    [label, first, firstValue],
    ['↑M↑', second, secondValue],
  ], 3) };
}

// A two-tier heading starts with wide cells and continues with their subdivisions.
// The first pair of physical lines may be separated from the rest by a wrapped object.
function readSplitGridHeading(words: number[], start: number, options?: RuledTableOptions): RuledTableResult | undefined {
  if (words[start + 4] !== 32 || words[start + 10] !== 36) return;
  const tag = extendedGeometryOffset(words, start);
  if (words[tag + 1] !== 31 || words[tag + 4] !== 1 || words[tag + 5] !== 35) return;
  const upper = readRuledRows(words, start, true);
  if (upper?.rows.length !== 2 || upper.firstRecoveredRow !== undefined ||
      options?.hasObjectOutput?.(upper.end) !== false) return;
  const continuation = afterFloatingObject(words, upper.end);
  if (continuation === undefined) return;
  const lower = readRuledRows(words, continuation, true);
  if (!lower || lower.firstRecoveredRow !== undefined || lower.boundaries[0] !== 4 ||
      lower.rows.length < 10) return;
  const [lastUpper, ...lowerHeading] = lower.rows.slice(0, 4);
  const upperHeading = [...upper.rows, lastUpper];
  const first = upperHeading[0], subdivisions = lowerHeading[0];
  const body = lower.rows.slice(4);
  if (first.length !== 6 || subdivisions.length !== 10 || body[0].length !== 11 ||
      (options?.locatedBoxes && [...options.locatedBoxes.keys()].some(offset => offset > start && offset < lower.end))) return;
  const aligned = (row: RuledCell[], reference: RuledCell[]) =>
    row.length === reference.length && row.every((cell, i) =>
      cell.left === reference[i].left && cell.right === reference[i].right);
  if (!upperHeading.every(row => aligned(row, first)) ||
      !lowerHeading.every(row => aligned(row, subdivisions))) return;
  const subdivisionCounts = [1, 2, 1, 1, 2, 3];
  let next = 0;
  for (const [column, count] of subdivisionCounts.entries()) {
    if (subdivisions[next].left !== first[column].left ||
        subdivisions[next + count - 1].right !== first[column].right) return;
    next += count;
  }
  if (body[0][0].left !== subdivisions[0].left || body[0][1].right !== subdivisions[0].right ||
      !aligned(body[0].slice(2), subdivisions.slice(1))) return;

  // Each numbered entry occupies a leading blank, a data line and a closing rule.
  const entryCount = 24;
  const entryLines = entryCount * 3;
  const entries: RuledCell[][] = [];
  for (let item = 0; item < entryCount && body.length >= entryLines; item++) {
    const index = item * 3;
    const [leading, entry, closing] = body.slice(index, index + 3);
    const tag = extendedGeometryOffset(words, lower.rowStarts[index + 6]);
    if (![leading, entry, closing].every(row => aligned(row, body[0])) ||
        leading.some(cell => cell.text.trim()) || closing.some(cell => cell.text.trim()) ||
        entry[0].text.trim().normalize('NFKC') !== String(item + 1) ||
        words[tag + 1] !== 53 || words[tag + 5] !== 43 ||
        ![43, 0, 8, 5, 8, 1, 27].every((value, i) => words[tag + 5 + i] === value)) break;
    entries.push(entry);
  }
  let appendixBody = body;
  if (entries.length === entryCount) {
    const footer = body.slice(entryLines);
    const [leading, total, closing] = footer;
    const tag = extendedGeometryOffset(words, lower.rowStarts[4 + entryLines + 2]);
    if (footer.length === 3 && footer.every(row => row.length === 1 &&
        row[0].left === body[0][0].left && row[0].right === body[0].at(-1)!.right) &&
        !leading[0].text.trim() && total[0].text.trim() && !closing[0].text.trim() &&
        words[tag + 1] === 15 && hasBottomRule(words, lower.rowStarts[4 + entryLines + 2])) {
      appendixBody = [...entries, total];
    } else {
      appendixBody = [...entries, ...footer];
    }
  }
  const join = (lines: RuledCell[][]) => lines[0].map((cell, column) => ({
    ...cell, text: lines.map(row => row[column].text.trim()).join(''),
  }));
  const upperLabels = join(upperHeading), lowerLabels = join(lowerHeading);
  if (upperLabels.some(cell => !cell.text) || lowerLabels[0].text ||
      lowerLabels.slice(1).some(cell => !cell.text)) return;
  lowerLabels[0].text = '↑M↑';
  const grid = reconstructGrid([upperLabels, lowerLabels, ...appendixBody], true);
  if (!grid) return;
  return {
    end: lower.end,
    recovered: false,
    markdown: renderMarkdownTable(grid.grid, grid.columnCount),
  };
}

// In a double-ruled grid, a margin-only line separates the wrapped column
// titles from the entries. The last writing line carries the bottom stroke.
function readWrappedColumnGrid(words: number[], start: number): RuledTableResult | undefined {
  const top = extendedGeometryOffset(words, start);
  const length = words[top + 1];
  if (length < 13 || (length - 5) % 4 !== 0 || words[top + 5] !== 22 ||
      words[top + 9] !== 38 || words[top + length] !== 18) return;
  const table = readRuledRows(words, start, true);
  if (!table || !table.boundaries.length) return;
  const end = table.boundaries[0];
  if (table.firstRecoveredRow !== undefined && table.firstRecoveredRow < end) return;
  const rows = table.rows.slice(0, end);
  const divider = rows.findIndex((row, index) => index > 0 && row.length === 1);
  if (divider < 3 || divider + 1 >= end) return;
  const margin = rows[0][0], columns = rows[1].slice(1);
  if (columns.length * 4 + 5 !== length || rows[0].length !== 1 || margin.left !== 0 ||
      margin.right !== words[top + 4] || columns.some(cell => !cell.text.trim())) return;
  // Outer columns share one edge with the frame, interior columns have two gutters.
  const widths = columns.map((cell, i) =>
    cell.right - cell.left + (i === 0 || i === columns.length - 1 ? 1 : 2));
  if (columns[0].left !== margin.right + 2 || columns.at(-1)!.right + 2 !== words[top + 2] ||
      columns.slice(1).some((cell, i) => cell.left !== columns[i].right + 4)) return;
  for (const [i, row] of rows.entries()) {
    const tag = extendedGeometryOffset(words, table.rowStarts[i]);
    const rule = i === 0 || i === divider;
    const style = i === 0 ? 22 : i === divider ? 23 : i === end - 1 ? 27 : 19;
    const stroke = rule ? 20 : style === 27 ? 8 : 0;
    if (row[0].left !== 0 || row[0].right !== margin.right || row[0].text.trim() ||
        row.length !== (rule ? 1 : columns.length + 1) || words[tag + 1] !== length ||
        words[tag + 2] !== words[top + 2] || words[tag + 4] !== margin.right ||
        words[tag + 5] !== style || words[tag + 7] !== stroke || words[tag + length] !== (i === 0 ? 18 : 19)) return;
    for (const [j, span] of columns.entries()) {
      const p = tag + 5 + j * 4;
      if (words[p] !== (j === 0 ? style : style + 16) || words[p + 1] !== 0 ||
          (words[p + 2] !== stroke && !(i === 0 && words[p + 2] === 36)) || words[p + 3] !== widths[j] ||
          (!rule && (row[j + 1].left !== span.left || row[j + 1].right !== span.right))) return;
    }
  }
  const labels = columns.map((_, i) => escapeTableCell(
    rows.slice(1, divider).map(row => row[i + 1].text.trim()).join(''),
  ));
  const entries = rows.slice(divider + 1).map(row => row.slice(1).map(cell => escapeTableCell(cell.text.trim())));
  return {
    end: table.rowStarts[end] ?? table.end,
    markdown: renderMarkdownTable([labels, ...entries], columns.length),
    recovered: false,
  };
}

// The top and bottom strokes enclose only the left field. The trailing
// blank span is outside the frame, so it must not become a second column.
function readInsetLabelBox(words: number[], start: number): RuledTableResult | undefined {
  const top = extendedGeometryOffset(words, start);
  if (words[top + 1] !== 11 || words[top + 5] !== 22 || words[top + 7] !== 20 ||
      words[top + 9] !== 18 || words[top + 4] !== 0) return;
  const width = words[top + 2], edge = words[top + 8] + 4;
  if (edge <= 4 || edge >= width || words[top + 12] !== width - edge - 1) return;
  const table = readRuledRows(words, start, false, 4);
  if (!table || table.rows.length !== 4 || table.firstRecoveredRow !== undefined) return;
  let label = '';
  const styles = [22, 19, 19, 21];
  for (const [i, row] of table.rows.entries()) {
    const tag = extendedGeometryOffset(words, table.rowStarts[i]);
    const style = styles[i];
    const stroke = style === 19 ? 0 : 20;
    if (words[tag + 1] !== 11 || words[tag + 2] !== width || words[tag + 4] !== 0 ||
        words[tag + 5] !== style || words[tag + 7] !== stroke || words[tag + 8] !== edge - 4 ||
        words[tag + 9] !== (stroke ? style - 4 : style) || words[tag + 12] !== width - edge - 1 ||
        row.length !== (stroke ? 1 : 2)) return;
    const margin = row.at(-1)!;
    if (margin.left !== edge || margin.right !== width || margin.text.trim()) return;
    if (stroke) continue;
    if (row[0].left !== 2 || row[0].right !== edge - 2) return;
    const text = row[0].text.trim();
    if (label && text) return;
    if (text) label = text;
  }
  if (!label) return;
  return { end: table.end, markdown: renderMarkdownTable([[escapeTableCell(label)]], 1), recovered: false };
}

// An uninterrupted, empty writing box is one field, not one row per line.
function readBlankWritingBox(words: number[], start: number): RuledTableResult | undefined {
  const top = extendedGeometryOffset(words, start);
  const width = words[top + 2];
  if (words[top + 1] !== 9 || width <= 4 || words[top + 4] !== 0 || words[top + 5] !== 22 ||
      words[top + 7] !== 20 || words[top + 8] !== width - 4 || words[top + 9] !== 18 ||
      !isEmptyRuledBoundary(words, start + words[start + 2])) return;
  const table = readRuledRows(words, start);
  const count = table?.boundaries[0];
  if (!table || table.firstRecoveredRow !== undefined || count === undefined) return;
  if (count !== 2 && (count !== 4 || spacedGridGeometry(words, start) !== top)) return;
  for (let index = 0; index < count; index++) {
    const row = table.rows[index], tag = extendedGeometryOffset(words, table.rowStarts[index]);
    if (row.length !== 1 || row[0].left !== 2 || row[0].right !== width - 2 || row[0].text.trim() ||
        words[tag + 1] !== 9 || words[tag + 2] !== width || words[tag + 5] !== 19 ||
        words[tag + 7] !== 0 || words[tag + 8] !== width - 4) return;
  }
  const end = table.rowStarts[count] ?? table.end;
  const border = end - 13;
  const lower = border - words[border - 4];
  const tag = extendedGeometryOffset(words, lower);
  if (!isEmptyRuledBoundary(words, border) || words[border + 12] !== 14 ||
      !isRuledParagraph(words, lower) || lower + words[lower + 2] !== border ||
      words[tag + 1] !== 9 || words[tag + 2] !== width || words[tag + 5] !== 21 ||
      words[tag + 7] !== 20 || words[tag + 8] !== width - 4 || words[tag + 9] !== 17) return;
  return { end, markdown: renderMarkdownTable([['']], 1), recovered: false };
}

// The last column has a partial horizontal rule followed by a gap. The three
// lines between the divider and the bottom rule form one writing area.
function readInsetWritingArea(words: number[], start: number): RuledTableResult | undefined {
  const top = extendedGeometryOffset(words, start);
  const length = words[top + 1];
  if (length < 13 || words[top + 5] !== 22 || words[top + length] !== 18 ||
      !isExtendedRuledParagraph(words, start, words[start + 2])) return;
  const partial = length === 15 || length === 23;
  if (!partial && (length - 5) % 4 !== 0) return;
  const table = readRuledRows(words, start, true);
  if (!table || table.rows.length < (partial ? 7 : 5)) return;
  const header = table.rows[1];
  const margin = header[0];
  const columns = header.slice(1);
  if (columns.length * 4 + (partial ? 7 : 5) !== length || margin.left !== 0 || margin.right !== words[top + 4] ||
      margin.text.trim() || columns.some(cell => !cell.text.trim())) return;
  const widths = columns.map(cell => cell.right - cell.left);
  const gap = words[top + length - 1];
  if (partial) {
    if (!gap || gap >= widths.at(-1)!) return;
    widths[widths.length - 1] -= gap + 1;
  }
  const matchesRule = (index: number, style: number) => {
    const row = table.rows[index];
    const tag = extendedGeometryOffset(words, table.rowStarts[index]);
    return row.length === 1 && !row[0].text.trim() && row[0].left === margin.left &&
      row[0].right === margin.right && words[tag + 1] === length && words[tag + 2] === words[top + 2] &&
      words[tag + 4] === margin.right && words[tag + length - 1] === gap && words[tag + length] === style - 4 &&
      widths.every((width, i) => {
        const p = tag + 5 + i * 4;
        return words[p] === style && words[p + 1] === 0 && words[p + 2] === 20 && words[p + 3] === width;
      });
  };
  if (!matchesRule(0, 22) || !matchesRule(2, 23)) return;
  const bottom = partial ? 6 : table.rows.findIndex((row, i) => i > 2 && row.length === 1);
  if (bottom < 4 || !matchesRule(bottom, 21)) return;
  const lines = table.rows.slice(3, bottom);
  if (!lines.every(row => row.length === header.length && !row[0].text.trim() &&
      row.every((cell, i) => cell.left === header[i].left && cell.right === header[i].right))) return;
  const labels = columns.map(cell => escapeTableCell(cell.text.trim()));
  // A full-width rule closes a list of independent entries. Only a partial
  // rule describes a shared writing area across the three physical lines.
  const values = partial ? [columns.map((_, i) => escapeTableCell(
    lines.map(row => row[i + 1].text.trim()).filter(Boolean).join('\n'),
  ))] : lines.map(row => row.slice(1).map(cell => escapeTableCell(cell.text.trim())));
  return {
    end: table.rowStarts[bottom + 1] ?? table.end,
    markdown: renderMarkdownTable([labels, ...values], columns.length),
    recovered: table.firstRecoveredRow !== undefined && table.firstRecoveredRow <= bottom,
  };
}

// A narrow vertical label spans two stacked grids. Their columns change at
// the full-width separator, so keep the label on both sides of the split.
function readStackedAreaForm(words: number[], start: number): RuledTableResult | undefined {
  const tag = extendedGeometryOffset(words, start);
  if (words[tag + 1] !== 33 || words[tag + 4] !== 0 || words[tag + 8] !== 6 ||
      words[tag + 12] !== 20 || !isExtendedRuledParagraph(words, start, words[start + 2])) return;
  // A partial top rule over three columns can be stored as four empty
  // cells outside that stroke. Validate them against the actual heading.
  const partialTop = words[tag + 17] === 22 && words[tag + 21] === 22 && words[tag + 25] === 22;
  const count = partialTop ? 19 : 18;
  let table = readRuledRows(words, start, true, count);
  if (partialTop && table?.rows.length === count && table.boundaries.length === 0 &&
      table.rows[9].length === 2) {
    // The shorter bands can store the closing rule in a separate paragraph.
    table = readRuledRows(words, start, true, count + 1);
  }
  if (!table || table.rows.length !== count || table.boundaries[0] !== count) return;
  const rows = partialTop ? table.rows.slice(1) : table.rows;
  const shorterBands = partialTop && rows[8].length === 2;
  const split = shorterBands ? 8 : 10;
  const bandSize = shorterBands ? 3 : 4;
  const detail = rows[split + 3];
  const header = rows[0];
  const text = (cell: RuledCell) => cell.text.trim();
  const same = (a: RuledCell, b: RuledCell) => a.left === b.left && a.right === b.right;
  const aligned = (row: RuledCell[], spans: RuledCell[]) =>
    row.length === spans.length && row.every((cell, i) => same(cell, spans[i]));
  const blank = (cell: RuledCell) => !text(cell);
  if (header.length !== 7 || detail.length !== 7 || header[0].right - header[0].left !== 6 ||
      !rows.every(row => same(row[0], header[0])) || !blank(header[1]) ||
      !aligned(rows[1], header) || !blank(rows[1][1]) || header.slice(2).some(blank) ||
      rows[split].length !== 2 || !blank(rows[split][1]) || rows[split][1].left !== header[1].left ||
      rows[split][1].right !== words[tag + 2]) return;
  if (partialTop) {
    const edge = table.rows[0];
    if (!aligned(edge, [...header.slice(0, 3), header[6]]) || !edge.every(blank) ||
        ![3, 4, 5].every(i => words[tag + 7 + 4 * i] === 20 &&
          words[tag + 8 + 4 * i] === header[i].right - header[i].left)) return;
  }
  const letters = rows.map(row => row[0].text.trim()).filter(Boolean);
  if (letters.length < 3 || !letters.every(letter => /^\p{L}$/u.test(letter))) return;
  const landType = letters.join('');
  if (shorterBands && !['所有地', '所有地以外の土地'].includes(landType)) return;
  const label = escapeTableCell(landType);
  const titles = header.slice(2).map((cell, i) =>
    escapeTableCell(cell.text.trim() + rows[1][i + 2].text.trim()));
  const area = [['', '', ...titles]];
  const combine = (lines: RuledCell[][]) => header.slice(1).map((_, i) =>
    escapeTableCell(lines.map(row => text(row[i + 1])).filter(Boolean).join('\n')));
  for (const index of [2, 2 + bandSize]) {
    const band = rows.slice(index, index + bandSize);
    // The short diagonal may be a vector drawing or split the first
    // writing field into two empty spans. Only the latter needs coalescing.
    if (!aligned(band[0], header) || !aligned(band[1], header) || blank(band[1][1]) ||
        !band.slice(2).every(row => aligned(row, header) ||
          (row.length === 8 && aligned(row.slice(0, 2), header.slice(0, 2)) &&
           row[2].left === header[2].left && row[3].right === header[2].right &&
           aligned(row.slice(4), header.slice(3)) && row.slice(2, 4).every(blank)))) return;
    const normalized = band.map(row => row.length === 8 ? [...row.slice(0, 3), ...row.slice(4)] : row);
    area.push([label, ...combine(normalized)]);
  }
  const [group, middle] = rows.slice(split + 1, split + 3);
  const entries = rows.slice(split + 4);
  const hasDetailLabel = shorterBands
    ? entries.some(row => row[1]?.text.trim() === '非耕作地')
    : !blank(rows[15][1]);
  if (!aligned(detail.slice(0, 2), header.slice(0, 2)) || group.length !== 6 || middle.length !== 5 ||
      !aligned(group.slice(0, 3), detail.slice(0, 3)) || group[3].left !== detail[3].left ||
      group[3].right !== detail[4].right || !aligned(group.slice(4), detail.slice(5)) ||
      !aligned(middle, [...detail.slice(0, 3), ...detail.slice(5)]) ||
      blank(group[3]) || group.some((cell, i) => i > 0 && i !== 3 && !blank(cell)) ||
      !blank(middle[1]) || middle.slice(2).some(blank) || blank(detail[3]) || blank(detail[4]) ||
      detail.some((cell, i) => i > 0 && i !== 3 && i !== 4 && !blank(cell)) ||
      !entries.every(row => aligned(row, detail)) || !hasDetailLabel) return;
  const heading = ['', '', text(middle[2]), text(group[3]), '←M←', text(middle[3]), text(middle[4])];
  const subheading = ['', '', '↑M↑', text(detail[3]), text(detail[4]), '↑M↑', '↑M↑'];
  const grid = [heading.map(escapeTableCell), subheading.map(escapeTableCell), [label, ...combine(entries)]];
  return {
    end: table.end,
    markdown: renderMarkdownTable(area, 7) + '\n\n' + renderMarkdownTable(grid, 7),
    recovered: table.firstRecoveredRow !== undefined,
  };
}

// The middle line divides only the right column. The left label continues
// across all three physical lines and applies to both writing fields.
function readPairedFields(words: number[], start: number, options?: RuledTableOptions): RuledTableResult | undefined {
  const tag = extendedGeometryOffset(words, start);
  const width = words[tag + 2], margin = words[tag + 4] - 1;
  const labelWidth = words[tag + 8], fieldWidth = words[tag + 12];
  if (!options?.renderCell || words[tag + 1] !== 15 || words[tag + 5] !== 38 || words[tag + 7] !== 36 ||
      margin <= 0 || labelWidth <= 2 || !fieldWidth || margin + labelWidth + fieldWidth + 8 !== width) return;
  let p = start;
  const grid = [['', '']];
  const labels: string[] = [], values: string[] = [];
  // Geometry uses 38/39/37 for top, divider and bottom, 35 for an open line.
  const rules = [38, 35, 35, 35, 39, 35, 35, 35, 37];
  for (const [index, style] of rules.entries()) {
    if (!isRuledParagraph(words, p) || spacedGridGeometry(words, p) === undefined || options?.hasObjectOutput?.(p)) return;
    const t = extendedGeometryOffset(words, p);
    const rightStyle = index === 2 || index === 6 ? 39 : style;
    if (words[t + 1] !== 15 || words[t + 2] !== width || words[t + 4] !== margin + 1 ||
        words[t + 5] !== style || words[t + 7] !== (style === 35 ? 0 : 36) || words[t + 8] !== labelWidth ||
        words[t + 9] !== rightStyle || words[t + 11] !== (rightStyle === 35 ? 0 : 36) ||
        words[t + 12] !== fieldWidth || words[t + 13] !== (style === 38 || style === 37 ? style - 4 : 35)) return;
    p += words[p + 2];
    if (!isRuledCell(words, p) || words[p + 4] !== 0 || words[p + 5] !== margin) return;
    p += 12;
    if (style !== 35) {
      if (words[p++] !== 14) return;
      continue;
    }
    const label = readCell(margin + 4, margin + 2 + labelWidth);
    if (label === undefined) return;
    labels.push(label);
    if (rightStyle !== 39) {
      const value = readCell(margin + labelWidth + 6, width - 4);
      if (!value) return;
      values.push(value);
    }
    if (words[p++] !== 14) return;
    if (labels.length === 3) {
      const heading = labels.join('');
      if (!heading) return;
      grid.push([heading, values[0]], ['↑M↑', values[1]]);
      labels.length = values.length = 0;
    }
  }
  return { end: p, markdown: renderMarkdownTable(grid, 2), recovered: false };

  function readCell(left: number, right: number): string | undefined {
    if (!isRuledCell(words, p) || words[p + 4] !== left || words[p + 5] !== right) return;
    p += 12;
    const begin = p;
    while (words[p] >= 32 || words[p] === 10 || words[p] === 0x1c) {
      if (words[p] !== 0x1c) { p++; continue; }
      if (isRuledCell(words, p)) break;
      // These inline fields contain only a tab or a control character.
      // Leave other controls and their content to the normal renderer.
      const length = words[p + 2];
      const field = p + length;
      if (words[p + 1] !== 0 || words[field - 1] !== 0x1f ||
          !((length === 21 && words[p + 4] === 86 && words[field + 7] === 8) ||
            (length === 18 && words[p + 4] === 21 && words[field + 7] === 3)) ||
          words[field] !== 0x1c || words[field + 1] !== 1 || words[field + 2] !== 7 ||
          words[field + 4] !== 0 || words[field + 6] !== 0x1d || !isTextFieldEnd(words, field + 8)) return;
      p = field + 13;
    }
    return options?.renderCell?.(begin, p);
  }
}

// A 0x66 prefix followed by paragraph spacing can introduce a grid with
// separate physical lines for the heading, group labels and writing fields.
// A diagonal corner and two stacked groups share the same six columns.
// Only the horizontal rules separate records. Keep each physical line in its cell.
function readStackedEntryGrid(words: number[], start: number, top: number): RuledTableResult | undefined {
  if (words[top + 5] !== 38 || words[top + 7] !== 36 ||
      !isEmptyRuledBoundary(words, start + words[start + 2])) return;
  const table = readRuledRows(words, start, true, 13);
  if (!table || table.firstRecoveredRow !== undefined || table.rows.length !== 12 ||
      table.boundaries.length !== 3 || ![2, 5, 12].every((n, i) => table.boundaries[i] === n)) return;
  const { rows, rowStarts, end } = table;
  const spans = rows[0];
  if (spans.length !== 6 || spans[0].left !== 4 || spans[5].right !== words[top + 2] - 4) return;
  for (const [i, row] of rows.entries()) {
    const tag = spacedGridGeometry(words, rowStarts[i]);
    if (tag === undefined || words[tag + 1] !== 31 || words[tag + 2] !== words[top + 2] ||
        words[tag + 5] !== 35 || words[tag + 7] !== 0 || row.length !== spans.length ||
        !row.every((cell, j) => cell.left === spans[j].left && cell.right === spans[j].right)) return;
  }
  for (const [next, size, style] of [[rowStarts[2], 33, 39], [rowStarts[5], 33, 39], [end, 31, 37]]) {
    const cell = next - 13;
    const offset = cell - words[cell - 4];
    const tag = spacedGridGeometry(words, offset);
    if (tag === undefined || !isRuledParagraph(words, offset) || offset + words[offset + 2] !== cell ||
        !isEmptyRuledBoundary(words, cell) || words[cell + 12] !== 14 || words[tag + 1] !== size ||
        words[tag + 2] !== words[top + 2] || words[tag + 5] !== style || words[tag + 7] !== 36) return;
  }
  // The two status labels repeat on either side of each group caption.
  const label = (i: number) => rows[i][0].text.trim();
  if (![0, 1, 2, 3, 4, 6, 10].every(i => label(i)) ||
      label(2) !== label(5) || label(4) !== label(7)) return;
  const grid = [rows.slice(0, 2), rows.slice(2, 5), rows.slice(5)].map(group =>
    spans.map((_, j) => {
      const lines = group.map(row => row[j].text.trim());
      // Keep gaps between values so they stay aligned with the status labels.
      return escapeTableCell(lines.join('\n').trimEnd());
    }));
  return { end, markdown: renderMarkdownTable(grid, spans.length), recovered: false };
}

function readSpacedGrid(words: number[], start: number): RuledTableResult | undefined {
  const tag = extendedGeometryOffset(words, start);
  const size = words[tag + 1];
  if ((size !== 27 && size !== 53) || words[tag + 5] !== 38 || words[tag + 7] !== 36 ||
      !isEmptyRuledBoundary(words, start + words[start + 2])) return;
  const boundaries = size === 27 ? [2, 3, 5] : [3, 6, 12];
  const count = boundaries.at(-1)!;
  const table = readRuledRows(words, start, true, count + 1);
  if (!table || table.rows.length !== count || table.firstRecoveredRow !== undefined ||
      table.boundaries.length !== boundaries.length || !boundaries.every((n, i) => table.boundaries[i] === n) ||
      !table.rowStarts.every(offset => spacedGridGeometry(words, offset) !== undefined)) return;
  const rows = table.rows;
  const same = (a: RuledCell, b: RuledCell) => a.left === b.left && a.right === b.right;
  const aligned = (row: RuledCell[], spans: RuledCell[]) =>
    row.length === spans.length && row.every((cell, i) => same(cell, spans[i]));
  const text = (cell: RuledCell) => cell.text.trim();
  const empty = (cell: RuledCell) => !text(cell);
  const [first, second, third] = rows;
  const grid: string[][] = [];
  if (count === 5) {
    // The two central headings each cover three writing columns.
    if (first.length !== 5 || third.length !== 9 || !aligned(second, first) ||
        !rows.slice(3).every(row => aligned(row, third)) ||
        !empty(first[0]) || !empty(second[0]) || first.slice(1).some(empty) ||
        !rows.slice(2).every(row => !empty(row[0]))) return;
    const spans = [1, 1, 3, 3, 1];
    let column = 0;
    const heading: string[] = [];
    for (const [i, span] of spans.entries()) {
      if (first[i].left !== third[column].left || first[i].right !== third[column + span - 1].right) return;
      heading.push(escapeTableCell(text(first[i]) + text(second[i])), ...Array(span - 1).fill('←M←'));
      column += span;
    }
    grid.push(heading, third.map(cell => escapeTableCell(text(cell))));
    grid.push(third.map((_, i) => escapeTableCell([text(rows[3][i]), text(rows[4][i])].filter(Boolean).join(i ? '\n' : ''))));
  } else {
    // The centre line supplies the label shared by the two adjacent rows.
    if (first.length !== 7 || !aligned(second, first) || third.length !== 7 ||
        !same(first[0], third[0]) || !first.slice(1).every(empty) ||
        !empty(second[0]) || second.slice(1).some(empty) || !third.slice(1).every(empty) ||
        empty(first[0]) || empty(third[0]) || !rows.slice(10).every(row => aligned(row, first))) return;
    const corner = escapeTableCell(text(first[0]) + '\n' + text(third[0]));
    grid.push([corner, '', ...second.slice(1).map(c => escapeTableCell(text(c)))]);
    const sample = rows[3];
    if (sample.length !== 8 || sample[0].left !== first[0].left || sample[1].right !== first[0].right ||
        !aligned(sample.slice(2), first.slice(1))) return;
    for (const index of [3, 6]) {
      const [upper, label, lower] = rows.slice(index, index + 3);
      if (label.length !== 1 || !same(label[0], sample[0]) || empty(label[0]) ||
          ![upper, lower].every(row => aligned(row, sample) && empty(row[0]) && !empty(row[1]))) return;
      grid.push([escapeTableCell(text(label[0])), ...upper.slice(1).map(c => escapeTableCell(text(c)))],
        ['↑M↑', ...lower.slice(1).map(c => escapeTableCell(text(c)))]);
    }
    if (rows[9].length !== 1 || !same(rows[9][0], sample[0]) || !empty(rows[9][0])) return;
    const footer = first.map((_, i) => escapeTableCell(rows.slice(10).map(row => text(row[i])).filter(Boolean).join('\n')));
    grid.push([footer[0], '←M←', ...footer.slice(1)]);
  }
  return { end: table.end, markdown: renderMarkdownTable(grid, grid[0].length), recovered: false };
}

// A pair of blank outside margins carries the horizontal rules. Each band
// between them is one logical row, even when a label wraps across blank lines.
function readMarginBands(words: number[], start: number): RuledTableResult | undefined {
  const top = spacedGridGeometry(words, start);
  if (top === undefined || words[top + 5] !== 38 || words[top + 7] !== 36 || words[top + 4] !== 5) return;
  const table = readRuledRows(words, start, true);
  if (!table || table.firstRecoveredRow !== undefined || table.rows[0]?.length !== 2) return;
  const bands: RuledCell[][][] = [];
  let from = 0;
  const [left, right] = table.rows[0];
  const aligned = (a: RuledCell, b: RuledCell) => a.left === b.left && a.right === b.right;
  if (left.left !== 0 || left.right + 1 !== words[top + 4] ||
      right.right !== words[top + 2] || right.right - right.left !== words[top + words[top + 1] + 1]) return;
  for (const [index, row] of table.rows.entries()) {
    const offset = table.rowStarts[index];
    const tag = spacedGridGeometry(words, offset);
    if (tag === undefined || words[tag + 4] !== words[top + 4] ||
        words[tag + 2] !== right.right || !aligned(row[0], left) || !aligned(row.at(-1)!, right) ||
        row[0].text.trim() || row.at(-1)!.text.trim()) return;
    if (row.length !== 2) {
      if (!index || words[tag + 5] !== 35) return;
      continue;
    }
    const style = words[tag + 5];
    if (words[tag + 7] !== 36 || (index === 0 ? style !== 38 : style !== 39 && style !== 37) ||
        words[tag + words[tag + 1] - 2] !== (style === 39 ? 35 : style - 4)) return;
    if (index > 0) {
      if (index === from) return;
      bands.push(table.rows.slice(from, index).map(line => line.slice(1, -1)));
    }
    from = index + 1;
    if (style !== 37) continue;
    if (bands.length < 2) return;
    const first = bands[1][0];
    if (first[0].left !== left.right + 4 || first.at(-1)!.right !== right.left - 4) return;
    return renderMarginBands(bands, table.rowStarts[from] ?? table.end);
  }
}

function renderMarginBands(bands: RuledCell[][][], end: number): RuledTableResult | undefined {
  const [heading, ...body] = bands;
  const spans = body[0][0];
  const aligned = (a: RuledCell, b: RuledCell) => a.left === b.left && a.right === b.right;
  const alignedRow = (line: RuledCell[]) => line.length === spans.length &&
    line.every((cell, i) => aligned(cell, spans[i]));
  if (!body.every(band => band.every(alignedRow))) return;
  const combine = (band: RuledCell[][], column: number) => band.map(line => line[column].text.trim()).join('');
  const grid: string[][] = [];
  if (spans.length === 3 && heading.every(alignedRow)) {
    grid.push(spans.map((_, i) => escapeTableCell(combine(heading, i))));
    if (grid[0].some(label => !label)) return;
  } else if (spans.length === 4 && heading.length === 3) {
    const [upper, middle, lower] = heading;
    if (upper.length !== 3 || middle.length !== 2 || !alignedRow(lower) ||
        !aligned(upper[0], spans[0]) || !aligned(middle[0], spans[0]) ||
        upper[1].left !== spans[1].left || upper[1].right !== spans[2].right ||
        !aligned(upper[2], spans[3]) || !aligned(middle[1], spans[3]) ||
        lower[0].text.trim() || lower[3].text.trim()) return;
    const title = escapeTableCell(combine([upper, middle], 0));
    const group = escapeTableCell(upper[1].text.trim());
    const last = escapeTableCell(upper[2].text.trim() + middle[1].text.trim());
    if (!title || !group || !last || !lower[1].text.trim() || !lower[2].text.trim()) return;
    grid.push([title, group, '←M←', last],
      ['↑M↑', escapeTableCell(lower[1].text.trim()), escapeTableCell(lower[2].text.trim()), '↑M↑']);
  } else return;
  for (const band of body) {
    grid.push(spans.map((_, i) => escapeTableCell(i === 0 ? combine(band, i) :
      band.map(line => line[i].text.trim()).filter(Boolean).join('\n'))));
  }
  return { end, markdown: renderMarkdownTable(grid, spans.length), recovered: false };
}

// The cover places two paragraphs inside boxes with empty side margins.
function readStorageCoverProse(words: number[], start: number): RuledTableResult | undefined {
  if (words[start + 2] !== 29) return;
  const top = extendedGeometryOffset(words, start);
  if (words[top + 1] !== 11 || words[top + 2] !== 176 ||
      words[top + 4] !== 21 || words[top + 5] !== 38) return;
  const table = readRuledRows(words, start, true, 12);
  if (!table?.extended || table.rows.length !== 11 || table.boundaries.join() !== '1,4,11' ||
      table.firstRecoveredRow !== undefined) return;
  const { rows } = table;
  const text = (cell: RuledCell) => cell.text.trim();
  if (!rows.every((row, i) => {
    const first = row[0];
    const last = row.at(-1)!;
    if (first.left !== 0 || first.right !== 20 || text(first) ||
        last.left !== 156 || last.right !== 176 || text(last)) return false;
    if (i === 0 || i === 3 || i === 10) return row.length === 2;
    return row.length === 3 && (i === 4 ? row[1].left === 32 && row[1].right === 74 :
      row[1].left === 24 && row[1].right === 152) && !!text(row[1]);
  })) return;
  if (!['第一種貯蔵所とは', '第二種貯蔵所とは'].includes(text(rows[4][1]))) return;
  const paragraph = (from: number, to: number) =>
    escapeMarkdownText(rows.slice(from, to).map(row => text(row[1])).join(''));
  const markdown = [paragraph(1, 3), escapeMarkdownText(text(rows[4][1])),
    paragraph(5, 8), paragraph(8, 10)].join('\n\n');
  return { end: table.end, markdown, recovered: false };
}

// A contents page stores the page heading in a plain paragraph and
// the chapter and page number in separate cells with variable-width leaders.
export function readContentsTable(words: number[], start: number): RuledTableResult | undefined {
  if (words[start + 1] !== 16 || words[start + 2] !== 16) return;

  const paragraph = [28, 16, 16, 0, 32, 4, 2, 0, 2, 0, 65535, 0, 16, 0, 16, 31];
  const isParagraph = (offset: number) => paragraph.every((value, i) => words[offset + i] === value);
  if (!isParagraph(start)) return;
  let firstRow = start + paragraph.length;
  while (words[firstRow] === 0x3000) firstRow++;
  if (words[firstRow] !== 0x9801 || words[firstRow + 1] !== 10) return;
  firstRow += 2;
  const table = readRuledRows(words, firstRow, true, 8);
  if (!table?.extended || ![4, 7].includes(table.rows.length) || table.firstRecoveredRow !== undefined) return;
  const labels = ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ', 'Ⅶ'];
  const validRow = (row: RuledCell[], label: string) =>
    row.length === 2 && row[0].left === 0 && row[0].right < 148 &&
    row[1].left === 148 && row[1].right === 176 &&
    row[0].text.trim().startsWith(label) && /^[０-９0-9]+$/.test(row[1].text.trim());
  if (!table.rows.every((row, i) => validRow(row, labels[i]))) return;
  const gap = table.end;
  if (!isParagraph(gap) || words[gap + 16] !== 10 || words[gap + 17] !== 10) return;
  const forms = readRuledRows(words, gap + 18, true, 1);
  if (!forms?.extended || forms.rows.length !== 1 || forms.firstRecoveredRow !== undefined ||
      !validRow(forms.rows[0], '◎') || forms.rows[0][0].text.replace(/\s/g, '') !== '◎様式') return;
  const rows = [...table.rows, forms.rows[0]];
  return {
    end: forms.end,
    markdown: renderMarkdownTable([['項目', '頁'], ...rows.map(row => row.map(cell => escapeTableCell(cell.text.trim())))], 2),
    recovered: false,
  };
}

// The forms index interleaves blank layout paragraphs with its entries.
export function readFormsIndex(words: number[], heading: number): RuledTableResult | undefined {
  if (words[heading] !== '頁'.charCodeAt(0) || words[heading + 1] !== 10) return;
  const spacer = [28, 16, 16, 0, 32, 4, 6, 0, 6, 0, 65535, 0, 16, 0, 16, 31];
  const grid = [['様式', '頁']];
  let cursor = heading + 2;
  for (let number = 1; number <= 11; number++) {
    if (words[cursor + 2] !== 25) return;
    const tag = extendedGeometryOffset(words, cursor);
    if (words[tag + 1] !== 7 || words[tag + 2] !== 160 || words[tag + 5] !== 36) return;
    const table = readRuledRows(words, cursor, true, 1);
    const row = table?.rows[0];
    if (!table?.extended || table.firstRecoveredRow !== undefined || row?.length !== 2 ||
        row[0].left !== 0 || row[0].right >= row[1].left ||
        row[1].left !== (number === 9 ? 132 : 144) || row[1].right !== 160) return;
    const [title, page] = row.map(cell => cell.text.trim());
    const titleNumber = title.normalize('NFKC').match(/^(\d+)\.\s*(?:\(様式\s*(\d+)\)|\[様式\s*(\d+)\])/);
    if (!titleNumber || Number(titleNumber[1]) !== number || Number(titleNumber[2] ?? titleNumber[3]) !== number ||
        !/^[０-９]+(?:～[０-９]+)?$/.test(page)) return;
    grid.push([escapeTableCell(title), page]);
    cursor = table.end;
    if (number === 11) break;
    if (!spacer.every((value, i) => words[cursor + i] === value)) return;
    cursor += spacer.length;
    while (words[cursor] === 0x3000 || words[cursor] === 32) cursor++;
    if (words[cursor++] !== 10) return;
  }
  return { end: cursor, markdown: renderMarkdownTable(grid, 2), recovered: false };
}

// Storage facility plans include an equipment category and independent remarks.
function readStorageFacilityGrid(words: number[], start: number): RuledTableResult | undefined {
  if (words[start + 2] !== 61) return;
  const top = extendedGeometryOffset(words, start);
  if (words[top + 1] !== 43 || words[top + 2] !== 176 || words[top + 4] !== 1 ||
      words[top + 5] !== 35) return;
  const table = readRuledRows(words, start, true, 13);
  if (!table?.extended || table.rows.length !== 13 || table.firstRecoveredRow !== undefined) return;
  const spans = [[4, 12], [16, 36], [40, 60], [64, 80], [84, 92], [96, 124], [128, 144], [148, 168]];
  const matches = (row: RuledCell[], layout: number[][]) => row.length === layout.length &&
    row.every((cell, i) => cell.left === layout[i][0] && cell.right === layout[i][1]);
  const { rows } = table;
  const text = (cell: RuledCell) => cell.text.trim();
  if (![0, 4, 6, 8, 10, 12].every(i => matches(rows[i], [spans[0]])) ||
      ![1, 2, 3, 5, 7, 9].every(i => matches(rows[i], spans)) ||
      !matches(rows[11], [spans[0], [16, 124], ...spans.slice(6)]) ||
      rows.some(row => text(row[0]))) return;
  if (text(rows[1][3]) !== '公称能力' || text(rows[1][6]) !== '貯蔵能力' ||
      text(rows[2][1]) !== '高圧ｶﾞｽの種類' || text(rows[2][2]) !== '設備の種類' ||
      text(rows[2][5]) !== '高圧ガスの状態' || text(rows[2][7]).replace(/\s/g, '') !== '備考' ||
      text(rows[11][1]) !== '合計') return;
  const grid = [
    spans.slice(1).map((_, i) => escapeTableCell(rows.slice(1, 4)
      .map(row => text(row[i + 1])).filter(Boolean).join('\n'))),
    ...[5, 7, 9].map(i => rows[i].slice(1).map(cell => escapeTableCell(text(cell)))),
    ['合計', '←M←', '←M←', '←M←', '←M←', ...rows[11].slice(2).map(cell => escapeTableCell(text(cell)))],
  ];
  return { end: table.end, markdown: renderMarkdownTable(grid, 7), recovered: false };
}

// A compliance worksheet has a three-line heading above one writing band.
function readTechnicalComplianceGrid(words: number[], start: number): RuledTableResult | undefined {
  if (words[start + 2] !== 49) return;
  const top = extendedGeometryOffset(words, start);
  if (words[top + 1] !== 31 || words[top + 2] !== 176 ||
      words[top + 4] !== 1 || words[top + 5] !== 35) return;
  const table = readRuledRows(words, start, true, 16);
  if (!table?.extended || table.rows.length < 12 || table.firstRecoveredRow !== undefined) return;
  const columns = [[16, 32], [36, 80], [84, 140], [144, 168]];
  const { rows } = table;
  const margin = (cell: RuledCell) => cell.left === 4 && cell.right === 12 && !cell.text.trim();
  const separator = (row: RuledCell[]) => row.length === 1 && margin(row[0]);
  const gridRow = (row: RuledCell[]) => row.length === 5 && margin(row[0]) &&
    row.slice(1).every((cell, i) => cell.left === columns[i][0] && cell.right === columns[i][1]);
  if (!separator(rows[0]) || !separator(rows[4]) || !rows.slice(1, 4).every(gridRow)) return;
  const heading = rows.slice(1, 4).map(row => row.slice(1).map(cell => cell.text.trim()).join('|'));
  if (heading.join('\n') !== '規則の|||備考\n|基準項目|対応事項|\n条項号|||別添資料等№') return;
  const bottom = rows.findIndex((row, i) => i > 4 && separator(row));
  if ((![11, 12, 15].includes(bottom)) || !rows.slice(5, bottom).every(gridRow)) return;
  const entry = readFormEntryBand(rows.slice(5, bottom).map(row => row.slice(1)), rows[1].slice(1));
  if (!entry) return;
  const end = table.rowStarts[bottom + 1] ?? table.end;
  const grid = [
    [escapeTableCell('規則の\n条項号'), '基準項目', '対応事項', escapeTableCell('備考\n別添資料等№')],
    entry,
  ];
  return { end, markdown: renderMarkdownTable(grid, 4), recovered: false };
}

// The two distance groups each have a legal and an actual column.
function readDistanceGrid(words: number[], start: number): RuledTableResult | undefined {
  if (words[start + 2] !== 53) return;
  const top = extendedGeometryOffset(words, start);
  if (words[top + 1] !== 35 || words[top + 2] !== 176 ||
      words[top + 4] !== 1 || words[top + 5] !== 35) return;
  const table = readRuledRows(words, start, true, 11);
  if (!table?.extended || table.rows.length < 9 || table.firstRecoveredRow !== undefined) return;
  const spans = [[4, 12], [16, 36], [40, 60], [64, 80], [84, 100], [104, 120], [124, 140], [144, 168]];
  const matches = (row: RuledCell[], layout: number[][]) => row.length === layout.length &&
    row.every((cell, i) => cell.left === layout[i][0] && cell.right === layout[i][1]);
  const text = (cell: RuledCell) => cell.text.trim();
  const thirdEntry = table.rows.length === 11 && matches(table.rows[9], spans) &&
    matches(table.rows[10], [spans[0]]);
  const rowCount = thirdEntry ? 11 : 9;
  const rows = table.rows.slice(0, rowCount);
  const entries = thirdEntry ? [5, 7, 9] : [5, 7];
  const [, parent, middle, sub] = rows;
  if (![0, 4, ...entries.map(i => i + 1)].every(i => matches(rows[i], [spans[0]])) ||
      !matches(parent, [...spans.slice(0, 3), [64, 100], [104, 140], spans[7]]) ||
      !matches(middle, [...spans.slice(0, 3), spans[7]]) ||
      ![3, ...entries].every(i => matches(rows[i], spans)) || rows.some(row => text(row[0]))) return;
  const groups = parent.slice(3, 5).map(text);
  const children = sub.slice(3, 7).map(text);
  if (!['第一種設備距離|第二種設備距離', '第一種置場距離|第二種置場距離'].includes(groups.join('|')) ||
      children.join('|') !== '法定距離|実距離|法定距離|実距離' ||
      text(middle[1]) !== '高圧ｶﾞｽの種類' || text(parent[1]) || text(sub[1]) || text(sub[2])) return;
  const combined = (cells: RuledCell[]) => escapeTableCell(cells.map(text).join(''));
  if (!text(parent[2]) || !text(middle[2]) || ![parent[5], middle[3], sub[7]].every(text)) return;
  const grid = [
    [text(middle[1]), combined([parent[2], middle[2]]), groups[0], '←M←',
      groups[1], '←M←', combined([parent[5], middle[3], sub[7]])],
    ['↑M↑', '↑M↑', ...children, '↑M↑'],
    ...entries.map(i => rows[i].slice(1).map(cell => escapeTableCell(text(cell)))),
  ];
  return { end: table.rowStarts[rowCount] ?? table.end, markdown: renderMarkdownTable(grid, 7), recovered: false };
}

// The two equipment rows share one performance note.
function readEquipmentCapacityGrid(words: number[], start: number): RuledTableResult | undefined {
  if (words[start + 2] !== 61) return;
  const top = extendedGeometryOffset(words, start);
  if (words[top + 1] !== 43 || words[top + 2] !== 176 ||
      words[top + 4] !== 1 || words[top + 5] !== 35) return;
  const table = readRuledRows(words, start, true, 8);
  if (!table?.extended || table.rows.length !== 8 || table.firstRecoveredRow !== undefined) return;
  const spans = [[4, 12], [16, 36], [40, 56], [60, 72], [76, 84], [88, 116], [120, 136], [140, 168]];
  const matches = (row: RuledCell[], layout: number[][]) => row.length === layout.length &&
    row.every((cell, i) => cell.left === layout[i][0] && cell.right === layout[i][1]);
  const text = (cell: RuledCell) => cell.text.trim();
  const [topLine, middle, units, separator, first, note, second, bottom] = table.rows;
  if (![topLine, middle, units].every(row => matches(row, spans)) ||
      ![separator, bottom].every(row => matches(row, spans.slice(0, 1))) ||
      !matches(note, [spans[0], spans[7]]) || table.rows.some(row => text(row[0]))) return;
  const storage = text(topLine[6]) === '貯蔵能力';
  const bodySpans = storage ? [spans[0], spans[1], ...spans.slice(5)] : spans;
  if (![first, second].every(row => matches(row, bodySpans)) ||
      text(middle[1]) !== '高圧ｶﾞｽの種類' || text(middle[2]) !== '設備名' ||
      text(middle[5]) !== '高圧ガスの状態' || text(middle[7]) !== '性能' ||
      (storage ? text(topLine[3]) !== '公称能力' || text(middle[4]) !== '基数' :
        text(topLine[6]) !== '処理能力' || text(middle[3]) !== '型式' || text(middle[4]) !== '台数')) return;
  const heading = spans.slice(1).map((_, i) =>
    escapeTableCell([topLine, middle, units].map(row => text(row[i + 1])).filter(Boolean).join('\n')));
  const performance = escapeTableCell([first.at(-1)!, note[1], second.at(-1)!].map(text).filter(Boolean).join('\n'));
  const entry = (row: RuledCell[], comment: string) => [
    ...spans.slice(1, 7).map(([left, right]) => {
      const cell = row.find(cell => cell.left === left && cell.right === right);
      return cell ? escapeTableCell(text(cell)) : '';
    }),
    comment,
  ];
  const grid = [heading, entry(first, performance), entry(second, '↑M↑')];
  if (storage) return { end: table.end, markdown: renderMarkdownTable(grid, 7), recovered: false };
  const complete = readRuledRows(words, start, true, 10);
  if (!complete || complete.rows.length !== 10 || complete.firstRecoveredRow !== undefined) return;
  const total = complete.rows[8];
  if (!matches(total, [spans[0], [16, 116], spans[6], spans[7]]) || text(total[0]) ||
      text(total[1]) !== '合計' || !matches(complete.rows[9], [spans[0]]) || text(complete.rows[9][0])) return;
  grid.push(['合計', '←M←', '←M←', '←M←', '←M←', ...total.slice(2).map(cell => escapeTableCell(text(cell)))]);
  return { end: complete.end, markdown: renderMarkdownTable(grid, 7), recovered: false };
}

// Capacity comparison forms place a shared heading above three amount columns.
function readCapacityChangeGrid(words: number[], start: number): RuledTableResult | undefined {
  if (words[start + 2] !== 49) return;
  const top = extendedGeometryOffset(words, start);
  if (words[top + 1] !== 31 || words[top + 2] !== 176 ||
      words[top + 4] !== 1 || words[top + 5] !== 35) return;
  const table = readRuledRows(words, start, true, 13);
  if (!table?.extended || table.rows.length < 11 || table.firstRecoveredRow !== undefined) return;
  const spans = [[4, 12], [16, 36], [40, 52], [56, 84], [88, 112], [116, 140], [144, 168]];
  const matches = (row: RuledCell[], layout: number[][]) => row.length === layout.length &&
    row.every((cell, i) => cell.left === layout[i][0] && cell.right === layout[i][1]);
  const text = (cell: RuledCell) => cell.text.trim();
  const separator = spans.slice(0, 1);

  const shorter = matches(table.rows[9], [spans[0], [16, 84], ...spans.slice(4)]);
  const entries = shorter ? [5, 7] : [5, 7, 9];
  const total = shorter ? 9 : 11;
  const rowCount = total + 2;
  const rows = table.rows.slice(0, rowCount);
  if (rows.length !== rowCount ||
      ![0, 4, ...entries.map(i => i + 1), total + 1].every(i => matches(rows[i], separator)) ||
      !matches(rows[1], [...spans.slice(0, 4), [88, 168]]) ||
      !matches(rows[2], spans.slice(0, 4)) ||
      ![3, ...entries].every(i => matches(rows[i], spans)) ||
      !matches(rows[total], [spans[0], [16, 84], ...spans.slice(4)]) ||
      rows.some(row => text(row[0]))) return;
  const label = text(rows[1][4]);
  const labels = rows[2].slice(1).map(text);
  const amounts = rows[3].slice(4).map(text);
  if (!['処理能力（Ｎｍ3／日）', '貯蔵能力（ｍ3又は㎏）', '貯蔵能力（‰又は㎏）'].includes(label.replace(/\s/g, '')) ||
      labels.join('|') !== '高圧ｶﾞｽの種類|設備名|高圧ガスの状態' ||
      !['変更前|変更後|減少', '変更前|変更後|増減'].includes(amounts.join('|')) || text(rows[total][1]) !== '合計' ||
      [...rows[1].slice(1, 4), ...rows[3].slice(1, 4)].some(cell => text(cell))) return;
  const grid = [
    [...labels, escapeTableCell(label), '←M←', '←M←'],
    ['↑M↑', '↑M↑', '↑M↑', ...amounts],
    ...entries.map(i => rows[i].slice(1).map(cell => escapeTableCell(text(cell)))),
    ['合計', '←M←', '←M←', ...rows[total].slice(2).map(cell => escapeTableCell(text(cell)))],
  ];
  return { end: table.rowStarts[rowCount] ?? table.end, markdown: renderMarkdownTable(grid, 6), recovered: false };
}

// The checklist uses its left margin as a separator between wrapped entries.
function readSubmissionChecklist(words: number[], start: number): RuledTableResult | undefined {
  if (words[start + 2] !== 41) return;
  const top = extendedGeometryOffset(words, start);
  if (words[top + 1] !== 23 || words[top + 2] !== 176 ||
      words[top + 4] !== 9 || words[top + 5] !== 38) return;
  const table = readRuledRows(words, start, true, 47);
  if (!table?.extended || table.firstRecoveredRow !== undefined) return;
  const layouts: Record<string, number> = {
    '1,3,13,15,43,46': 18, '1,3,9,11,38': 13, '1,3,5,25': 9,
    '1,3,5,31,35': 13, '1,3,13,15,41,45': 17, '1,3,5,33': 10, '1,3,5,21': 6,
  };
  const expectedBands = layouts[table.boundaries.join()];
  if (!expectedBands || table.boundaries.at(-1) !== table.rows.length) return;
  const bands: RuledCell[][][] = [];
  let band: RuledCell[][] = [];
  for (const [i, row] of table.rows.entries()) {
    const geometry = extendedGeometryOffset(words, table.rowStarts[i]);
    const [margin, ...cells] = row;
    if (words[geometry + 2] !== 176 || words[geometry + 4] !== 9 ||
        margin.left !== 0 || margin.right !== 8 || margin.text.trim()) return;
    if (cells.length) {
      band.push(cells);
    } else if (band.length) {
      bands.push(band);
      band = [];
    }
  }
  if (band.length || bands.length !== expectedBands) return;
  const grid: string[][] = [];
  const columnsFor: Record<string, number[]> = {
    '12-16,20-96,100-172': [0, 1, 2],
    '12-16,20-98,100-172': [0, 1, 2],
    '16-22,26-96,100-172': [0, 1, 2],
    '16-22,26-98,100-172': [0, 1, 2],
    '14-20,24-96,100-172': [0, 1, 2],
    '14-20,24-98,100-172': [0, 1, 2],
    '16-22,26-96,100-156,160-172': [0, 1, 2, 2],
    '12-96,100-172': [0, 2],
    '12-98,100-172': [0, 2],
    '12-16,20-92,96-172': [0, 1, 2],
    '14-20,24-92,96-172': [0, 1, 2],
    '14-20,24-92,96-156,160-172': [0, 1, 2, 2],
    '12-92,96-172': [0, 2],
    '100-172': [2],
  };
  for (const lines of bands) {
    const items: string[][][] = [[[], [], []]];
    const sequence = lines.map(row => row[0].text.trim()).filter(text => /^\([0-9]+\)$/.test(text)).join();
    // In the two-item band the second number is centered below its first text line.
    const centeredSecond = sequence === '(1),(2)' && lines.length === 5 && lines[1].length === 1 &&
      lines[2].length === 3 && !lines[2][0].text.trim() && lines[2][1].text.trim() &&
      lines[3][0].text.trim() === '(2)';
    let merged = false;
    for (const [lineIndex, cells] of lines.entries()) {
      const spans = cells.map(cell => `${cell.left}-${cell.right}`).join();
      const columns = columnsFor[spans];
      if (!columns) return;
      if (columns[0] === 0 && columns.length === 2) {
        if (lineIndex !== 0 && !merged) return;
        merged = true;
      }
      if ((columns[0] === 0 && cells[0].text.trim() && items.at(-1)![0].length) ||
          (centeredSecond && lineIndex === 2)) items.push([[], [], []]);
      for (const [i, cell] of cells.entries()) {
        const column = columns[i];
        const text = cell.text.trim();
        if (text) (column === 2 ? items[0] : items.at(-1)!)[column].push(text);
      }
    }
    if (items.length > 1 && (merged ||
        (!centeredSecond && !['(3),(4),(5)', '(2),(3),(4)'].includes(sequence)) ||
        !items[0][2].length)) return;
    for (const [i, item] of items.entries()) {
      const row = item.map(parts => escapeTableCell(parts.join('\n')));
      if (merged) row[1] = '←M←';
      if (i > 0) row[2] = '↑M↑';
      grid.push(row);
    }
  }
  if (grid[0].join('|') !== '№|必要となる書類|備考') return;
  return { end: table.end, markdown: renderMarkdownTable(grid, 3), recovered: false };
}

function readApplicantBlocks(words: number[], start: number): RuledTableResult | undefined {
  const tag = extendedGeometryOffset(words, start);
  if (words[start + 2] !== 24 || words[tag + 4] !== 107) return;
  const table = readRuledRows(words, start, true, 3);
  if (!table?.extended || table.rows.length !== 3 || table.boundaries.length ||
      !table.rows.every(row => row.length === 2 && row[0].left === 0 && row[0].right === 106 &&
        row[1].left === 110 && row[1].right === 204)) return;
  const [head, address, name] = table.rows;
  if (head[0].text.trim() !== '＜譲渡人＞' || head[1].text.trim() !== '＜譲受人＞' ||
      !address.every(cell => cell.text.trim().startsWith('住所')) ||
      !name.every(cell => cell.text.trim().startsWith('氏名'))) return;
  const grid = table.rows.map(row => row.map(cell => escapeTableCell(cell.text.trim())));
  return { end: table.end, markdown: renderMarkdownTable(grid, 2), recovered: false };
}

function gasDisqualificationSections(
  reasonRows: RuledCell[][], contactRows: RuledCell[][], contactLabelRight: number,
): string[] | undefined {
  if (reasonRows.length !== 13 || contactRows.length !== 4) return;
  const shape = (row: RuledCell[], spans: ReadonlyArray<readonly [number, number]>) =>
    row.length === spans.length && row.every((cell, i) => cell.left === spans[i][0] && cell.right === spans[i][1]);
  const reasons = [[4, 36], [40, 128], [132, 156]] as const;
  const contactHeader = [[4, 36], [40, contactLabelRight], [56, 104], [108, 116], [120, 156]] as const;
  const contactLine = [[4, 36], [40, contactLabelRight], [56, 156]] as const;
  if (!reasonRows.every(row => shape(row, reasons) || shape(row, [[4, 36]])) ||
      !shape(contactRows[0], contactHeader) || !shape(contactRows[1], [[4, 36]]) ||
      !shape(contactRows[2], contactLine) || !shape(contactRows[3], contactLine)) return;
  const label = reasonRows.map(row => row.find(cell => cell.left === 4)?.text.trim() ?? '')
    .filter(Boolean).join('');
  if (label !== '欠格事由に関する事項' || contactRows[1][0].text.trim() !== '連絡先' ||
      contactRows[0][1].text.trim() !== '所属' || contactRows[0][3].text.trim() !== '氏名' ||
      contactRows[2][1].text.trim() !== '電話' || contactRows[3][1].text.trim() !== 'e-mail') return;
  const items: Array<{ lines: string[]; values: string[] }> = [];
  for (const row of reasonRows) {
    const content = row.find(cell => cell.left === 40)?.text.trim() ?? '';
    const value = row.find(cell => cell.left === 132)?.text.trim() ?? '';
    if (/^[1-4](?:\.|\s|　)/.test(content)) items.push({ lines: [content], values: value ? [value] : [] });
    else if (content) {
      if (!items.length) return;
      items.at(-1)!.lines.push(content);
      if (value) items.at(-1)!.values.push(value);
    } else if (value) {
      if (!items.length) return;
      items.at(-1)!.values.push(value);
    }
  }
  if (items.length !== 4 || items.map(item => item.lines[0][0]).join() !== '1,2,3,4' ||
      items.some(item => !item.lines.length)) return;
  const content = items.flatMap(item => item.lines).join('').replace(/\s/g, '');
  if (!content.includes('高圧ガス保安法第38条') || !content.includes('成年被後見人')) return;
  const render = (grid: string[][]) => renderMarkdownTable(
    grid.map(row => row.map(escapeTableCell)), grid[0].length,
  );
  return [
    '欠格事由に関する事項',
    render([['内容', '記入欄'], ...items.map(item => [item.lines.join('\n'), item.values.join('\n')])]),
    '連絡先',
    render([
      ['項目', '記入欄'], ['所属', contactRows[0][2].text.trim()], ['氏名', contactRows[0][4].text.trim()],
      [contactRows[2][1].text.trim(), contactRows[2][2].text.trim()],
      [contactRows[3][1].text.trim(), contactRows[3][2].text.trim()],
    ]),
  ];
}

function readGasDisqualificationBlock(words: number[], start: number): RuledTableResult | undefined {
  const table = readRuledRows(words, start);
  if (!table?.extended || table.firstRecoveredRow !== undefined || table.rows.length !== 17 ||
      table.boundaries.join() !== '13,17') return;
  const sections = gasDisqualificationSections(table.rows.slice(0, 13), table.rows.slice(13), 52);
  if (!sections) return;
  return { end: table.end, markdown: sections.join('\n\n'), recovered: false };
}

// Horizontal rules delimit logical fields. Read every physical line in each band.
function fieldBands(rows: RuledCell[][], boundaries: number[], start: number, end: number): string[][] {
  const fields: string[][] = [];
  for (const next of boundaries) {
    if (next <= start) continue;
    if (next > end) break;
    const lines = rows.slice(start, next);
    fields.push([0, 1].map(column => lines.map(row => row[column].text.trim()).filter(Boolean).join('\n')));
    start = next;
  }
  return fields;
}

// A trailing margin cell can carry the horizontal rule on a line of its own.
// Keep the rule at the preceding data row and decline any populated margin.
function stripRuledMargin(source: RuledCell[][], rules: number[], left: number, right: number) {
  const rows: RuledCell[][] = [];
  const boundaries: number[] = [];
  for (const [index, row] of source.entries()) {
    const edge = row.at(-1)!;
    if (edge.left !== left || edge.right !== right || edge.text.trim()) return;
    if (row.length > 1) rows.push(row.slice(0, -1));
    if (rules.includes(index + 1) && rows.length) boundaries.push(rows.length);
  }
  return { rows, boundaries };
}

// The accident notice is stored as several ruled groups separated by empty
// boundary paragraphs. Match each group and preserve the separate report as prose.
function skipAccidentNoticeBoundary(words: number[], start: number): number | undefined {
  const length = words[start + 2];
  if (!isRuledParagraph(words, start) || !isExtendedRuledParagraph(words, start, length)) return;
  const tag = extendedGeometryOffset(words, start);
  if (words[tag + 2] !== 176) return;

  const spans: string[] = [];
  let p = start + length;
  while (isRuledCell(words, p)) {
    const left = words[p + 4], right = words[p + 5];
    if (!((left === 0 && right === 0) || (left === 160 && right === 176))) return;
    spans.push(`${left}:${right}`);
    p += 12;
  }
  if (words[p] === 10 && words[p + 1] === 14) p += 2;
  if (words[p] !== 14 || !['0:0,160:176', '160:176'].includes(spans.join(','))) return;
  return p + 1;
}

function readAccidentNoticeForm(words: number[], start: number): RuledTableResult | undefined {
  let cursor = skipAccidentNoticeBoundary(words, start) ?? start;
  const readGroup = (count: number) => {
    const table = readRuledRows(words, cursor, false, count);
    if (!table?.extended || table.firstRecoveredRow !== undefined || table.rows.length !== count) return;
    cursor = table.end;
    return table;
  };
  const skipBoundary = () => {
    const next = skipAccidentNoticeBoundary(words, cursor);
    if (next === undefined) return false;
    cursor = next;
    return true;
  };
  const cellText = (row: RuledCell[], left: number, right: number) =>
    row.find(cell => cell.left === left && cell.right === right)?.text.trim() ?? '';

  const header = readGroup(7);
  if (!header) return;
  const headerSpans = ['4:68', '72:88', '92:116', '120:156', '160:176'];
  if (header.rows.some((row, index) => {
    const spans = row.map(cell => `${cell.left}:${cell.right}`);
    return index === 3
      ? !(['4:68,72:88,160:176', headerSpans.join(',')].includes(spans.join(',')))
      : spans.join(',') !== headerSpans.join(',');
  })) return;
  const headerCell = (row: number, left: number, right: number) => cellText(header.rows[row], left, right);
  const title = headerCell(3, 4, 68);
  const categories = [headerCell(1, 72, 88), headerCell(3, 72, 88), headerCell(5, 72, 88)];
  const recordNumber = headerCell(1, 92, 116);
  const receivedDateLabel = headerCell(5, 92, 116);
  const receivedDateValue = headerCell(5, 120, 156);
  if (title !== '事故届書' || categories.join() !== '一般,液石,冷凍' ||
      recordNumber !== '×整理番号' || receivedDateLabel !== '×受理年月日' ||
      !receivedDateValue.includes('年') || !receivedDateValue.includes('月') || !receivedDateValue.includes('日')) return;
  if (!skipBoundary()) return;

  const mainShape = (rows: RuledCell[][]) => rows.every(row => row.length === 3 &&
    row[0].left === 4 && row[0].right === 48 && row[1].left === 52 && row[1].right === 156 &&
    row[2].left === 160 && row[2].right === 176);
  const readField = (count: number, requiredLabel: string, additionalLabel?: string) => {
    const table = readGroup(count);
    if (!table || !mainShape(table.rows)) return;
    const label = table.rows.map(row => row[0].text.trim()).filter(Boolean).join('\n');
    const value = table.rows.map(row => row[1].text.trim()).filter(Boolean).join('\n');
    if (!label.includes(requiredLabel) || (additionalLabel && !label.includes(additionalLabel))) return;
    return { label, value };
  };
  const fields: Array<{ label: string; value: string }> = [];
  for (const [count, label, additionalLabel] of [
    [4, '氏名又は名称', '事業所の名称又は販売所の名称'],
    [3, '住所又は事務所（本社）所在地', undefined],
    [3, '事業所所在地', undefined],
    [3, '事故発生日時', undefined],
    [3, '事故発生場所', undefined],
    [3, '事故の状況', undefined],
  ] as const) {
    const field = readField(count, label, additionalLabel);
    if (!field || !skipBoundary()) return;
    fields.push(field);
  }

  const contacts = readGroup(3);
  if (!contacts) return;
  const [contactHeading, contactDetails, phone] = contacts.rows;
  const contactShape = contactHeading.length === 6 &&
    [[4, 36], [40, 48], [52, 104], [108, 116], [120, 156], [160, 176]]
      .every(([left, right], index) => contactHeading[index].left === left && contactHeading[index].right === right) &&
    contactDetails.length === 2 && contactDetails[0].left === 4 && contactDetails[0].right === 36 &&
    contactDetails[1].left === 160 && contactDetails[1].right === 176 &&
    phone.length === 4 && [[4, 36], [40, 48], [52, 156], [160, 176]]
      .every(([left, right], index) => phone[index].left === left && phone[index].right === right);
  if (!contactShape || cellText(contactHeading, 40, 48) !== '所属' ||
      cellText(contactHeading, 108, 116) !== '氏名' || cellText(contactDetails, 4, 36) !== '連絡先' ||
      cellText(phone, 40, 48) !== '電話') return;
  const contactValues = [
    ['連絡先（所属）', cellText(contactHeading, 52, 104)],
    ['連絡先（氏名）', cellText(contactHeading, 120, 156)],
    ['連絡先（電話）', cellText(phone, 52, 156)],
  ];
  if (!skipBoundary()) return;

  const grid = [
    ['項目', '記載内容'],
    ['帳票名', title],
    ['記号', headerCell(0, 72, 88)],
    ['種別', categories.join('・')],
    ['整理番号', recordNumber],
    ['受理年月日', `${receivedDateLabel} ${receivedDateValue}`],
    ...fields.map(field => [field!.label, field!.value]),
    ...contactValues,
  ];
  return {
    end: cursor,
    markdown: renderMarkdownTable(grid.map(row => row.map(escapeTableCell)), 2),
    recovered: false,
  };
}

function readGasForm(words: number[], start: number): RuledTableResult | undefined {
  const tag = extendedGeometryOffset(words, start);
  if (words[tag + 2] !== 160) return;
  // Allow one extra row to detect an unclosed or longer grid.
  const table = readRuledRows(words, start, false, 43);
  if (!table?.extended) return;
  const bordered = table.rows[0]?.at(-1)?.left === 158;
  const grid = bordered ? stripRuledMargin(table.rows, table.boundaries, 158, 160) : table;
  if (!grid || table.boundaries.at(-1) !== table.rows.length) return;
  const { rows, boundaries } = grid;
  const layout = boundaries.join();
  const change = layout === '7,11,15,19,26,30';
  const inspection = layout === '7,9,13,17,19,22,26';
  const prevention = layout === '7,11,15,19,23';
  const officer = layout === '7,11,15,19,20,21,24,27,28,31';
  const safety = layout === '7,10,14,18,21,26,29,33';
  const manufacturing = layout === '7,9,13,17,20,33,37';
  if (bordered ? !safety : !change && !inspection && !prevention && !officer && !manufacturing) return;

  const shape = (row: RuledCell[], spans: ReadonlyArray<readonly [number, number]>) =>
    row.length === spans.length && row.every((cell, i) => cell.left === spans[i][0] && cell.right === spans[i][1]);
  const inset = bordered ? 2 : 0;
  const header = change || inspection || safety || manufacturing
    ? [[4, 68 - inset], [72 - inset, 88 - inset], [92 - inset, 116 - inset], [120 - inset, 156 - inset]] as const
    : [[4, 64], [68, 76], [80, 88], [92, 116], [120, 156]] as const;
  const top = rows.slice(0, 7);
  const labels = (row: RuledCell[]) => row.map(cell => cell.text.trim());
  const fieldEnd = boundaries.at(-2)!;
  const bodyEnd = officer ? 21 : manufacturing ? 20 : fieldEnd;
  const labelEnd = 48 - inset, valueStart = 52 - inset, valueEnd = 156 - inset;
  const pair = [[4, labelEnd], [valueStart, valueEnd]] as const;
  if (!top.every((row, i) => shape(row, (header.length === 4 ? i % 2 === 1 : i === 3) ? header.slice(0, -2) : header)) ||
      !rows.slice(7, bodyEnd).every(row => shape(row, pair))) return;
  const title = top.map(row => row[0].text.trim()).filter(Boolean).join('\n');
  if (safety) {
    if (rows[5][0].text.trim() !== '保安検査受検届書' ||
        !rows[1][0].text.includes('高圧ガス保安協会') || !rows[3][0].text.includes('指定保安検査機関')) return;
  } else if (header.length === 4) {
    const expectedTitle = change ? '高圧ガス製造施設等\n変更許可申請書' : manufacturing
      ? '高圧ガス製造許可申請書' : '製造施設完成検査申請書';
    if (title !== expectedTitle) return;
  }
  if (header.length === 4) {
    if (rows[0][1].text.trim() !== '※' ||
        [0, 2, 4, 6].map(i => rows[i][2].text.trim()).join() !== '×整理番号,×審査結果,×受理年月日,×許可番号') return;
  } else if (title !== (officer ? '高圧ガス保安統括者届書' : '危害予防規程届書') ||
      rows[0][1].text.trim() !== '※' || rows[0][2].text.trim() !== '※' ||
      rows[1][3].text.trim() !== '×整理番号' || rows[5][3].text.trim() !== '×受理年月日') return;

  const fields = fieldBands(rows, boundaries, 7, bodyEnd);
  if (fields[0][0] !== '名称\n(事業所の名称を含む｡)' ||
      fields[1][0].replace('（本社）', '(本社)') !== '事務所(本社)所在地' || fields[2][0] !== '事業所所在地' ||
      (safety && (fields[3][0] !== '検査を受けた特定施設' || fields[4][0] !== '保安検査証の検査番号' ||
        fields[5][0] !== '検査を受けた年月日')) ||
      (change && fields[3][0] !== '変更の種類') ||
      (inspection && (fields[3][0] !== '許可年月日及び\n許可番号' || fields[4][0] !== '完成年月日')) ||
      (manufacturing && fields[3][0] !== '製造する\n高圧ガスの種類') ||
      (officer && (fields[3][0] !== '保安統括者の区分' || fields[4][0] !== '製造施設の区分'))) return;

  const render = (grid: string[][]) => renderMarkdownTable(grid.map(row => row.map(escapeTableCell)), grid[0].length);
  const topGrid = top.map((row, i) => {
    const cells = labels(row);
    // The inspection choices and the form title share the left panel.
    cells[0] = i === 0 ? title : '↑M↑';
    while (cells.length < header.length) cells.push('');
    return cells;
  });
  const parts = [render(topGrid), render([['項目', '記入欄'], ...fields])];
  if (officer) {
    const role = [[4, 8], [12, 48], [52, 100], [104, 156]] as const;
    const roles = [['区分', '項目', '記入欄1', '記入欄2']];
    for (const from of [21, 24]) {
      const [first, middle, last] = rows.slice(from, from + 3);
      if (!shape(first, role) || !shape(middle, [[4, 8]]) || !shape(last, role) ||
          first[1].text.trim() !== '製造保安責任者免状の種類' || last[1].text.trim() !== '保安統括者の氏名') return;
      const label = [first, middle, last].map(row => row[0].text.trim()).join('');
      if (label !== (from === 21 ? '選任' : '解任')) return;
      roles.push([label, ...labels(first).slice(1)], ['↑M↑', ...labels(last).slice(1)]);
    }
    if (!rows.slice(27).every(row => shape(row, pair))) return;
    const dates = fieldBands(rows, boundaries, 27, rows.length);
    if (dates[0][0] !== '選任・解任年月日' || dates[1][0] !== '解任の理由') return;
    parts.push(render(roles), render([['項目', '記入欄'], ...dates]));
  } else if (manufacturing) {
    const sections = gasDisqualificationSections(rows.slice(20, 33), rows.slice(33), 54);
    if (!sections) return;
    parts.push(...sections);
  } else {
    const [person, caption, phone, email] = rows.slice(fieldEnd);
    const captionSpan = [4, 32 - inset] as const;
    const labelSpan = [36 - inset, labelEnd] as const;
    const line = [captionSpan, labelSpan, [valueStart, valueEnd]] as const;
    if (!shape(person, [captionSpan, labelSpan, [valueStart, 104 - inset], [108 - inset, 116 - inset], [120 - inset, valueEnd]]) ||
        !shape(caption, [captionSpan]) || !shape(phone, line) || !shape(email, line) ||
        person[1].text.trim() !== '所属' || person[3].text.trim() !== '氏名' ||
        phone[1].text.trim() !== '電話' || email[1].text.trim() !== 'e-mail') return;
    const heading = rows.slice(fieldEnd).map(row => row[0].text.trim()).join('');
    if (heading !== '連絡先') return;
    const [, department, unit, name, value] = labels(person);
    parts.push(heading, render([['項目', '記入欄'], [department, unit], [name, value],
      labels(phone).slice(1), labels(email).slice(1)]));
  }
  return { end: table.end, markdown: parts.join('\n\n'), recovered: table.firstRecoveredRow !== undefined };
}

function gasOrganizationIntro(rows: RuledCell[][]): string[] | undefined {
  const shape = (row: RuledCell[], spans: ReadonlyArray<readonly [number, number]>) =>
    row.length === spans.length && row.every((cell, i) => cell.left === spans[i][0] && cell.right === spans[i][1]);
  if (rows.length < 7 || !shape(rows[0], [[0, 88]]) || !shape(rows[1], [[0, 88], [92, 156]]) ||
      !rows.slice(2, 4).every(row => shape(row, [[4, 36], [40, 156]])) ||
      !shape(rows[4], [[4, 36], [40, 88], [92, 116], [120, 156]]) ||
      !shape(rows[5], [[4, 36], [40, 88], [92, 156]]) || !shape(rows[6], [[4, 156]])) return;
  const render = (grid: string[][], columns: number) =>
    renderMarkdownTable(grid.map(row => row.map(escapeTableCell)), columns);
  const cellText = (row: RuledCell[]) => row.map(cell => cell.text);
  const metadata = render([['項目', '記入欄'], cellText(rows[2]), cellText(rows[3])], 2);
  const contacts = [render([['項目', '記入欄', '項目', '記入欄'], cellText(rows[4])], 4),
    render([['項目', '記入欄'], [rows[5][0].text, rows[5][1].text], ['', rows[5][2].text]], 2)].join('\n\n');
  return [rows[0][0].text, cellText(rows[1]).filter(text => text.trim()).join('\n'), metadata,
    contacts, rows[6][0].text].filter(part => part.length > 0);
}

function readGasOrganizationTail(words: number[], start: number): { end: number; row: RuledCell[] } | undefined {
  // Large charts store the final eight cells in a separate paragraph, with three style records between cells.
  if (!isRuledParagraph(words, start) || words[start + 2] !== 51 || words[start + 4] !== 143 ||
      words[start + 5] !== 39 || words[start + 6] !== 160) return;
  const spans = [[4, 8], [12, 16], [20, 48], [52, 68], [72, 100], [104, 116], [120, 136], [140, 156]] as const;
  const row: RuledCell[] = [];
  let cursor = start + words[start + 2];
  for (const [left, right] of spans) {
    for (const mark of [
      [0x1c, 0, 12, 0, 71, 0, 5, 528, 12, 0, 0, 0x1f],
      [0x1c, 1, 7, 0, 0, 1, 29, 6, 30, 5, 0, 1, 0x1f],
      [0x1c, 1, 7, 0, 1, 257, 29, 65289, 30, 5, 0, 1, 0x1f],
    ]) {
      if (mark.every((value, index) => words[cursor + index] === value)) cursor += mark.length;
    }
    if (!isRuledCell(words, cursor) || words[cursor + 4] !== left || words[cursor + 5] !== right) return;
    const replaced = words[cursor + 11] !== 0x1f;
    cursor += 12;
    let text = '';
    while (true) {
      while (words[cursor] >= 0x20 || words[cursor] === 0x0a) text += String.fromCharCode(words[cursor++]);
      if (words[cursor] !== 0x1c) break;
      const end = visibleFieldEnd(words, cursor);
      if (end === undefined) break;
      for (let i = cursor + 19; i < end; i++) text += String.fromCharCode(words[i]);
      cursor = end + 5;
    }
    if (replaced && words[cursor] === 0x1f && (words[cursor + 1] === 14 || words[cursor + 1] === 0x1c)) cursor++;
    row.push({ left, right, text });
  }
  if (words[cursor] !== 14) return;
  return { end: cursor + 1, row };
}

function readGasOrganizationChart(words: number[], start: number): RuledTableResult | undefined {
  const table = readRuledRows(words, start);
  const rows = table?.rows;
  if (!table?.extended || table.firstRecoveredRow !== undefined || !rows) return;
  const shape = (row: RuledCell[], spans: ReadonlyArray<readonly [number, number]>) =>
    row.length === spans.length && row.every((cell, i) => cell.left === spans[i][0] && cell.right === spans[i][1]);
  const six = [[4, 48], [52, 68], [72, 100], [104, 116], [120, 136], [140, 156]] as const;
  const sixIndented = [[8, 48], ...six.slice(1)] as const;
  const detail = [[4, 8], [12, 16], [20, 48], ...six.slice(1)] as const;
  const detailMargin = [[4, 8], [12, 16]] as const;
  const detailLabel = [[4, 8], [12, 16], [20, 48]] as const;
  const render = (grid: string[][], columns: number) =>
    renderMarkdownTable(grid.map(row => row.map(escapeTableCell)), columns);
  const cellText = (row: RuledCell[]) => row.map(cell => cell.text);
  const pad = (row: RuledCell[], count: number) => [...cellText(row), ...Array(Math.max(0, count - row.length)).fill('')];

  if (rows.length === 27 && table.boundaries.join() === '1,2,3,4,5,6,7,8,11,12,19,20,27') {
    const intro = gasOrganizationIntro(rows);
    if (!intro || !shape(rows[7], six) ||
        (rows[7][0].text.trim() !== '保安統括者等の区分' && rows[7][0].text.trim() !== '保安責任者等の区分') ||
        !rows.slice(8, 11).every(row => shape(row, [[4, 48]]) || shape(row, six)) ||
        !shape(rows[11], [[4, 156]]) || !shape(rows[19], [[4, 156]]) ||
        !rows[11][0].text.trim().startsWith('製造施設の区分') ||
        !rows[19][0].text.trim().startsWith('製造施設の区分') ||
        ![...rows.slice(12, 19), ...rows.slice(20, 27)].every(row =>
          shape(row, [[8, 48]]) || shape(row, sixIndented))) return;
    const entryGrid = (body: RuledCell[][]) => render([cellText(rows[7]), ...body.map(row => pad(row, 6))], 6);
    const parts = [...intro, entryGrid(rows.slice(8, 11)), rows[11][0].text,
      entryGrid(rows.slice(12, 19)), rows[19][0].text, entryGrid(rows.slice(20, 27))];
    return { end: table.end, markdown: parts.join('\n\n'), recovered: false };
  }

  if (rows.length === 27 && table.boundaries.join() === '1,2,3,4,5,6,7,8,11,12,13') {
    const intro = gasOrganizationIntro(rows);
    if (!intro || !shape(rows[7], six) || rows[7][0].text.trim() !== '保安統括者等の区分' ||
        !rows.slice(8, 13).every(row => shape(row, six) || shape(row, [[4, 48]])) ||
        !rows.slice(13).every(row => shape(row, detail) || shape(row, detailMargin) || shape(row, detailLabel)) ||
        !rows.slice(13).some(row => row.some(cell => cell.text.trim() === '保安主任者')) ||
        !rows.slice(13).some(row => row.some(cell => cell.text.trim() === '保安係員'))) return;
    const tail = readGasOrganizationTail(words, table.end);
    if (!tail) return;
    const detailHeader = [rows[7][0].text, '', '', ...cellText(rows[7]).slice(1)];
    return { end: tail.end, markdown: [...intro,
      render([cellText(rows[7]), ...rows.slice(8, 13).map(row => pad(row, 6))], 6),
      render([detailHeader, ...rows.slice(13).map(row => pad(row, 8)), cellText(tail.row)], 8)].join('\n\n'),
    recovered: false };
  }

  const hasHeader = rows.length === 13 && table.boundaries.join() === '1' && shape(rows[0], six) &&
    rows[0][0].text.trim() === '保安統括者等の区分';
  const body = hasHeader ? rows.slice(1) : rows;
  if ((!hasHeader && (rows.length !== 12 || table.boundaries.length !== 0)) ||
      !body.every(row => shape(row, detail) || shape(row, detailMargin) || shape(row, detailLabel)) ||
      !body.some(row => row.some(cell => cell.text.trim() === '保安主任者')) ||
      !body.some(row => row.some(cell => cell.text.trim() === '保安係員'))) return;
  const tail = readGasOrganizationTail(words, table.end);
  if (!tail) return;
  const detailHeader = hasHeader
    ? [rows[0][0].text, '', '', ...cellText(rows[0]).slice(1)]
    : ['保安統括者等の区分', '', '', '職名', '氏名', '免状の種類', '選任年月日', '講習受講年月'];
  return { end: tail.end, markdown: render([detailHeader, ...body.map(row => pad(row, 8)), cellText(tail.row)], 8),
    recovered: false };
}

function readContainerInspectionOfficeForm(words: number[], start: number): RuledTableResult | undefined {
  const tag = extendedGeometryOffset(words, start);
  if (words[tag + 2] !== 160) return;
  const table = readRuledRows(words, start);
  if (!table?.extended) return;
  const eligibilityStart = table.rows.length === 35 ? 14 : table.rows.length === 33 ? 12 : -1;
  const eligibilityEnd = eligibilityStart + 18;
  const expectedBoundaries = table.rows.length === 35 ? '5,8,11,14,32,35' : '3,6,9,12,30,33';
  if (eligibilityStart < 0 || table.boundaries.join() !== expectedBoundaries) return;
  const title = table.rows.slice(0, eligibilityStart).flat().find(cell =>
    cell.text.trim() === '容器検査所登録申請書' || cell.text.trim() === '容器検査所登録更新申請書')?.text.trim();
  if (!title) return;
  if (table.rows[0].length !== 3 || table.rows.slice(eligibilityStart, eligibilityEnd).some(row =>
      (row.length === 1 && (row[0].left !== 4 || row[0].right !== 36)) ||
      (row.length === 3 && (row[0].left !== 4 || row[0].right !== 36 ||
        row[1].left !== 40 || row[1].right !== 120 || row[2].left !== 124 || row[2].right !== 156)) ||
      (row.length !== 1 && row.length !== 3)) ||
      table.rows[eligibilityEnd].length !== 5 || table.rows[eligibilityEnd + 1].length !== 1 ||
      table.rows[eligibilityEnd + 2].length !== 3) return;
  const reconstructed = reconstructGrid(table.rows, true, table.boundaries, true);
  if (!reconstructed) return;
  return {
    end: table.end,
    markdown: renderMarkdownTable(reconstructed.grid, reconstructed.columnCount),
    recovered: table.firstRecoveredRow !== undefined,
  };
}

function readTowerVesselEquipmentList(words: number[], start: number): RuledTableResult | undefined {
  const table = readRuledRows(words, start);
  if (!table?.extended || table.firstRecoveredRow !== undefined || table.rows.length !== 15 ||
      table.boundaries.join() !== '1,11,13,15') return;
  const rows = table.rows;
  const margin = (row: RuledCell[]) => row.length === 1 && row[0].left === 0 && row[0].right === 8;
  const bodySpans = [[12, 28], [32, 44], [48, 64], [68, 80], [84, 96], [100, 112], [116, 128],
    [132, 144], [148, 160], [164, 176], [180, 192], [196, 208], [212, 224], [228, 240],
    [244, 256], [260, 272], [276, 288], [292, 304], [308, 336]] as const;
  const bodyShape = (row: RuledCell[]) => row.length === bodySpans.length + 1 && margin(row.slice(0, 1)) &&
    row.slice(1).every((cell, index) => cell.left === bodySpans[index][0] && cell.right === bodySpans[index][1]);
  const cellText = (row: RuledCell[], left: number, right: number) =>
    row.find(cell => cell.left === left && cell.right === right)?.text.trim() ?? '';
  const expectedHeaderText: Array<readonly [number, number, number, string]> = [
    [1, 260, 304, '高圧ガス・ガス設備'],
    [2, 84, 112, '材質'], [2, 116, 144, '使用肉厚'], [2, 148, 176, '必要肉厚'],
    [2, 196, 224, '圧力'], [2, 228, 256, '温度'], [3, 260, 304, '及び検査の区分'],
    [4, 12, 28, '機器名称'], [4, 32, 44, '型式'], [4, 48, 64, '主要寸法'],
    [4, 68, 80, '内容積'], [4, 180, 192, '内容物'], [4, 308, 336, '備考'],
    [5, 260, 288, '高圧ガス設備'], [6, 292, 304, 'ガス'],
    [7, 84, 96, '胴'], [7, 100, 112, '鏡'], [7, 116, 128, '胴'], [7, 132, 144, '鏡'],
    [7, 148, 160, '胴'], [7, 164, 176, '鏡'], [7, 196, 208, '設計'], [7, 212, 224, '常用'],
    [7, 228, 240, '設計'], [7, 244, 256, '常用'], [8, 48, 64, '（㎜）'], [8, 68, 80, '(ｍ3)'],
    [8, 260, 272, '特定'], [8, 276, 288, '認定'], [8, 292, 304, '設備'],
  ];
  for (let rowIndex = 1; rowIndex <= 8; rowIndex++) {
    const expected = expectedHeaderText.filter(([index]) => index === rowIndex);
    const actual = rows[rowIndex].filter(cell => cell.text.trim());
    if (actual.length !== expected.length || actual.some(cell => !expected.some(([, left, right, text]) =>
        cell.left === left && cell.right === right && cell.text.trim() === text))) return;
  }
  if (!margin(rows[0]) || !margin(rows[10]) || !margin(rows[12]) || !margin(rows[14]) ||
      !bodyShape(rows[9]) || rows[9].some(cell => cell.text.trim()) ||
      !bodyShape(rows[11]) || !bodyShape(rows[13]) ||
      cellText(rows[1], 260, 304) !== '高圧ガス・ガス設備' ||
      cellText(rows[2], 84, 112) !== '材質' || cellText(rows[2], 116, 144) !== '使用肉厚' ||
      cellText(rows[2], 148, 176) !== '必要肉厚' || cellText(rows[2], 196, 224) !== '圧力' ||
      cellText(rows[2], 228, 256) !== '温度' || cellText(rows[3], 260, 304) !== '及び検査の区分' ||
      cellText(rows[4], 12, 28) !== '機器名称' || cellText(rows[4], 32, 44) !== '型式' ||
      cellText(rows[4], 48, 64) !== '主要寸法' || cellText(rows[4], 68, 80) !== '内容積' ||
      cellText(rows[4], 180, 192) !== '内容物' || cellText(rows[4], 308, 336) !== '備考' ||
      cellText(rows[5], 260, 288) !== '高圧ガス設備' || cellText(rows[6], 292, 304) !== 'ガス' ||
      cellText(rows[7], 84, 96) !== '胴' || cellText(rows[7], 100, 112) !== '鏡' ||
      cellText(rows[7], 116, 128) !== '胴' || cellText(rows[7], 132, 144) !== '鏡' ||
      cellText(rows[7], 148, 160) !== '胴' || cellText(rows[7], 164, 176) !== '鏡' ||
      cellText(rows[7], 196, 208) !== '設計' || cellText(rows[7], 212, 224) !== '常用' ||
      cellText(rows[7], 228, 240) !== '設計' || cellText(rows[7], 244, 256) !== '常用' ||
      cellText(rows[8], 48, 64) !== '（㎜）' || cellText(rows[8], 68, 80) !== '(ｍ3)' ||
      cellText(rows[8], 260, 272) !== '特定' || cellText(rows[8], 276, 288) !== '認定' ||
      cellText(rows[8], 292, 304) !== '設備') return;

  const equipment = '高圧ガス・ガス設備及び検査の区分：高圧ガス設備';
  const header = ['機器名称', '型式', '主要寸法（㎜）', '内容積（ｍ3）', '材質・胴', '材質・鏡',
    '使用肉厚・胴', '使用肉厚・鏡', '必要肉厚・胴', '必要肉厚・鏡', '内容物', '圧力・設計',
    '圧力・常用', '温度・設計', '温度・常用', `${equipment}・特定`, `${equipment}・認定`,
    '高圧ガス・ガス設備及び検査の区分：ガス設備', '備考'];
  const body = [rows[11], rows[13]].map(row => row.slice(1).map(cell => cell.text.trim()));
  const grid = [header, ...body];
  return { end: table.end, markdown: renderMarkdownTable(grid.map(row => row.map(escapeTableCell)), header.length), recovered: false };
}

function readContainerInspectionRequiredDocuments(words: number[], start: number): RuledTableResult | undefined {
  const table = readRuledRows(words, start);
  if (!table?.extended || table.firstRecoveredRow !== undefined || table.rows.length !== 33 ||
      table.boundaries.join() !== '1,3,28,33') return;
  const shape = (row: RuledCell[], numberLeft: number, documentLeft: number) =>
    row.length === 4 && row[0].left === 0 && row[0].right === 8 &&
    row[1].left === numberLeft && row[1].right === numberLeft + (numberLeft === 12 ? 4 : 6) &&
    row[2].left === documentLeft && row[2].right === 92 && row[3].left === 96 && row[3].right === 172;
  const margin = (row: RuledCell[]) => row.length === 1 && row[0].left === 0 && row[0].right === 8;
  const rows = table.rows;
  if (!margin(rows[0]) || !shape(rows[1], 12, 20) || !margin(rows[2]) ||
      !rows.slice(3, 28).every(row => shape(row, 16, 26) || margin(row)) ||
      !rows.slice(28, 32).every(row => shape(row, 12, 20)) || !margin(rows[32]) ||
      rows[1][1].text.trim() !== '№' || rows[1][2].text.trim() !== '必要となる書類' ||
      rows[1][3].text.trim() !== '備考' ||
      !rows[3][3].text.trim().startsWith('1 超低温容器以外の容器再検査設備') ||
      !rows[9][3].text.trim().startsWith('2 超低温容器の容器再検査設備') ||
      !rows[28][3].text.trim().startsWith('登録更新の申請にあっては、現容器検査所') ||
      rows[29][2].text.trim() !== '容器検査所登録票') return;

  const collectSection = (source: RuledCell[][]) => {
    const entries: Array<{ number: string; document: string[]; remarks: string[] }> = [];
    let pendingRemarks: string[] = [];
    for (const row of source) {
      const number = row[1]?.text.trim() ?? '';
      const document = row[2]?.text.trim() ?? '';
      const remark = row[3]?.text.trim() ?? '';
      if (number) {
        entries.push({ number, document: document ? [document] : [],
          remarks: [...pendingRemarks, ...(remark ? [remark] : [])] });
        pendingRemarks = [];
      } else if (entries.length) {
        if (document) entries.at(-1)!.document.push(document);
        if (remark) entries.at(-1)!.remarks.push(remark);
      } else if (remark) pendingRemarks.push(remark);
    }
    return entries;
  };
  const entries = [...collectSection(rows.slice(3, 28)), ...collectSection(rows.slice(28, 32))];
  if (entries.map(entry => entry.number).join() !== '(4),(5),(6),(7),(8),(9),(10),４' ||
      !entries[0].document.join('').includes('容器再検査設備の仕様書、構造図等') ||
      !entries[0].remarks.join('').includes('超低温容器以外の容器再検査設備') ||
      !entries[1].document.join('').includes('残ガス回収のための設備の仕様書') ||
      !entries[7].document.join('').includes('容器検査所登録票')) return;
  const grid = [['No.', '必要となる書類', '備考'], ...entries.map(entry => [
    entry.number, entry.document.join('\n'), entry.remarks.join('\n'),
  ])];
  return { end: table.end, markdown: renderMarkdownTable(grid.map(row => row.map(escapeTableCell)), 3), recovered: false };
}

function readVoteTotals(words: number[], start: number): RuledTableResult | undefined {
  const tag = extendedGeometryOffset(words, start);
  const kind = words[tag + 4];
  if (words[start + 2] !== 34 || ![53, 71].includes(kind) || words[tag + 5] !== 38) return;
  const offset = kind === 71 ? 18 : 0;
  const table = readRuledRows(words, start, true, 5);

  if (!table?.extended || table.rows.length !== 5 || table.boundaries.join() !== '1,3,5') return;
  const rules = [38, 35, 39, 35, 37];
  if (!table.rowStarts.every((offset, i) => {
    const geometry = extendedGeometryOffset(words, offset);
    return words[geometry + 4] === kind && words[geometry + 5] === rules[i];
  })) return;
  const [, total, , share] = table.rows;
  if (!table.rows.every((row, i) => {
    const data = i === 1 || i === 3;
    return row.length === (data ? 3 : 2) && row[0].left === 0 && row[0].right === 52 + offset &&
      row.at(-1)!.left === 80 + offset && row.at(-1)!.right === 204 && !row.at(-1)!.text.trim() &&
      (data ? row[1].left === 56 + offset && row[1].right === 76 + offset : !row[0].text.trim());
  })) return;
  if (total[0].text.trim() !== '議決権の数の合計' ||
      !['農業関係者の議決権の割合', '関連事業者の議決権の割合', '農業関係者以外の者の議決権の割合'].includes(share[0].text.trim())) return;
  const grid = [['項目', '記入欄'], ...[total, share].map(row =>
    row.slice(0, 2).map(cell => escapeTableCell(cell.text.trim())))];
  return { end: table.end, markdown: renderMarkdownTable(grid, 2), recovered: false };
}

// A boxed section title is followed by an empty right margin.
function boxedSectionTitleEnd(words: number[], start: number): number | undefined {
  if (words[start + 2] !== 23 && words[start + 2] !== 32) return;
  const tag = extendedGeometryOffset(words, start);
  if (words[tag + 1] !== 11 || words[tag + 2] !== 176 || words[tag + 4] !== 0 ||
      words[tag + 5] !== 27 || words[tag + 7] !== 8) return;
  const table = readRuledRows(words, start, true, 1);
  if (!table) return;
  const row = table.rows[0];
  if (!row || row.length !== 2 || row[0].left !== 2 || row[0].right !== words[tag + 8] + 2 ||
      row[1].left !== row[0].right + 2 || row[1].right !== 176 || row[1].text.trim()) return;
  const title = row[0].text.trim();
  if (!['Ⅱ 使用貸借又は賃貸借に限る申請での追加記載事項', 'Ⅲ　特殊事由により申請する場合の記載事項']
    .includes(title)) return;
  return table.end;
}

// The reverse side has independent grids for the manager, vehicles and drivers.
function readDriverRecordGrids(words: number[], start: number): RuledTableResult | undefined {
  if (words[start + 2] !== 81) return;
  const top = extendedGeometryOffset(words, start);
  if (words[top + 1] !== 69 || words[top + 2] !== 232 ||
      words[top + 4] !== 5 || words[top + 5] !== 38) return;
  const table = readRuledRows(words, start, true, 37);
  if (!table?.extended || table.rows.length !== 36 || table.boundaries.join() !== '31,36' ||
      table.firstRecoveredRow !== undefined) return;
  const { rows } = table;
  const used = new Set<RuledCell>();
  const list = (from: number, to: number, left: number, right: number) =>
    rows.slice(from, to).flatMap(row => row.filter(cell => cell.left === left && cell.right === right))
      .map(cell => {
        used.add(cell);
        return cell.text.trim();
      }).filter(Boolean);
  const take = (from: number, to: number, left: number, right: number, separator = '') =>
    list(from, to, left, right).join(separator);
  const compact = (value: string) => value.replace(/\s/g, '');
  const render = (grid: string[][]) => renderMarkdownTable(grid.map(row => row.map(escapeTableCell)), grid[0].length);
  const titles = [
    take(6, 9, 8, 36), take(13, 15, 8, 36), take(17, 30, 8, 12), take(1, 21, 116, 120),
  ];
  if (!/^副?安全運転管理者が運転免許を有している場合$/.test(titles[0]) ||
      !/^副?安全運転管理者の勤務の態様$/.test(titles[1]) ||
      !/^副?安全運転管理者の略歴$/.test(titles[2]) ||
      titles[3] !== '使用の本拠における自動車の台数・運転者数') return;
  const manager = [
    ['項目', '記入欄', '', ''],
    [take(1, 3, 8, 36), take(1, 3, 40, 112, '\n'), '←M←', '←M←'],
    [titles[0], '記入欄1', '記入欄2', '記入欄3'],
    ...[3, 5].map(i => [take(i, i + 2, 40, 64), ...[[68, 80], [84, 96], [100, 112]]
      .map(([l, r]) => take(i, i + 2, l, r, '\n'))]),
    ...[7, 9, 11].map(i => [take(i, i + 2, 40, 64), take(i, i + 2, 68, 112, '\n'), '←M←', '←M←']),
    [titles[1], '', '←M←', '←M←'],
    ...[13, 15].map(i => [take(i, i + 2, 40, 64), take(i, i + 2, 68, 112, '\n'), '←M←', '←M←']),
  ];
  const historyColumns = [[16, 56], [60, 96], [100, 112]];
  const history = [17, 19, 21, 23, 25, 27, 29].map(i =>
    historyColumns.map(([l, r]) => take(i, i + 1, l, r)));
  const vehicleColumns = Array.from({ length: 13 }, (_, i) => [130 + i * 6, 134 + i * 6]);
  const vehicleTotal = take(1, 5, 208, 228);
  const vehicleTitle = take(1, 10, 124, 128);
  const vehicles = [
    ['', take(1, 3, 130, 152), '←M←', '←M←', '←M←', take(1, 3, 154, 182), '←M←', '←M←', '←M←', '←M←',
      ...vehicleColumns.slice(9).map(([l, r]) => take(1, 5, l, r)), vehicleTotal],
    ['', ...vehicleColumns.slice(0, 9).map(([l, r]) => take(3, 5, l, r)), '↑M↑', '↑M↑', '↑M↑', '↑M↑', '↑M↑'],
    [vehicleTitle, ...[...vehicleColumns, [208, 228]].map(([l, r]) => take(5, 10, l, r, '\n'))],
  ];
  const driverColumns = vehicleColumns.slice(1);
  const driverTitle = take(10, 22, 124, 128);
  const licenseTitle = take(10, 14, 130, 134);
  const paired = [[136, 146], [148, 158], [166, 176], [178, 188]] as const;
  const drivers = [
    [licenseTitle, take(10, 12, ...paired[0]), '←M←',
      take(10, 12, ...paired[1]), '←M←', take(10, 14, 160, 164),
      take(10, 12, ...paired[2]), '←M←', take(10, 12, ...paired[3]), '←M←',
      ...driverColumns.slice(9).map(([l, r]) => take(10, 14, l, r)), take(10, 14, 208, 228)],
    ['↑M↑', ...driverColumns.map(([l, r]) => l === 160 || l >= 190 ? '↑M↑' : take(12, 14, l, r)), '↑M↑'],
    ...[[14, 19], [19, 22]].map(([from, to]) => [
      take(from, to, 130, 134), ...[...driverColumns, [208, 228]].map(([l, r]) => take(from, to, l, r, '\n')),
    ]),
  ];
  const prevParts = list(23, 30, 116, 124).map(compact);
  const previousTitle = prevParts.map(part => part[0]).join('') + prevParts.map(part => part[1] ?? '').join('');
  const previous = [['項目', '記入欄'], ...[[23, 25], [25, 27], [27, 30]].map(([from, to]) =>
    [take(from, to, 128, 154), take(from, to, 158, 228, '\n')])];
  const remarks = list(31, 35, 8, 228);
  if (vehicleTitle !== '自動車台数' || driverTitle !== '運転者数' || licenseTitle !== '免種別' ||
      !/^前副?安全運転管理者$/.test(previousTitle) || compact(remarks[0] ?? '') !== '備考' ||
      rows.some(row => row.some(cell => cell.text.trim() && !used.has(cell)))) return;
  const sections = [
    render(manager), escapeMarkdownText(titles[2]), render(history), escapeMarkdownText(titles[3]),
    render(vehicles), escapeMarkdownText(driverTitle), render(drivers),
    escapeMarkdownText(previousTitle), render(previous), ...remarks.map(escapeMarkdownText),
  ];
  return { end: table.end, markdown: sections.join('\n\n'), recovered: false };
}

// The appointment details and the establishment fields have independent
// horizontal divisions, even though both are stored on the same source lines.
function readDriverAppointmentGrids(words: number[], start: number): RuledTableResult | undefined {
  if (words[start + 2] !== 39 && words[start + 2] !== 41) return;
  const top = extendedGeometryOffset(words, start);
  if (![27, 29].includes(words[top + 1]) || words[top + 2] !== 232 ||
      words[top + 4] !== 5 || words[top + 5] !== 39) return;
  const table = readRuledRows(words, start, true, 17);
  if (!table?.extended || table.rows.length !== 16 || table.firstRecoveredRow !== undefined) return;
  const { rows } = table;
  const used = new Set<RuledCell>();
  const take = (begin: number, end: number, left: number, right: number) =>
    rows.slice(begin, end).flatMap(row => row.filter(cell => cell.left === left && cell.right === right))
      .map(cell => {
        used.add(cell);
        return cell.text.trim();
      }).filter(Boolean);
  const date = take(1, 3, 8, 36).join('');
  const name = take(4, 7, 8, 36).join('');
  const birth = take(8, 10, 40, 56).join('');
  const qualification = take(8, 15, 8, 36).join('');
  const base = take(1, 15, 116, 120).join('');
  const nameOfBase = take(1, 4, 124, 144).join('');
  const location = take(5, 8, 124, 144).join('');
  const industry = take(9, 15, 124, 144).join('');
  if (date !== '選任年月日' || !['安全運転管理者の氏名', '副安全運転管理者の氏名'].includes(name) ||
      birth !== '生年月日（年齢）' || qualification.replace(/\s/g, '') !== '資格要件' ||
      base !== '使用の本拠' || nameOfBase.replace(/\s/g, '') !== '名称' ||
      location.replace(/\s/g, '') !== '位置' || industry.replace(/\s/g, '') !== '業種別') return;
  const experience = [
    take(10, 15, 40, 84),
    take(10, 15, 40, 60),
    take(10, 15, 64, 84),
    take(10, 15, 88, 112),
  ].map(parts => parts.join(' ')).filter(Boolean);
  const leftGrid = [
    ['項目', '記入欄'],
    [date, take(1, 3, 40, 112).join('\n')],
    [name, take(4, 7, 40, 112).join('\n')],
    [birth, take(8, 10, 60, 112).join('\n')],
    [qualification.replace(/\s/g, ''), experience.join('\n')],
  ];
  const rightGrid = [
    [base, '記入欄'],
    [nameOfBase, take(1, 4, 148, 228).join('\n')],
    [location, take(5, 8, 148, 228).join('\n')],
    [industry, take(9, 15, 148, 228).join('\n')],
  ];
  if (rows.some(row => row.some(cell => cell.text.trim() && !used.has(cell)))) return;
  const render = (grid: string[][]) => renderMarkdownTable(grid.map(row => row.map(escapeTableCell)), 2);
  return { end: table.end, markdown: render(leftGrid) + '\n\n' + render(rightGrid), recovered: false };
}

// The worker form wraps six independent headings over four physical lines.
function readFarmWorkerGrid(words: number[], start: number): RuledTableResult | undefined {
  if (words[start + 2] !== 70) return;
  const top = extendedGeometryOffset(words, start);
  if (words[top + 1] !== 47 || words[top + 2] !== 204 ||
      words[top + 4] !== 1 || words[top + 5] !== 38) return;
  const table = readRuledRows(words, start, true, 10);
  if (!table?.extended || table.rows.length !== 9 || table.firstRecoveredRow !== undefined ||
      table.boundaries.join() !== '4,9') return;
  const columns = [[4, 32], [36, 50], [54, 82], [86, 118], [122, 152], [154, 200]];
  if (!table.rows.every(row => row.length === columns.length && row.every((cell, i) =>
    cell.left === columns[i][0] && cell.right === columns[i][1]))) return;
  const headings = columns.map((_, i) => table.rows.slice(0, 4).map(row => row[i].text.trim()).join(''));
  if (headings.map(text => text.replace(/\s/g, '')).join('|') !==
      '農作業に従事する者の氏名|年齢|主たる職業|権利取得者との関係（本人又は世帯員等）|農作業への年間従事日数|備考') return;
  const grid = [headings.map(escapeTableCell),
    ...table.rows.slice(4).map(row => row.map(cell => escapeTableCell(cell.text.trim())))];
  return { end: table.end, markdown: renderMarkdownTable(grid, 6), recovered: false };
}

// Annual day totals have separate column pairs for agriculture and farm work.
function readStaffAnnualDaysGrid(words: number[], start: number): RuledTableResult | undefined {
  if (words[start + 2] !== 54) return;
  const top = extendedGeometryOffset(words, start);
  if (words[top + 1] !== 31 || words[top + 2] !== 204 ||
      words[top + 4] !== 1 || words[top + 5] !== 38) return;
  const table = readRuledRows(words, start, true, 12);
  if (!table?.extended || table.rows.length !== 10 || table.firstRecoveredRow !== undefined ||
      !['4', '4,10'].includes(table.boundaries.join())) return;
  const cols = [[4, 34], [36, 84], [88, 112], [116, 134], [138, 156], [160, 178], [182, 200]];
  const matches = (row: RuledCell[], layout: number[][]) => row.length === layout.length &&
    row.every((c, i) => c.left === layout[i][0] && c.right === layout[i][1]);
  const [topLine, middle, bottom, sub, ...body] = table.rows;
  const first = [...cols.slice(0, 3), [116, 156]];
  const parents = [...first, [160, 200]];
  if (!matches(topLine, first) || ![middle, bottom].every(row => matches(row, parents)) ||
      ![sub, ...body].every(row => matches(row, cols))) return;
  const text = (c: RuledCell) => c.text.trim();
  if (topLine.map(text).join('|') !== '|||農業への' ||
      middle.map(text).join('|') !== '氏名|住所|役職|年間従事日数|必要な農作業への' ||
      bottom.map(text).join('|') !== '||||年間従事日数' ||
      sub.map(text).join('|') !== '|||直近実績|見込み|直近実績|見込み') return;
  const grid = [
    [...middle.slice(0, 3).map(text), text(topLine[3]) + text(middle[3]), '←M←',
      text(middle[4]) + text(bottom[4]), '←M←'],
    ['↑M↑', '↑M↑', '↑M↑', ...sub.slice(3).map(text)],
    ...body.map(row => row.map(c => escapeTableCell(text(c)))),
  ];
  return { end: table.end, markdown: renderMarkdownTable(grid, 7), recovered: false };
}

// The officer form stores its two parent headings on different physical rows.
function readOfficerStatusGrid(words: number[], start: number): RuledTableResult | undefined {
  const top = extendedGeometryOffset(words, start);
  if (words[start + 2] !== 50 || words[top + 1] !== 27 ||
      words[top + 4] !== 3 || words[top + 5] !== 38) return;
  const table = readRuledRows(words, start, true, 12);
  if (!table?.extended || table.rows.length !== 12 || table.boundaries.length !== 1 || table.boundaries[0] !== 1) return;
  const [opening, period, officers, labels, divider, ...entries] = table.rows;
  const closing = entries.pop()!;
  const columns = [[0, 2], [6, 36], [38, 86], [90, 114], [118, 134],
    [138, 156], [160, 178], [182, 200]];
  const matches = (row: RuledCell[], spans: number[][]) => row.length === spans.length &&
    row.every((cell, i) => cell.left === spans[i][0] && cell.right === spans[i][1]);
  const sizes = [27, 27, 33, 35, 37, 35, 35, 35, 35, 35, 35, 37];
  const rules = [38, 35, 35, 35, 39, 35, 35, 35, 35, 35, 35, 37];
  if (!table.rowStarts.every((offset, i) => {
    const tag = extendedGeometryOffset(words, offset);
    return words[tag + 1] === sizes[i] && words[tag + 2] === 204 &&
      words[tag + 4] === 3 && words[tag + 5] === rules[i];
  })) return;
  if (![opening, divider, closing].every(row => matches(row, columns.slice(0, 1))) ||
      !matches(period, [...columns.slice(0, 4), [118, 156]]) ||
      !matches(officers, [...columns.slice(0, 4), [160, 200]]) ||
      ![labels, ...entries].every(row => matches(row, columns)) ||
      table.rows.some(row => row[0].text.trim())) return;
  const heading = period[4].text.trim();
  const titles = officers.slice(1).map(cell => cell.text.trim());
  const subheads = labels.slice(4).map(cell => cell.text.trim());
  if (heading.replace(/\s/g, '') !== '農業への従事状況(年か月)' ||
      titles.join('|') !== '氏名|住所|役職|農作業への常時従事の有無' ||
      subheads.join('|') !== '直近実績|見込み|直近実績|見込み' ||
      [...period.slice(1, 4), ...labels.slice(1, 4)].some(cell => cell.text.trim())) return;
  const grid = [
    [...titles.slice(0, 3), escapeTableCell(heading), '←M←', titles[3], '←M←'],
    ['↑M↑', '↑M↑', '↑M↑', ...subheads],
    entries[0].slice(1).map((_, i) => escapeTableCell(entries
      .map(row => row[i + 1].text.trim()).filter(Boolean).join('\n'))),
  ];
  return { end: table.end, markdown: renderMarkdownTable(grid, 7), recovered: false };
}

function readBusinessTypeGrid(words: number[], start: number): RuledTableResult | undefined {
  if (words[start + 2] !== 45) return;
  const top = extendedGeometryOffset(words, start);
  if (words[top + 1] !== 19 || words[top + 2] !== 204 ||
      words[top + 4] !== 1 || words[top + 5] !== 38) return;
  const table = readRuledRows(words, start, true, 12);
  if (!table?.extended || table.rows.length !== 11 || table.firstRecoveredRow !== undefined ||
      table.boundaries.join() !== '1,5,8,11') return;
  const { rows } = table;
  const spans = [[4, 44], [48, 90], [94, 136], [140, 188], [192, 204]];
  const matches = (row: RuledCell[], layout: number[][]) => row.length === layout.length &&
    row.every((cell, i) => cell.left === layout[i][0] && cell.right === layout[i][1]);
  const text = (c: RuledCell) => c.text.trim();
  const [, parent, labels, sub] = rows;
  if (![0, 4, 7, 10].every(i => matches(rows[i], [spans[4]])) ||
      !matches(parent, [spans[0], [48, 136], ...spans.slice(3)]) ||
      !matches(labels, [spans[0], ...spans.slice(3)]) ||
      ![3, 5, 6, 8, 9].every(i => matches(rows[i], spans)) ||
      rows.some(row => text(row.at(-1)!))) return;
  if (parent.map(text).join('|') !== '|農　業|左記農業に該当しない事業|' ||
      labels.map(text).join('|') !== '区　分|の内容|' ||
      sub.map(text).join('|') !== '|生産する農畜産物|関連事業等の内容||' ||
      text(rows[5][0]) !== '現在(実績又は見込み)' || text(rows[8][0]) !== '権利取得後(予定)') return;
  const grid = [
    [text(labels[0]), text(parent[1]), '←M←', text(parent[2]) + text(labels[1])],
    ['↑M↑', text(sub[1]), text(sub[2]), '↑M↑'],
    ...[5, 8].map(i => spans.slice(0, 4).map((_, column) =>
      escapeTableCell([rows[i], rows[i + 1]].map(row => text(row[column])).filter(Boolean).join('\n')))),
  ];
  return { end: table.end, markdown: renderMarkdownTable(grid, 4), recovered: false };
}

function readAnnualSalesGrid(words: number[], start: number): RuledTableResult | undefined {
  if (words[start + 2] !== 44) return;
  const top = extendedGeometryOffset(words, start);
  if (words[top + 1] !== 21 || words[top + 2] !== 204 ||
      words[top + 4] !== 1 || words[top + 5] !== 38) return;
  const table = readRuledRows(words, start, true, 23);
  if (!table?.extended || table.rows.length !== 22 || table.firstRecoveredRow !== undefined) return;
  const { rows } = table;
  const spans = [[4, 44], [48, 98], [102, 152], [156, 204]];
  const separators = [0, 2, 5, 8, 12, 16, 19, 21];
  const text = (c: RuledCell) => c.text.trim();
  const end = extendedGeometryOffset(words, table.rowStarts[21]);
  if (words[end + 1] !== 21 || words[end + 4] !== 1 || words[end + 5] !== 37 ||
      rows.some((row, i) => {
        const layout = separators.includes(i) ? [spans[3]] : spans;
        return row.length !== layout.length || row.some((cell, j) =>
          cell.left !== layout[j][0] || cell.right !== layout[j][1]) || !!text(row.at(-1)!);
      }) || rows[1].map(text).join('|') !== '年　度|農　業|左記農業に該当しない事業|') return;
  const grid = [rows[1].slice(0, 3).map(text)];
  for (let i = 1; i < separators.length - 1; i++) {
    const band = rows.slice(separators[i] + 1, separators[i + 1]);
    grid.push(spans.slice(0, 3).map((_, column) =>
      escapeTableCell(band.map(row => text(row[column])).filter(Boolean).join('\n'))));
  }
  return { end: table.end, markdown: renderMarkdownTable(grid, 3), recovered: false };
}

// Several physical input lines occupy one ruled entry band.
function readFormEntryBand(rows: RuledCell[][], columns: RuledCell[]): string[] | undefined {
  if (!rows.every(row => row.length === columns.length && row.every((cell, i) =>
    cell.left === columns[i].left && cell.right === columns[i].right))) return;
  return columns.map((_, i) =>
    escapeTableCell(rows.map(row => row[i].text.trim()).filter(Boolean).join('\n')));
}

// A related-business form splits its long third heading across separate rows.
function readRelatedBusinessGrid(words: number[], start: number): RuledTableResult | undefined {
  if (words[start + 2] !== 44) return;
  const table = readRuledRows(words, start, true);
  if (!table?.extended || table.boundaries[0] !== 5) return;
  const hasEntry = table.rows.length === 9 && table.boundaries.length === 2 && table.boundaries[1] === 9;
  if (!hasEntry && (table.rows.length !== 5 || table.boundaries.length !== 1)) return;
  const rows = table.rows.slice(0, 5);
  for (let i = 0; i < rows.length; i++) {
    const tag = extendedGeometryOffset(words, table.rowStarts[i]);
    if (rows[i].length !== 3 || rows[i].some((cell, column) =>
        cell.left !== [4, 56, 80][column] || cell.right !== [52, 76, 200][column]) ||
        words[tag + 1] !== 19 || words[tag + 2] !== 204 || words[tag + 4] !== 1 ||
        words[tag + 5] !== 35 || words[tag + 7] !== 0) return;
  }
  const emptyFirstTwo = (row: RuledCell[]) => !row[0].text.trim() && !row[1].text.trim();
  const detail = rows[0][2].text.trim() + rows[2][2].text.trim() + rows[4][2].text.trim();
  if (!emptyFirstTwo(rows[0]) || rows[0][2].text.trim() !==
        '取引関係等の内容(法人との連携について農商工連携法等の法律に' ||
      rows[1][0].text.trim() !== '氏名又は名称' || rows[1][1].text.trim() !== '議決権の数' ||
      rows[1][2].text.trim() || !emptyFirstTwo(rows[2]) ||
      rows[2][2].text.trim() !== '基づく認定を受けた場合は、法律の名称、当該認定を受けた年月日、' ||
      !rows[3].every(cell => !cell.text.trim()) || !emptyFirstTwo(rows[4]) ||
      rows[4][2].text.trim() !== '認定計画の期間満了日及び取引関係等の内容)' || !detail) return;
  const entry = hasEntry ? readFormEntryBand(table.rows.slice(5), rows[0]) : rows[0].map(() => '');
  if (!entry) return;
  const grid = [[escapeTableCell(rows[1][0].text.trim()), escapeTableCell(rows[1][1].text.trim()),
    escapeTableCell(detail)], entry];
  return { end: table.end, markdown: renderMarkdownTable(grid, 3), recovered: false };
}

// A member-status form has a three-tier heading and one blank entry area.
function readAgriculturalMemberGrid(words: number[], start: number): RuledTableResult | undefined {
  const annual = words[start + 2] === 42;
  if (!annual && words[start + 2] !== 46) return;
  const top = extendedGeometryOffset(words, start);
  if (annual && (words[top + 1] !== 19 || words[top + 2] !== 204 ||
      words[top + 4] !== 1 || words[top + 5] !== 38)) return;
  const table = readRuledRows(words, start, true);
  const headerSize = annual ? 6 : 7;
  if (!table?.extended || table.boundaries[0] !== headerSize || table.firstRecoveredRow !== undefined) return;
  const hasEntry = table.rows.length === headerSize + 5 && table.boundaries.length === 2 && table.boundaries[1] === headerSize + 5;
  if (!hasEntry && (annual || table.rows.length !== headerSize || table.boundaries.length !== 1)) return;
  const rows = table.rows.slice(0, headerSize);
  const layouts = [
    [[4, 52], [56, 76], [80, 200]],
    [[4, 52], [56, 76]],
    [[4, 52], [56, 76], [80, 124], [128, 164], [168, 200]],
    [[4, 52], [56, 76], [80, 124], [128, 164], [168, 200]],
    [[4, 52], [56, 76], [80, 124], [128, 164], [168, 200]],
    [[4, 52], [56, 76], [168, 200]],
    [[4, 52], [56, 76], [80, 100], [104, 124], [128, 144], [148, 164], [168, 200]],
  ];
  const lengths = [19, 31, 27, 27, 27, 37, 35];
  if (annual) {
    layouts.splice(3, 1);
    lengths.splice(3, 1);
    lengths[1] = 27;
  }
  for (let i = 0; i < rows.length; i++) {
    const tag = extendedGeometryOffset(words, table.rowStarts[i]);
    if (rows[i].length !== layouts[i].length || rows[i].some((cell, column) =>
        cell.left !== layouts[i][column][0] || cell.right !== layouts[i][column][1]) ||
        words[tag + 1] !== lengths[i] || words[tag + 2] !== 204 || words[tag + 4] !== 1 ||
        words[tag + 5] !== 35 || words[tag + 7] !== 0) return;
  }
  const [title, gap, main, period, divider, sub] = annual ? rows : rows.filter((_, i) => i !== 3);
  const empty = (row: RuledCell[], keep: number[] = []) => row.every((cell, i) => keep.includes(i) || !cell.text.trim());
  if (title[2].text.trim() !== '構成員が個人の場合は以下のいずれかの状況' || !empty(title, [2]) ||
      !empty(gap) || main[0].text.trim() !== '氏名又は名称' || main[1].text.trim() !== '議決権の数' ||
      main[2].text.trim() !== '農地等の提供面積(㎡)' || main[3].text.trim() !== (annual ? '農業への年間従事' : '農業への従事状況') ||
      main[4].text.trim() !== '農作業委託の内容' || (!annual && !empty(rows[3])) ||
      period[3].text.replace(/\s/g, '') !== (annual ? '日数' : '（年か月）') || !empty(period, [3]) || !empty(divider) ||
      sub[2].text.trim() !== '権利の種類' || sub[3].text.trim() !== '面積' ||
      sub[4].text.trim() !== '直近実績' || sub[5].text.trim() !== '見込み' || !empty(sub, [2, 3, 4, 5])) return;
  const entry = hasEntry ? readFormEntryBand(table.rows.slice(headerSize), sub) : sub.map(() => '');
  if (!entry) return;
  const text = (cell: RuledCell) => escapeTableCell(cell.text.trim());
  const grid = [
    ['', '', text(title[2]), '←M←', '←M←', '←M←', '←M←'],
    [text(main[0]), text(main[1]), text(main[2]), '←M←',
      escapeTableCell(main[3].text.trim() + (annual ? '' : '\n') + period[3].text.trim()), '←M←', text(main[4])],
    ['↑M↑', '↑M↑', text(sub[2]), text(sub[3]), text(sub[4]), text(sub[5]), '↑M↑'],
    entry,
  ];
  return { end: table.end, markdown: renderMarkdownTable(grid, 7), recovered: false };
}

function readNonAgriculturalMembersGrid(words: number[], start: number): RuledTableResult | undefined {
  if (words[start + 2] !== 40) return;
  const top = extendedGeometryOffset(words, start);
  if (words[top + 1] !== 17 || words[top + 2] !== 204 ||
      words[top + 4] !== 1 || words[top + 5] !== 38) return;
  const table = readRuledRows(words, start, true, 10);
  if (!table?.extended || table.rows.length !== 10 || table.firstRecoveredRow !== undefined) return;
  const boundaries = [0, 4, 9];
  const rules = [38, 35, 35, 35, 39, 35, 35, 35, 35, 37];
  for (const [i, row] of table.rows.entries()) {
    const tag = extendedGeometryOffset(words, table.rowStarts[i]);
    const margin = row.at(-1)!;
    if (words[tag + 2] !== 204 || words[tag + 4] !== 1 || words[tag + 5] !== rules[i] ||
        margin.left !== 98 || margin.right !== 204 || margin.text.trim()) return;
    if (boundaries.includes(i)) {
      if (row.length !== 1) return;
    } else if (row.length !== 3 || row[0].left !== 4 || row[0].right !== 70 ||
        row[1].left !== 74 || row[1].right !== 94) return;
  }
  const header = table.rows[2].slice(0, 2).map(cell => cell.text.trim());
  if (header.join('|') !== '氏名又は名称|議決権の数' ||
      [1, 3].some(i => table.rows[i].some(cell => cell.text.trim()))) return;
  const entry = readFormEntryBand(table.rows.slice(5, 9).map(row => row.slice(0, 2)),
    table.rows[2].slice(0, 2));
  if (!entry) return;
  return { end: table.end, markdown: renderMarkdownTable([header, entry], 2), recovered: false };
}

// Monthly work-period grids use twelve narrow month columns and a wrapped label column.
function readMonthlyPeriodGrid(words: number[], start: number, top: number): RuledTableResult | undefined {
  if (words[top + 1] !== 59 || words[top + 4] !== 3 || words[top + 5] !== 38 || words[top + 7] !== 36) return;
  const table = readRuledRows(words, start, true);
  if (!table || !table.extended || table.rows.length < 9 || table.rows.length > 11 ||
      table.boundaries.length !== 4 || table.boundaries[0] !== 1 || table.boundaries[1] !== 3 ||
      table.boundaries[3] !== table.rows.length) return;
  const width = words[top + 2];
  const monthLabels = ['１月', '２月', '３月', '４月', '５月', '６月', '７月', '８月', '９月', '10月', '11月', '12月'];
  const isMargin = (row: RuledCell[]) => row.length === 2 && row[0].left === 0 && row[0].right === 2 &&
    row[1].left === width - 2 && row[1].right === width && row.every(cell => !cell.text.trim());
  const isGridRow = (row: RuledCell[]) => row.length === 15 && row[0].left === 0 && row[0].right === 2 &&
    row[1].left === 6 && row[1].right === 54 && row[14].left === width - 2 && row[14].right === width &&
    row.slice(2, 14).every((cell, i) => cell.left === 58 + i * 12 && cell.right === 66 + i * 12);
  const ruleAt = (index: number, rule: number) => {
    const tag = spacedGridGeometry(words, table.rowStarts[index]);
    return tag !== undefined && words[tag + 1] === 59 && words[tag + 2] === width &&
      words[tag + 4] === 3 && words[tag + 5] === rule && words[tag + 7] === (rule === 35 ? 0 : 36);
  };
  const header = table.rows[1];
  if (!isMargin(table.rows[0]) || !isGridRow(header) || header[1].text.trim() ||
      !header.slice(2, 14).every((cell, i) => cell.text.trim() === monthLabels[i])) return;
  for (let i = 0; i < table.rows.length; i++) {
    const row = table.rows[i];
    const rule = i === 0 ? 38 : i === table.rows.length - 1 ? 37 : row.length === 2 ? 39 : 35;
    if (!ruleAt(i, rule) || (row.length === 2 ? !isMargin(row) : !isGridRow(row))) return;
    if (row.length === 15 && (row[0].text.trim() || row[14].text.trim())) return;
  }
  const firstEnd = table.boundaries[2];
  const groups = [table.rows.slice(3, firstEnd), table.rows.slice(firstEnd, table.rows.length)];
  const body = groups.map(group => {
    if (group.length < 2 || !isMargin(group.at(-1)!)) return;
    const rows = group.slice(0, -1);
    if (!rows.length || !rows.every(isGridRow)) return;
    const label = rows.map(row => row[1].text.trim()).filter(Boolean).join('');
    if (!label) return;
    return [escapeTableCell(label), ...monthLabels.map((_, i) =>
      escapeTableCell(rows.map(row => row[i + 2].text.trim()).filter(Boolean).join('\n')))];
  });
  if (body.some(row => row === undefined)) return;
  const grid = [['', ...monthLabels], ...body as string[][]];
  return { end: table.end, markdown: renderMarkdownTable(grid, 13), recovered: false };
}

// Two pairs of entry columns share a parent heading. A blank margin is the
// only cell on the top, divider and bottom lines of these inset forms.
function readPairedDayGrid(words: number[], start: number, top: number): RuledTableResult | undefined {
  if (words[top + 1] !== 53 || words[top + 5] !== 38 || words[top + 7] !== 36) return;
  const table = readRuledRows(words, start, true);
  if (!table || table.rows.length < 8) return;
  const bottom = table.rows.findIndex((row, i) => i > 5 && row.length === 1);
  if (bottom < 7 || table.boundaries.some(n => n <= bottom) ||
      (table.firstRecoveredRow !== undefined && table.firstRecoveredRow <= bottom)) return;
  const width = words[top + 2];
  const lines: RuledCell[][] = [];
  const headerSizes = [53, 35, 35, 35, 43, 69];
  for (let i = 0; i <= bottom; i++) {
    const offset = table.rowStarts[i];
    const tag = spacedGridGeometry(words, offset);
    const [margin, ...cells] = table.rows[i];
    const rule = i === 0 ? 38 : i === 5 ? 39 : i === bottom ? 37 : 35;
    const length = headerSizes[i] ?? (i === bottom ? 69 : 43);
    if (tag === undefined || words[tag + 1] !== length || words[tag + 2] !== width ||
        words[tag + 4] !== 3 || words[tag + 5] !== rule || words[tag + 7] !== (rule === 35 ? 0 : 36) ||
        margin.left !== 0 || margin.right !== 2 || margin.text.trim()) return;
    if (rule === 35) lines.push(cells);
    else if (cells.length || words[tag + length - 2] !== rule - 4) return;
  }
  const [spacer, first, second, last, ...body] = lines;
  const spans = body[0];
  if (spans.length !== 9 || spans[0].left !== 6 || spans[8].right !== width - 4) return;
  const aligned = (row: RuledCell[], expected: RuledCell[]) => row.length === expected.length &&
    row.every((cell, i) => cell.left === expected[i].left && cell.right === expected[i].right);
  const merged = (i: number) => ({ ...spans[i], right: spans[i + 1].right });
  const groups = [...spans.slice(0, 5), merged(5), merged(7)];
  // The leading spacer omits the fourth field and ends before the last group.
  if (!aligned(spacer, [spans[0], spans[1], spans[2], spans[4], groups[5]]) || spacer.some(cell => cell.text.trim()) ||
      !aligned(first, groups) || !aligned(second, groups) || !aligned(last, spans) ||
      !body.every(row => aligned(row, spans)) ||
      last.slice(0, 5).some((cell, i) => i !== 3 && cell.text.trim())) return;
  const labels = first.map((cell, i) => escapeTableCell(cell.text.trim() + second[i].text.trim() +
    (i === 3 ? last[i].text.trim() : '')));
  const children = last.slice(5).map(cell => escapeTableCell(cell.text.trim()));
  if (labels.some(label => !label) || children.some(label => !label)) return;
  const grid = [[...labels.slice(0, 5), labels[5], '←M←', labels[6], '←M←'],
    [...Array(5).fill('↑M↑'), ...children]];
  for (const row of body) grid.push(row.map(cell => escapeTableCell(cell.text.trim())));
  return { end: table.rowStarts[bottom + 1] ?? table.end, markdown: renderMarkdownTable(grid, 9), recovered: false };
}

// Parcel forms group two pairs of body columns in the first tier. One
// horizontal rule encloses all the writing lines below the second tier.
function renderParcelGrid(heading: RuledCell[][], body: RuledCell[][], end: number, unit?: string): RuledTableResult | undefined {
  const [upper, middle, lower, last] = heading;
  const spans = body[0];
  const columns = spans.map((_, i) => i);
  const aligns = (line: RuledCell[], layout: number[]) => line.length === layout.length &&
    line.every((cell, i) => cell.left === spans[layout[i]].left && cell.right === spans[layout[i]].right);
  const blank = (cell: RuledCell) => !cell.text.trim();
  if (!aligns(last, columns) || !aligns(lower, [0, 3, 4, 5, 6, 7]) ||
      !blank(lower[0]) || !blank(lower[1]) || !blank(last[0]) || !blank(last[3])) return;
  const groups = [spans[0], { ...spans[1], right: spans[2].right }, ...spans.slice(3, 6),
    { ...spans[6], right: spans[7].right }];
  if (![upper, middle].every(line => line.length === groups.length &&
      line.every((cell, i) => cell.left === groups[i].left && cell.right === groups[i].right)) ||
      upper.slice(0, 3).some(cell => !blank(cell))) return;
  const title = upper.map((cell, i) => escapeTableCell(cell.text.trim() + middle[i].text.trim()));
  // The lower line omits both subcolumns of the first group.
  const children = lower.slice(2).map((cell, i) => escapeTableCell(cell.text.trim() + last[i + 4].text.trim()));
  const grid = [
    [title[0], title[1], '←M←', title[2], title[3], title[4], title[5], '←M←'],
    ['↑M↑', escapeTableCell(last[1].text.trim()), escapeTableCell(last[2].text.trim()), '↑M↑',
      ...children],
  ];
  if (grid.some(row => row.some(cell => !cell))) return;
  const values = columns.map(i => body.map(row => row[i].text.trim()).filter(Boolean));
  if (unit && children[0] === '10a当たりの額' && title[3] === '対価、賃料等の額（円）') {
    values[4].push(unit);
  }
  grid.push(values.map(value => escapeTableCell(value.join('\n'))));
  return { end, markdown: renderMarkdownTable(grid, columns.length), recovered: false };
}

// A grouped heading can wrap over several physical lines. Match each span
// to the body grid before joining fragments vertically or adding merge marks.
function readGroupedEntryGrid(
  words: number[], start: number, top: number, options?: RuledTableOptions,
): RuledTableResult | undefined {
  const size = words[top + 1];
  if ((size !== 53 && size !== 47 && size !== 35) || words[top + 5] !== 38 || words[top + 7] !== 36 ||
      !isEmptyRuledBoundary(words, start + words[start + 2])) return;
  const table = readRuledRows(words, start, true, Infinity, options?.hasObjectOutput);
  if (!table || table.firstRecoveredRow !== undefined) return;
  const [split, bottom] = table.boundaries;
  const wide = size === 53;
  const parcel = size === 35;
  const count = wide ? 11 : (parcel ? 8 : 6);
  if (split !== (wide ? 7 : 4) || split >= table.rows.length) return;
  const body = table.rows.slice(split);
  const spans = body[0];
  const width = words[top + 2];
  if (spans.length !== count || spans[0].left !== 4 || spans.at(-1)!.right !== width - 4 ||
      !body.every(row => row.length === count && row.every((cell, i) =>
        cell.left === spans[i].left && cell.right === spans[i].right))) return;
  // A separator paragraph ends with a 12-word empty cell and a line terminator.
  function ruleBefore(next: number, style: number): boolean {
    const cell = next - 13;
    const offset = cell - words[cell - 4];
    const compact = parcel && style === 37;
    const tag = compact ? offset + 9 : spacedGridGeometry(words, offset);
    return tag !== undefined && (compact ? isCompactEntry(words, offset) : isRuledParagraph(words, offset)) &&
      offset + words[offset + 2] === cell &&
      isEmptyRuledBoundary(words, cell) && words[cell + 12] === 14 && words[tag + 2] === width &&
      words[tag + 4] === 1 && words[tag + 5] === style && words[tag + 7] === 36;
  }
  if (!ruleBefore(table.rowStarts[split], 39)) return;
  if (wide || parcel) {
    if (bottom !== table.rows.length || table.boundaries.length !== 2 || !ruleBefore(table.end, 37)) return;
  } else if (table.boundaries.length !== 1) return;
  for (const [i, offset] of table.rowStarts.entries()) {
    const tag = i < split ? spacedGridGeometry(words, offset) : offset + 9;
    const closing = !wide && !parcel && i === table.rows.length - 1;
    if (tag === undefined || words[tag + 2] !== width || words[tag + 4] !== 1 ||
        (i >= split && !isCompactEntry(words, offset)) ||
        words[tag + 5] !== (closing ? 43 : 35) || words[tag + 7] !== (closing ? 8 : 0)) return;
  }
  const heading = table.rows.slice(0, split);
  if (parcel) {
    const units = [...(options?.parcelUnits ?? [])]
      .filter(([offset]) => offset > table.rowStarts[split - 1] && offset < table.end);
    return renderParcelGrid(heading, body, table.end, units.length === 1 ? units[0][1] : undefined);
  }
  const fits = (row: RuledCell[], ranges: number[][]) => row.length === ranges.length &&
    row.every((cell, i) => cell.left === spans[ranges[i][0]].left && cell.right === spans[ranges[i].at(-1)!].right);
  const columns = (n: number) => Array.from({ length: n }, (_, i) => [i]);
  const topSpans = [[0], [1], [2, 3], [4, 5]];
  if (wide) topSpans.push([6, 10]);
  if (!fits(heading[0], topSpans) || heading[0].slice(0, 3).some(cell => cell.text.trim()) ||
      !fits(heading[1], columns(3))) return;
  const join = (lines: RuledCell[][], i: number) => escapeTableCell(lines.map(row => row[i].text.trim()).join(''));
  const upper = heading[0].slice(3).map(cell => escapeTableCell(cell.text.trim()));
  const grid: string[][] = [];
  if (wide) {
    const middle = [...columns(6), [6, 7], [8, 9], [10]];
    if (!heading[1].every(cell => !cell.text.trim()) || !heading.slice(2, 4).every(row => fits(row, middle)) ||
        !fits(heading[4], [...columns(6), [10]]) || !heading.slice(5).every(row => fits(row, columns(count)) &&
          [...row.slice(0, 6), row[10]].every(cell => !cell.text.trim()))) return;
    const labels = columns(6).map((_, i) => join(heading.slice(2, 5), i));
    const sub = [6, 7, 8, 9].map(i => join(heading.slice(5), i));
    grid.push([...labels.slice(0, 4), upper[0], '←M←', upper[1], ...Array(4).fill('←M←')],
      [...Array(4).fill('↑M↑'), ...labels.slice(4), join(heading.slice(2, 4), 6), '←M←',
        join(heading.slice(2, 4), 7), '←M←', join(heading.slice(2, 4), 8) + escapeTableCell(heading[4][6].text.trim())],
      [...Array(6).fill('↑M↑'), ...sub, '↑M↑']);
  } else {
    if (!heading.slice(2).every(row => fits(row, columns(count)))) return;
    grid.push([...columns(3).map((_, i) => join(heading.slice(1), i)), join(heading.slice(2), 3),
      upper[0], '←M←'], [...Array(4).fill('↑M↑'), join(heading.slice(2), 4), join(heading.slice(2), 5)]);
  }
  if (grid.some(row => row.some(cell => !cell))) return;
  for (const row of body) grid.push(row.map(cell => escapeTableCell(cell.text.trim())));
  return { end: table.end, markdown: renderMarkdownTable(grid, count), recovered: false };
}

// The first column spans both heading lines. The empty span on the right
// belongs to the page margin, including on the rules between data rows.
function readPairedTotals(words: number[], start: number): RuledTableResult | undefined {
  const tag = extendedGeometryOffset(words, start);
  if (words[tag + 1] !== 19 || words[tag + 5] !== 22 || words[tag + 7] !== 20 ||
      words[tag + 17] !== 18 || words[tag + 4] !== 0) return;
  const table = readRuledRows(words, start, true, 11);
  if (!table || table.rows.length !== 11 || table.firstRecoveredRow !== undefined) return;
  const [edge, groups, split, labels] = table.rows;
  const margin = edge[0];
  const same = (a: RuledCell, b: RuledCell) => a.left === b.left && a.right === b.right;
  if (edge.length !== 1 || groups.length !== 4 || split.length !== 2 || labels.length !== 6 ||
      margin.right !== words[tag + 2] || margin.right - margin.left !== words[tag + 20] + 1 ||
      !same(groups[0], labels[0]) || !same(split[0], labels[0]) || groups[0].text.trim() ||
      split[0].text.trim() || labels[0].text.trim() || groups[1].left !== labels[1].left ||
      groups[1].right !== labels[2].right || groups[2].left !== labels[3].left ||
      groups[2].right !== labels[4].right || labels[4].right + 2 !== margin.left) return;
  const styles = [22, 19, 19, 19, 23, 19, 23, 19, 23, 19, 21];
  for (const [index, row] of table.rows.entries()) {
    const p = extendedGeometryOffset(words, table.rowStarts[index]);
    const style = styles[index];
    if (!same(row.at(-1)!, margin) || row.at(-1)!.text.trim() || words[p + 2] !== margin.right ||
        words[p + 5] !== style || words[p + 7] !== (style === 19 ? 0 : 20) ||
        words[p + 1] !== (index < 2 ? 19 : 27) || words[p + words[p + 1] + 1] !== words[tag + 20]) return;
    if (index >= 4 && (index % 2 === 0 ? row.length !== 1 :
        row.length !== labels.length || !row.every((cell, i) => same(cell, labels[i])))) return;
  }
  const text = (cell: RuledCell) => escapeTableCell(cell.text.trim());
  const grid = [['', text(groups[1]), '←M←', text(groups[2]), '←M←'],
    ['↑M↑', ...labels.slice(1, 5).map(text)]];
  if (grid.some(row => row.slice(1).some(cell => !cell))) return;
  for (const i of [5, 7, 9]) grid.push(table.rows[i].slice(0, 5).map(text));
  return { end: table.end, markdown: renderMarkdownTable(grid, 5), recovered: false };
}

export function readRuledTable(words: number[], start: number, options?: RuledTableOptions): RuledTableResult | undefined {
  const driving = readDriverRecordGrids(words, start);
  if (driving) return driving;
  const appointment = readDriverAppointmentGrids(words, start);
  if (appointment) return appointment;
  const workers = readFarmWorkerGrid(words, start);
  if (workers) return workers;
  const nonAgricultural = readNonAgriculturalMembersGrid(words, start);
  if (nonAgricultural) return nonAgricultural;
  const business = readBusinessTypeGrid(words, start) ?? readAnnualSalesGrid(words, start);
  if (business) return business;
  const staff = readStaffAnnualDaysGrid(words, start);
  if (staff) return staff;
  const cover = readStorageCoverProse(words, start);
  if (cover) return cover;
  const storage = readStorageFacilityGrid(words, start);
  if (storage) return storage;
  const compliance = readTechnicalComplianceGrid(words, start);
  if (compliance) return compliance;
  const distances = readDistanceGrid(words, start);
  if (distances) return distances;
  const equipment = readEquipmentCapacityGrid(words, start);
  if (equipment) return equipment;
  const capacity = readCapacityChangeGrid(words, start);
  if (capacity) return capacity;
  const checklist = readSubmissionChecklist(words, start);
  if (checklist) return checklist;
  const applicant = readApplicantBlocks(words, start);
  if (applicant) return applicant;
  const gasDisqualification = readGasDisqualificationBlock(words, start);
  if (gasDisqualification) return gasDisqualification;
  const accidentNotice = readAccidentNoticeForm(words, start);
  if (accidentNotice) return accidentNotice;
  const gasForm = readGasForm(words, start);
  if (gasForm) return gasForm;
  const organizationChart = readGasOrganizationChart(words, start);
  if (organizationChart) return organizationChart;
  const towerVesselEquipmentList = readTowerVesselEquipmentList(words, start);
  if (towerVesselEquipmentList) return towerVesselEquipmentList;
  const containerDocuments = readContainerInspectionRequiredDocuments(words, start);
  if (containerDocuments) return containerDocuments;
  const containerOffice = readContainerInspectionOfficeForm(words, start);
  if (containerOffice) return containerOffice;
  const voteTotals = readVoteTotals(words, start);
  if (voteTotals) return voteTotals;
  const officerGrid = readOfficerStatusGrid(words, start);
  if (officerGrid) return officerGrid;
  const memberGrid = readAgriculturalMemberGrid(words, start);
  if (memberGrid) return memberGrid;
  const relatedGrid = readRelatedBusinessGrid(words, start);
  if (relatedGrid) return relatedGrid;
  // Compact entry lines belong to their form heading. Starting a generic
  // table here would render a detached grid below an unrecognized heading.
  const geometry = extendedGeometryOffset(words, start);
  if (geometry === start + 9 && words[start + 7] === 102 &&
      ((words[geometry + 4] === 1 && [19, 35].includes(words[geometry + 1])) ||
        (words[geometry + 4] === 3 && [33, 35, 37].includes(words[geometry + 1])))) return;
  const spaced = spacedGridGeometry(words, start);
  if (spaced !== undefined) {
    if (words[spaced + 4] === 0) return readBlankWritingBox(words, start);
    if (words[spaced + 4] === 3) return words[spaced + 1] === 59
      ? readMonthlyPeriodGrid(words, start, spaced) : readPairedDayGrid(words, start, spaced);
    if (words[spaced + 4] === 1 && words[spaced + 1] === 31) return readStackedEntryGrid(words, start, spaced);
    if (words[spaced + 4] === 1) {
      return readGroupedEntryGrid(words, start, spaced, options) ?? readSpacedGrid(words, start);
    }
    return words[spaced + 1] === 15 ? readPairedFields(words, start, options) : readMarginBands(words, start);
  }
  const totals = readPairedTotals(words, start);
  if (totals) return totals;
  const specialForm = readParallelPartyFields(words, start, options) ?? readRightInsetFieldBox(words, start, options) ??
    readSplitGridHeading(words, start, options);
  if (specialForm) return specialForm;
  const prefixed = words[start + 4] === 2 && words[start + 5] === 3 && words[start + 7] === 76;
  if (prefixed) return readPrefixedTwoColumnForm(words, start) ??
    readPrefixedFormWithoutMargin(words, start) ?? readPrefixedGrid(words, start);
  const identity = readInsetIdentityFields(words, start);
  if (identity) return identity;
  const labelGrid = readGridBesideLabel(words, start, options);
  if (labelGrid) return labelGrid;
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
  const stacked = readStackedAreaForm(words, start);
  if (stacked) return stacked;
  const blankBox = readBlankWritingBox(words, start);
  if (blankBox) return blankBox;
  const labelBox = readInsetLabelBox(words, start);
  if (labelBox) return labelBox;
  const wrapped = readWrappedColumnGrid(words, start);
  if (wrapped) return wrapped;
  const writingArea = readInsetWritingArea(words, start);
  if (writingArea) return writingArea;
  // Inset form rows use the same spans when the continuation flag changes.
  const tag = extendedGeometryOffset(words, start);
  const firstCell = start + words[start + 2];
  const inset = isExtendedRuledParagraph(words, start, words[start + 2]) &&
    words[tag + 1] === 17 && words[tag + 4] === 6 && words[tag + 5] === 22 &&
    isRuledCell(words, firstCell) && words[firstCell + 4] === 0 &&
    words[firstCell + 5] === 6 &&
    (words[firstCell + 12] === 14 || (words[firstCell + 12] === 10 && words[firstCell + 13] === 14));
  const table = readRuledRows(words, start, inset);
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
  if (!mergedBands) rows = normalizeGasQualificationMatrix(rows, gridBoundaries) ?? rows;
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
