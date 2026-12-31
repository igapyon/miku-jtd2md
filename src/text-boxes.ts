import { escapeMarkdownText } from './markdown-text.js';
import CFB from 'cfb';
import { frameRecords } from './frames.js';
import { findOnlyEmbeddedReference, isEmbeddedReference } from './embedded-reference.js';
import { renderPlainText } from './markdown-renderer.js';
import { escapeTableCell, renderMarkdownTable } from './markdown-table.js';
import { signature, textUnits, unpack } from './text-stream.js';

interface TextFrame {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

function readTextFrames(file: ReturnType<typeof CFB.read>): TextFrame[] {
  const frames: TextFrame[] = [];
  for (const record of frameRecords(file)) {
    if (record.length < 42 || record.readUInt16BE(8) !== 2) continue;
    frames.push({
      index: record.readUInt32BE(4),
      x: record.readInt32BE(26),
      y: record.readInt32BE(30),
      width: record.readUInt32BE(34),
      height: record.readUInt32BE(38),
    });
  }
  return frames;
}

function extractBoxTexts(file: ReturnType<typeof CFB.read>): {
  boxes: string[]; sparse: boolean; parentReferencesChildren: boolean;
} {
  const entry = CFB.find(file, '/LayoutBoxText');
  if (!entry?.content) return { boxes: [], sparse: false, parentReferencesChildren: false };
  const parts = unpack(Buffer.from(entry.content), { sparseIds: true });
  const sparse = parts.filter(Boolean).length !== parts.length;
  let parentReferencesChildren = false;
  const boxes = Array.from(parts, (part, index) => {
    if (!part || !signature(part, 'TextV.01')) return '';
    const words = textUnits([part]);
    if (index === 0 && !sparse && parts.length >= 3) {
      parentReferencesChildren = referencesEveryChild(words, parts.length);
    }
    return renderPlainText(words).trim();
  });
  return { boxes, sparse, parentReferencesChildren };
}

function referencesEveryChild(words: number[], partCount: number): boolean {
  const children = new Set<number>();
  for (let offset = 0; offset < words.length; offset++) {
    if (!isEmbeddedReference(words, offset)) continue;
    const id = words[offset + 8] + words[offset + 9] * 65536;
    if (id === 0 || id >= partCount || children.has(id)) return false;
    children.add(id);
  }
  return children.size === partCount - 1;
}

// The caller verifies that frame IDs match the text part IDs one-to-one.
// Only recognize a complete grid of non-overlapping boxes inside one empty frame.
function renderBoxGrid(texts: string[], frames: TextFrame[]): { markdown: string; fillsFrame: boolean } | undefined {
  if (texts.length < 3 || texts.length !== frames.length || texts[0] !== '') return;
  const parent = frames.find(frame => frame.index === 0)!;
  const cells = frames.filter(frame => frame.index !== 0)
    .map(frame => ({ ...frame, text: texts[frame.index] }));
  if (cells.some(cell => !cell.width || !cell.height || cell.x < 0 || cell.y < 0 ||
      cell.x + cell.width > parent.width || cell.y + cell.height > parent.height)) return;
  const xs = [...new Set(cells.flatMap(cell => [cell.x, cell.x + cell.width]))].sort((a, b) => a - b);
  const ys = [...new Set(cells.flatMap(cell => [cell.y, cell.y + cell.height]))].sort((a, b) => a - b);
  if (xs.length < 3 || ys.length < 3 || xs.length > 65 || ys.length > 65) return;
  const rows = Array.from({ length: ys.length - 1 }, () => Array<string | undefined>(xs.length - 1));
  for (const cell of cells) {
    const x = xs.indexOf(cell.x), y = ys.indexOf(cell.y);
    const width = xs.indexOf(cell.x + cell.width) - x;
    const height = ys.indexOf(cell.y + cell.height) - y;
    for (let row = y; row < y + height; row++) {
      for (let column = x; column < x + width; column++) {
        if (rows[row][column] !== undefined) return;
        // Match miku-docx2md's merge markers, including rectangular spans.
        if (column > x) rows[row][column] = '←M←';
        else if (row > y) rows[row][column] = '↑M↑';
        else rows[row][column] = escapeTableCell(cell.text);
      }
    }
  }
  if (rows.some(row => row.includes(undefined))) return;
  const fillsFrame = xs[0] === 0 && ys[0] === 0 &&
    xs.at(-1) === parent.width && ys.at(-1) === parent.height;
  return { markdown: renderMarkdownTable(rows, rows[0].length) + '\n', fillsFrame };
}

function locateReferencedBoxes(
  boxes: string[], frames: TextFrame[], words: number[],
): Map<number, string> | undefined {
  const frameIds = new Set(frames.map(frame => frame.index));
  if (frameIds.size !== frames.length) return;
  const offsets = new Map<number, number>();
  for (let offset = 0; offset < words.length; offset++) {
    if (!isEmbeddedReference(words, offset)) continue;
    const id = words[offset + 8] + words[offset + 9] * 65536;
    if (!boxes[id]) continue;
    if (offsets.has(id) || !frameIds.has(id)) return;
    offsets.set(id, offset);
  }

  const located = new Map<number, string>();
  for (const [id, text] of boxes.entries()) {
    if (!text) continue;
    const offset = offsets.get(id);
    if (offset === undefined) return;
    located.set(offset, escapeMarkdownText(text));
  }
  return located;
}

export function renderTextBoxes(
  file: ReturnType<typeof CFB.read>,
  words: number[],
  warnings: string[],
): { appended: string; table?: { offset: number; markdown: string }; located?: Map<number, string> } {
  try {
    const { boxes, sparse, parentReferencesChildren } = extractBoxTexts(file);
    if (!boxes.some(Boolean)) return { appended: '' };

    const frames = readTextFrames(file);
    const matchingIds = frames.length === boxes.length &&
      frames.every(frame => frame.index < boxes.length) &&
      new Set(frames.map(frame => frame.index)).size === frames.length;
    const hasEmbeddedItems = !!CFB.find(file, '/EmbedItems/EmbeddingInfo');
    if ((sparse || matchingIds) && !hasEmbeddedItems) {
      const located = locateReferencedBoxes(boxes, frames, words);
      if (located) return { appended: '', located };
    }
    const grid = matchingIds && parentReferencesChildren ? renderBoxGrid(boxes, frames) : undefined;
    if (!grid) {
      const appended = '\n' + boxes.filter(Boolean).map(escapeMarkdownText).join('\n\n') + '\n';
      warnings.push('Text boxes are appended in part ID order; their original position and table structure are not preserved.');
      if (!sparse && !matchingIds) {
        warnings.push('Text box frame IDs do not match text part IDs; the texts could not be assigned to cells.');
      }
      return { appended };
    }

    if (!grid.fillsFrame) {
      warnings.push('The text box grid does not cover the frame; check the outer rows and columns.');
    }
    const offset = findOnlyEmbeddedReference(words);
    const inlineOffset = offset !== undefined && words[offset + 8] === 0 && words[offset + 9] === 0 &&
      !hasEmbeddedItems ? offset : undefined;
    if (inlineOffset === undefined) {
      warnings.push('A text box table was appended at the end because its body reference could not be identified.');
      return { appended: '\n' + grid.markdown };
    }

    return { appended: '', table: { offset: inlineOffset, markdown: grid.markdown } };
  } catch {
    warnings.push('Text boxes could not be extracted and may be missing.');
    return { appended: '' };
  }
}
