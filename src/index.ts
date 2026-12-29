import CFB from 'cfb';

const MAX_INPUT = 64 * 1024 * 1024;
function u32(b: Buffer, p: number): number { if (p < 0 || p + 4 > b.length) throw new Error('Truncated JTD stream'); return b.readUInt32BE(p); }
function signature(b: Buffer, s: string): boolean { return b.subarray(0, 8).toString('ascii') === s; }
function unpack(b: Buffer): Buffer[] {
  if (!signature(b, 'SsmgV.01')) throw new Error('Unsupported DocumentText format');
  const count = u32(b, 8), size = u32(b, 12), blocks = u32(b, 16);
  if (size !== 256 || count > 65536 || blocks > Math.floor((b.length - 20) / size)) throw new Error('Invalid block store');
  let p = 20 + blocks * size;
  const parts: Buffer[] = [];
  for (let i = 0; i < count; i++) {
    const id = u32(b,p), len = u32(b,p+8), n = u32(b,p+12), n2 = u32(b,p+16); p += 20;
    if (id >= count || parts[id] || n !== n2 || n > blocks || len > n * size || p + n * 4 > b.length) throw new Error('Invalid block directory');
    const chunks: Buffer[] = [];
    for (let j=0; j<n; j++,p+=4) { const block = u32(b,p); if (block >= blocks) throw new Error('Invalid block reference'); chunks.push(b.subarray(20+block*size,20+(block+1)*size)); }
    parts[id] = Buffer.concat(chunks).subarray(0,len);
  }
  if (!parts[0]) throw new Error('Missing text stream');
  return parts;
}
function textUnits(parts: Buffer[]): number[] {
  const first = parts[0]; const words: number[] = [];
  function append(b: Buffer, start: number, count: number) { if (count > (b.length-start)/2) throw new Error('Truncated text'); for(let i=0;i<count;i++) words.push(b.readUInt16BE(start+i*2)); }
  if (signature(first,'TextV.01')) append(first,12,u32(first,8));
  else if (signature(first,'QLSTV.01')) { const count=u32(first,8); if (count > (first.length-12)/8) throw new Error('Invalid piece list'); for(let i=0;i<count;i++){const n=u32(first,12+i*8), id=u32(first,16+i*8); if (!parts[id]) throw new Error('Missing text piece'); append(parts[id],0,n);} }
  else throw new Error('Unsupported text format');
  return words;
}
function readCharacterStyles(parts: Buffer[], wordCount: number): number[] | undefined {
  const source = parts[0];
  if (signature(source, 'TextV.01')) return readPieceStyles(source, 12, wordCount);
  if (!signature(source, 'QLSTV.01')) return;
  const styles: number[] = [];
  const count = u32(source, 8);
  for (let i = 0; i < count; i++) {
    const size = u32(source, 12 + i * 8);
    const piece = parts[u32(source, 16 + i * 8)];
    const pieceStyles = readPieceStyles(piece, 0, size);
    if (!pieceStyles) return;
    for (const flags of pieceStyles) styles.push(flags);
  }
  return styles.length === wordCount ? styles : undefined;
}

function readPieceStyles(source: Buffer, textOffset: number, wordCount: number): number[] | undefined {
  let offset = textOffset + wordCount * 2;
  const styles: number[] = [];
  let flags = 0;
  while (offset < source.length && styles.length < wordCount) {
    const event = source[offset++];
    if (event === 0) {
      if (offset + 4 > source.length) return;
      const count = source.readUInt32BE(offset);
      offset += 4;
      if (count > wordCount - styles.length) return;
      for (let i = 0; i < count; i++) styles.push(flags);
    } else if (event === 0xfe) {
      while (offset < source.length && source[offset] !== 0xff) {
        if (offset + 2 > source.length) return;
        const id = source[offset++], length = source[offset++];
        if (offset + length > source.length) return;
        if (id === 20 && length === 4) flags = source.readUInt32BE(offset);
        offset += length;
      }
      if (offset + 2 > source.length || source[offset] !== 0xff || source[offset + 1] !== 0) return;
      offset += 2;
      styles.push(flags);
    } else return;
  }
  return styles.length === wordCount ? styles : undefined;
}

function styleTags(flags: number): string[] {
  if (!(flags & 0x80000000)) return [];
  const tags: string[] = [];
  const bold = (flags >>> 26) & 3;
  const italic = (flags >>> 28) & 3;
  if (bold === 1 || bold === 2) tags.push('strong');
  if (italic === 1 || italic === 2) tags.push('em');
  if (flags & 0x10) tags.push('ins');
  if (flags & 0x40) tags.push('del');
  return tags;
}

