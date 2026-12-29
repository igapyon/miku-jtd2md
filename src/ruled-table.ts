import { escapeTableCell, renderMarkdownTable } from './markdown-table.js';

export function isRuledParagraph(words: number[], offset: number): boolean {
  const length = words[offset+2];
  return words[offset] === 0x1c && words[offset+1] === 0x10 && length >= 17 &&
    words[offset+5] === 1 && words[offset+7] === 2 && words[offset+8] === 3 &&
    words[offset+12] === 0x8f && words[offset+length-1] === 0x1f;
}

interface RuledCell {
  left: number;
  right: number;
  text: string;
}

function readRuledRows(words: number[], start: number): { end: number; rows: RuledCell[][] } | undefined {
  const rows: RuledCell[][] = [];
  let cursor = start;
  while (isRuledParagraph(words, cursor)) {
    let p = cursor + words[cursor + 2];
    const cells: RuledCell[] = [];
    while (words[p] === 0x1c && words[p + 1] === 0x30 && words[p + 2] === 12 &&
           words[p + 6] === 0xff && words[p + 11] === 0x1f) {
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
      if (previous && left !== previous.right + 2) return;
      cells.push({ left, right, text });
    }
    if (!cells.length || words[p] !== 14) break;
    rows.push(cells);
    cursor = p + 1;
  }
  return { end: cursor, rows };
}

function reconstructGrid(rows: RuledCell[][]): { grid: string[][]; columnCount: number } | undefined {
  if (rows.length < 2) return;
  const starts = [...new Set(rows.flatMap(row => row.map(cell => cell.left)))].sort((a, b) => a - b);
  const end = rows[0].at(-1)!.right;
  if (starts.length < 2 || starts.length > 64 ||
      rows.some(row => row[0].left !== starts[0] || row.at(-1)!.right !== end)) return;
  const grid: string[][] = [];
  for (const row of rows) {
    const columns: string[] = [];
    for (const cell of row) {
      if (starts[columns.length] !== cell.left) return;
      const text = cell.text.replace(/^\n+|\n+$/g, '').replace(/\n+/g, ' ');
      columns.push(escapeTableCell(text));
      while (starts[columns.length] < cell.right) columns.push('←M←');
      if (cell.right !== (starts[columns.length] === undefined ? end : starts[columns.length] - 2)) return;
    }
    grid.push(columns);
  }
  return { grid, columnCount: starts.length };
}

export function readRuledTable(words: number[], start: number): { end: number; markdown: string } | undefined {
  const table = readRuledRows(words, start);
  if (!table) return;
  const reconstructed = reconstructGrid(table.rows);
  if (!reconstructed) return;
  return {
    end: table.end,
    markdown: renderMarkdownTable(reconstructed.grid, reconstructed.columnCount),
  };
}
