import { escapeMarkdownText } from './markdown-text.js';
import CFB from 'cfb';
import { frameRecords } from './frames.js';
import { findOnlyEmbeddedReference } from './embedded-reference.js';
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
    if (record.readUInt16BE(8) !== 2 || record.length < 42) continue;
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

function extractBoxTexts(file: ReturnType<typeof CFB.read>): string[] {
  const entry = CFB.find(file, '/LayoutBoxText');
  if (!entry?.content) return [];
  return unpack(Buffer.from(entry.content)).map(part => {
    if (!part || !signature(part, 'TextV.01')) return '';
    return renderPlainText(textUnits([part])).trim();
  });
}

// Only recognize a complete grid of non-overlapping boxes inside one empty frame.
function renderBoxGrid(texts: string[], frames: TextFrame[]): { markdown: string; fillsFrame: boolean } | undefined {
  if (texts.length < 3 || texts.length !== frames.length || texts[0] !== '') return;
  const parent = frames[0];
  const cells = frames.slice(1).map((frame, index) => ({ ...frame, text: texts[index + 1] }));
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

export function renderTextBoxes(
  file: ReturnType<typeof CFB.read>,
  words: number[],
  warnings: string[],
): { appended: string; table?: { offset: number; markdown: string } } {
  try {
    const boxes = extractBoxTexts(file);
    if (!boxes.some(Boolean)) return { appended: '' };

    const frames = readTextFrames(file);
    const grid = renderBoxGrid(boxes, frames);
    if (!grid) {
      const appended = '\n' + boxes.filter(Boolean).map(escapeMarkdownText).join('\n\n') + '\n';
      warnings.push('Text boxes are appended in storage order; their original position and table structure are not preserved.');
      return { appended };
    }

    if (!grid.fillsFrame) {
      warnings.push('The text box grid does not cover the frame; check the outer rows and columns.');
    }
    if (!frames.every((frame, index) => frame.index === index)) {
      warnings.push('Text box frame order is uncertain; check the assignment of text to cells.');
    }
    const offset = findOnlyEmbeddedReference(words);
    const inlineOffset = offset !== undefined && words[offset + 8] === 0 && words[offset + 9] === 0 &&
      !CFB.find(file, '/EmbedItems/EmbeddingInfo') ? offset : undefined;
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