function isRuledParagraph(words: number[], offset: number): boolean {
  const length = words[offset+2];
  return words[offset] === 0x1c && words[offset+1] === 0x10 && length >= 17 &&
    words[offset+5] === 1 && words[offset+7] === 2 && words[offset+8] === 3 &&
    words[offset+12] === 0x8f && words[offset+length-1] === 0x1f;
}

function escapeTableCell(text: string): string {
  return text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/([\\|`*_\[\]~])/g, '\\$1').replace(/\n/g, '<br>');
}

function readRuledTable(words: number[], start: number): { end: number; markdown: string } | undefined {
  const rows: { left: number; right: number; text: string }[][] = [];
  let cursor = start;
  while (isRuledParagraph(words, cursor)) {
    let p = cursor + words[cursor + 2];
    const cells: typeof rows[number] = [];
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
  if (rows.length < 2) return;
  const starts = [...new Set(rows.flatMap(row => row.map(cell => cell.left)))].sort((a, b) => a - b);
  const end = rows[0].at(-1)!.right;
  if (starts.length < 2 || starts.length > 64 ||
      rows.some(row => row[0].left !== starts[0] || row.at(-1)!.right !== end)) return;
  const lines: string[] = [];
  for (const row of rows) {
    const columns: string[] = [];
    for (const cell of row) {
      if (starts[columns.length] !== cell.left) return;
      const text = cell.text.replace(/^\n+|\n+$/g, '').replace(/\n+/g, ' ');
      columns.push(escapeTableCell(text));
      while (starts[columns.length] < cell.right) columns.push('←M←');
      if (cell.right !== (starts[columns.length] === undefined ? end : starts[columns.length] - 2)) return;
    }
    lines.push(`| ${columns.join(' | ')} |`);
  }
  lines.splice(1, 0, `| ${starts.map(() => '---').join(' | ')} |`);
  return { end: cursor, markdown: lines.join('\n') };
}

function isEmbeddedReference(words: number[], i: number): boolean {
  return words[i] === 0x1c && words[i+1] === 0 && words[i+2] === 14 &&
    words[i+4] === 0x30 && words[i+5] === 0xffff && words[i+6] === 0x507 &&
    words[i+7] === 0x12 && words[i+13] === 0x1f;
}

function readRuby(words: number[], start: number): { html: string; end: number } | undefined {
  let cursor = start;
  const fields: string[] = [];
  for (const [kind, selector] of [[0, 3], [1, 0x82]]) {
    if (words[cursor] !== 0x1c || words[cursor+1] !== 1 || words[cursor+2] !== 7 ||
        words[cursor+4] !== kind || words[cursor+5] !== selector || words[cursor+6] !== 0x1d) return;
    let end = cursor + 7;
    let text = '';
    while (words[end] >= 0x20) text += String.fromCharCode(words[end++]);
    if (!text || words[end] !== 0x1e || words[end+1] !== 5 || words[end+4] !== 0x1f) return;
    fields.push(text.replace(/[&<>`*_~]/g, char => `&#${char.charCodeAt(0)};`));
    cursor = end + 5;
  }
  return { html: `<ruby>${fields[0]}<rt>${fields[1]}</rt></ruby>`, end: cursor };
}

