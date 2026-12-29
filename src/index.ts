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
function render(words: number[], escapeMarkdown = true): string {
  let out = '', hide = false;
  for(let i=0;i<words.length;i++) {
    const c=words[i];
    if(c===0x1c) {
      const cls=words[i+1], len=words[i+2];
      if(cls===1 && len===7 && words[i+6]===0x1d) { hide = words[i+4]===1; i+=6; continue; }
      if(!len || i+len>words.length || words[i+len-1]!==0x1f) throw new Error('Unsupported or malformed text record');
      i+=len-1; continue;
    }
    if(c===0x1e && words[i+1]===5 && words[i+4]===0x1f) {hide=false;i+=4;continue;}
    if(hide) continue;
    if(c===10 || c===14 || c===12) out+='\n';
    else if(c===9) out+='\t';
    else if(c>=32) out+=String.fromCharCode(c);
  }
  if (!escapeMarkdown) return out.replace(/\r/g, '').replace(/\n*$/, '') + '\n';
  // Escape Markdown control characters so source text is not accidentally interpreted as formatting.
  return out.replace(/\r/g,'').split('\n').map(line=>line.replace(/([\\`*_\[\]<>])/g,'\\$1').replace(/^(\s*)(#{1,6}\s|>\s|[-+*]\s|\d+[.)]\s)/,'$1\\$2')).join('\n').replace(/\n*$/,'')+'\n';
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
        else rows[row][column] = cell.text
          .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
          .replace(/([\\|`*_\[\]~])/g, '\\$1').replace(/\n/g, '<br>');
      }
    }
  }
  if (rows.some(row => row.includes(undefined))) return;
  const lines = rows.map(row => `| ${row.join(' | ')} |`);
  lines.splice(1, 0, `| ${rows[0].map(() => '---').join(' | ')} |`);
  return lines.join('\n') + '\n';
}
export function convertJtd(input: Uint8Array): { markdown: string; warnings: string[] } {
  if (input.byteLength > MAX_INPUT) throw new Error('Input exceeds 64 MiB limit');
  let file: ReturnType<typeof CFB.read>;
  try { file=CFB.read(Buffer.from(input),{type:'buffer'}); } catch { throw new Error('Invalid or unsupported compound file'); }
  const entry=CFB.find(file,'/DocumentText');
  if(!entry?.content) throw new Error('DocumentText stream not found; compressed or unsupported JTD');
  let markdown = render(textUnits(unpack(Buffer.from(entry.content))));
  const warnings = ['Experimental extraction: formatting, tables, images and other elements may be missing.'];
  try {
    const boxes = extractBoxTexts(file);
    if (boxes.some(Boolean)) {
      const grid = renderBoxGrid(boxes, readTextFrames(file));
      if (grid) {
        markdown += '\n' + grid;
        warnings.push('A text box grid was rendered as a table based on geometry; check its position and structure.');
      } else {
        markdown += '\n' + boxes.filter(Boolean).map(text => text.replace(/([\\`*_\[\]<>])/g, '\\$1')).join('\n\n') + '\n';
        warnings.push('Text boxes are appended in storage order; their original position and table structure are not preserved.');
      }
    }
  } catch {
    warnings.push('Text boxes could not be extracted and may be missing.');
  }
  return { markdown, warnings };
}