function render(words: number[], escapeMarkdown = true, styles?: number[], imagePaths?: Map<number, string>, notes?: Map<number, string>, table?: { offset: number; markdown: string }): string {
  let out = '', hide = false;
  let prefix = '';
  let linkPending = false;
  const usedNotes = new Set<number>();
  let openTags: string[] = [];
  function closeStyles() { for (const tag of openTags.reverse()) out += `\u0003</${tag}>\u0004`; openTags = []; }
  for(let i=0;i<words.length;i++) {
    const c=words[i];
    if(c===0x1c) {
      const cls=words[i+1], len=words[i+2];
      if (cls === 0 && len === 13 && words[i+4] === 0x19 && words[i+6] === 0x107 &&
          words[i+7] === 0x51 && words[i+12] === 0x1f) {
        const id = words[i+8];
        const marker = i + len;
        if (notes?.has(id) && words.slice(marker, marker + 13).join(',') ===
            '28,1,7,0,0,1,29,8251,30,5,0,1,31') {
          closeStyles();
          usedNotes.add(id);
          out += `\u0005[^comment-${id + 1}]\u0006`;
          i = marker + 12;
          continue;
        }
      }
      if (table?.offset === i) {
        closeStyles();
        out += `\n\u0005${table.markdown.trimEnd().replaceAll('\n', '\u0007')}\u0006\n`;
      } else if (escapeMarkdown && isEmbeddedReference(words, i)) {
        const path = imagePaths?.get(words[i+8]);
        if (path) {
          closeStyles();
          out += `\u0005![](${path})\u0006`;
        }
      }
      if (escapeMarkdown && !hide && cls === 0 && len === 12 &&
          words[i+4] === 5 && words[i+6] === 0x205 && words[i+11] === 0x1f) {
        const ruby = readRuby(words, i + len);
        if (ruby) {
          if (prefix) { out += '\u0001' + prefix + '\u0002'; prefix = ''; }
          closeStyles();
          out += `\u0005${ruby.html}\u0006`;
          i = ruby.end - 1;
          continue;
        }
      }
      if (escapeMarkdown && cls === 0 && len === 12 && words[i+4] === 0x48 && words[i+6] === 0x325) linkPending = true;
      if (escapeMarkdown && linkPending && cls === 1 && len === 7 && words[i+4] === 0 && words[i+5] === 1) {
        const fields: string[] = [];
        let cursor = i;
        for (const type of [0, 1, 2]) {
          if (words[cursor] !== 0x1c || words[cursor+1] !== 1 || words[cursor+2] !== 7 || words[cursor+4] !== type) break;
          const end = words.indexOf(0x1e, cursor+7);
          if (end < 0 || words[end+1] !== 5 || words[end+4] !== 0x1f) break;
          const values = words.slice(cursor+7, end);
          if (values.some(value => value < 0x20)) break;
          fields.push(values.map(value => String.fromCharCode(value)).join(''));
          cursor = end + 5;
        }
        if (fields.length === 3) {
          const label = fields[0].replace(/([\\`*_\[\]<>])/g, '\\$1');
          const target = fields[1];
          if (prefix) { out += '\u0001' + prefix + '\u0002'; prefix = ''; }
          closeStyles();
          if (/^https?:\/\//i.test(target)) {
            const safe = encodeURI(target).replace(/[()]/g, c => c === '(' ? '%28' : '%29');
            out += `\u0005[${label}](${safe})\u0006`;
          } else {
            out += `\u0005${label}\u0006`;
          }
          i = cursor - 1;
          linkPending = false;
          continue;
        }
      }
      if(cls===1 && len===7 && words[i+6]===0x1d) { hide = words[i+4]===1; i+=6; continue; }
      if(!len || i+len>words.length || words[i+len-1]!==0x1f) throw new Error('Unsupported or malformed text record');
      if (escapeMarkdown && isRuledParagraph(words, i)) {
        const table = readRuledTable(words, i);
        if (table) {
          closeStyles();
          out += `\n\u0005${table.markdown.replaceAll('\n', '\u0007')}\u0006\n`;
          i = table.end - 1;
          continue;
        }
      }
      if (escapeMarkdown && cls === 0x10) {
        linkPending = false;
        let style = -1, listType = -1, level = 0;
        for (let p = i + 4; p + 1 < i + len - 4;) {
          const tag = words[p], count = words[p + 1];
          if (tag === 0xffff || p + 2 + count > i + len - 4) break;
          if (tag === 0 && count === 1) style = words[p + 2];
          if (tag === 0x50 && count === 2) level = words[p + 2];
          if (tag === 0xa3 && count === 2) listType = words[p + 2];
          p += 2 + count;
        }
        prefix = listType >= 0 && listType <= 2 && level > 0 && level <= 10
          ? '    '.repeat(level - 1) + (listType === 1 ? '1. ' : '- ')
          : style >= 1 && style <= 6 ? '#'.repeat(style) + ' ' : '';
      }
      i+=len-1; continue;
    }
    if(c===0x1e && words[i+1]===5 && words[i+4]===0x1f) {hide=false;i+=4;continue;}
    if(hide) continue;
    if (c === 10 || c === 14 || c === 12) {
      closeStyles();
      out += escapeMarkdown ? String.fromCharCode(c) : '\n';
      prefix = '';
    }
    else if(c===9) out+='\t';
    else if(c>=32) {
      if (prefix) { out += '\u0001' + prefix + '\u0002'; prefix = ''; }
      const nextTags = styles ? styleTags(styles[i] ?? 0) : [];
      if (nextTags.join() !== openTags.join()) {
        closeStyles();
        for (const tag of nextTags) out += `\u0003<${tag}>\u0004`;
        openTags = nextTags;
      }
      out+=String.fromCharCode(c);
    }
  }
  closeStyles();
  if (!escapeMarkdown) return out.replace(/\r/g, '').replace(/\n*$/, '') + '\n';
  // Escape Markdown control characters so source text is not accidentally interpreted as formatting.
  // Only paragraph ends separate Markdown blocks. Row and page breaks stay within a block.
  const lines = out.replace(/\r/g, '').split('\n');
  const result: string[] = [];
  let previousList = false;
  for (const line of lines) {
    const match = line.match(/^\u0001([^\u0002]*)\u0002/);
    const prefix = match?.[1] ?? '';
    const body = line.slice(match?.[0].length ?? 0).split(/[\f\u000e]/).map(segment => segment
      .split(/(\u0003<\/?(?:strong|em|ins|del)>\u0004|\u0005[^\u0006]*\u0006)/).map(part => /^[\u0003\u0005]/.test(part) ? part.slice(1, -1) : part.replace(/([\\`*_\[\]<>])/g, '\\$1')).join('')
      .replace(/^(\s*)(#{1,6}\s|>\s|[-+*]\s|\d+[.)]\s)/, '$1\\$2')).join('\n');
    const list = prefix.endsWith('- ') || prefix.endsWith('1. ');
    if (body.trim()) {
      if (result.length && !(previousList && list)) result.push('');
      result.push(prefix + body.replaceAll('<strong>', '**').replaceAll('</strong>', '**')
        .replaceAll('<em>', '*').replaceAll('</em>', '*')
        .replaceAll('<del>', '~~').replaceAll('</del>', '~~'));
      previousList = list;
    }
  }
  if (usedNotes.size) {
    result.push('', ...Array.from(usedNotes, id => `[^comment-${id + 1}]: ${notes!.get(id)}`));
  }
  return result.join('\n').replaceAll('\u0007', '\n') + '\n';
}
interface TextFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

function readTextFrames(file: ReturnType<typeof CFB.read>): TextFrame[] {
  const entry = CFB.find(file, '/Frame');
  if (!entry?.content) return [];
  const buffer = Buffer.from(entry.content);
  const frames: TextFrame[] = [];
  for (let offset = 8; offset + 4 <= buffer.length;) {
    const type = buffer.readUInt16BE(offset);
    const length = buffer.readUInt16BE(offset + 2);
    if (length === 0) break;
    if (offset + 4 + length > buffer.length) throw new Error('Truncated frame');
    if (type === 0x102 && length >= 38 && buffer.readUInt16BE(offset + 8) === 2) {
      frames.push({
        x: buffer.readInt32BE(offset + 26),
        y: buffer.readInt32BE(offset + 30),
        width: buffer.readUInt32BE(offset + 34),
        height: buffer.readUInt32BE(offset + 38),
      });
    }
    offset += 4 + length;
  }
  return frames;
}

function extractBoxTexts(file: ReturnType<typeof CFB.read>): string[] {
  const entry = CFB.find(file, '/LayoutBoxText');
  if (!entry?.content) return [];
  return unpack(Buffer.from(entry.content)).map(part => {
    if (!part || !signature(part, 'TextV.01')) return '';
    return render(textUnits([part]), false).trim();
  });
}

// Only recognize a complete grid of non-overlapping boxes inside one empty frame.
function renderBoxGrid(texts: string[], frames: TextFrame[]): string | undefined {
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
  const lines = rows.map(row => `| ${row.join(' | ')} |`);
  lines.splice(1, 0, `| ${rows[0].map(() => '---').join(' | ')} |`);
  return lines.join('\n') + '\n';
}
function readNotes(file: ReturnType<typeof CFB.read>): Map<number, string> {
  const notes = new Map<number, string>();
  const stream = CFB.find(file, '/Note')?.content;
  if (!stream) return notes;
  const bytes = Buffer.from(stream);
  if (bytes.length < 10 || u32(bytes, 0) !== 0x00020002) return notes;
  const count = bytes.readUInt16BE(8);
  let offset = 10;
  for (let index = 0; index < count && offset + 154 <= bytes.length; index++) {
    const id = bytes.readUInt16BE(offset);
    const end = offset + 6 + u32(bytes, offset + 2);
    const textStart = offset + 154;
    if (end < textStart || end > bytes.length) break;
    // The imported Note record stores UTF-16LE text after its fixed metadata.
    const units = u32(bytes, offset + 149);
    if (u32(bytes, offset + 141) === 0xe3 && u32(bytes, offset + 145) === 45 && units <= (end - textStart) / 2) {
      const text = bytes.toString('utf16le', textStart, textStart + units * 2)
        .replace(/\r\n?/g, '\n').trim()
        .replace(/[\u0000-\u0009\u000b-\u001f]/g, '')
        .replace(/[\\`*_\[\]<>]/g, '\\$&').replace(/\n/g, '\n    ');
      if (text) notes.set(id, text);
    }
    offset = end;
  }
  return notes;
}

export interface JtdImage { index: number; extension: string; data: Uint8Array; }

const IMAGE_FORMATS = [
  { extension: 'jpg', start: Buffer.from('ffd8ff', 'hex'), end: Buffer.from('ffd9', 'hex') },
  { extension: 'png', start: Buffer.from('89504e470d0a1a0a', 'hex'), end: Buffer.from('0000000049454e44ae426082', 'hex') },
];

function readEmbeddedImage(index: number, bytes: Buffer): JtdImage | undefined {
  for (const format of IMAGE_FORMATS) {
    const offset = bytes.indexOf(format.start, 4);
    if (offset === -1) continue;
    const length = bytes.readUInt32LE(offset - 4);
    if (length < format.start.length + format.end.length || length > bytes.length - offset) continue;
    const end = offset + length;
    if (!bytes.subarray(end - format.end.length, end).equals(format.end)) continue;
    return { index, extension: format.extension, data: bytes.subarray(offset, end) };
  }
}

export function convertJtd(input: Uint8Array, options?: { imagePath?: (image: JtdImage) => string }): { markdown: string; warnings: string[]; images: JtdImage[] } {
  if (input.byteLength > MAX_INPUT) throw new Error('Input exceeds 64 MiB limit');
  let file: ReturnType<typeof CFB.read>;
  try { file=CFB.read(Buffer.from(input),{type:'buffer'}); } catch { throw new Error('Invalid or unsupported compound file'); }
  const entry=CFB.find(file,'/DocumentText');
  if(!entry?.content) throw new Error('DocumentText stream not found; compressed or unsupported JTD');
  const parts = unpack(Buffer.from(entry.content));
  const words = textUnits(parts);
  const images: JtdImage[] = [];
  const imagePaths = new Map<number, string>();
  const warnings = ['Experimental extraction: formatting, tables, images and other elements may be missing.'];
  if (options?.imagePath) {
    const candidates = file.FullPaths.flatMap((path, position) => {
      const match = /^[^/]+\/EmbedItems\/Embedding ([1-9]\d*)\/Contents$/i.exec(path);
      const entry = file.FileIndex[position];
      const index = match ? Number(match[1]) - 1 : -1;
      return Number.isSafeInteger(index) && index >= 0 && entry?.type === 2 && entry.content
        ? [{ index, bytes: Buffer.from(entry.content) }] : [];
    }).sort((left, right) => left.index - right.index);
    for (const { index, bytes } of candidates) {
      const image = readEmbeddedImage(index, bytes);
      if (!image) {
        warnings.push(`Embedding ${index + 1} has an unsupported or incomplete image payload.`);
        continue;
      }
      images.push(image);
      imagePaths.set(index, options.imagePath(image));
    }
  }
  let appended = '';
  let table: { offset: number; markdown: string } | undefined;
  try {
    const boxes = extractBoxTexts(file);
    if (boxes.some(Boolean)) {
      const grid = renderBoxGrid(boxes, readTextFrames(file));
      if (grid) {
        const references = words.flatMap((_, i) => isEmbeddedReference(words, i) ? [i] : []);
        const offset = references[0];
        if (references.length === 1 && words[offset+8] === 0 && words[offset+9] === 0 &&
            !CFB.find(file, '/EmbedItems/EmbeddingInfo')) {
          table = { offset, markdown: grid };
        } else {
          appended = '\n' + grid;
        }
        warnings.push('A text box grid was rendered as a table based on geometry; check its position and structure.');
      } else {
        appended = '\n' + boxes.filter(Boolean).map(text => text.replace(/([\\`*_\[\]<>])/g, '\\$1')).join('\n\n') + '\n';
        warnings.push('Text boxes are appended in storage order; their original position and table structure are not preserved.');
      }
    }
  } catch {
    warnings.push('Text boxes could not be extracted and may be missing.');
  }
  const markdown = render(words, true, readCharacterStyles(parts, words.length), imagePaths, readNotes(file), table) + appended;
  return { markdown, warnings, images };
}
