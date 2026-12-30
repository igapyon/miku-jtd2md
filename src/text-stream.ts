import { u32 } from './binary.js';

export function signature(b: Buffer, s: string): boolean { return b.subarray(0, 8).toString('ascii') === s; }
export function unpack(source: Buffer, { sparseIds = false } = {}): Buffer[] {
  if (!signature(source, 'SsmgV.01')) throw new Error('Unsupported DocumentText format');

  const headerSize = 20;
  const entrySize = 20;
  const partCount = u32(source, 8);
  const blockSize = u32(source, 12);
  const blockCount = u32(source, 16);
  if (blockSize !== 256 || partCount > 65536 ||
      blockCount > Math.floor((source.length - headerSize) / blockSize)) {
    throw new Error('Invalid block store');
  }

  let offset = headerSize + blockCount * blockSize;
  const parts: Buffer[] = [];
  const idLimit = sparseIds ? 65536 : partCount;
  for (let index = 0; index < partCount; index++) {
    const id = u32(source, offset);
    const byteLength = u32(source, offset + 8);
    const referenceCount = u32(source, offset + 12);
    const repeatedCount = u32(source, offset + 16);
    offset += entrySize;

    if (id >= idLimit || parts[id] || referenceCount !== repeatedCount ||
        referenceCount > blockCount || byteLength > referenceCount * blockSize ||
        offset + referenceCount * 4 > source.length) {
      throw new Error('Invalid block directory');
    }

    const chunks: Buffer[] = [];
    for (let reference = 0; reference < referenceCount; reference++, offset += 4) {
      const block = u32(source, offset);
      if (block >= blockCount) throw new Error('Invalid block reference');
      const start = headerSize + block * blockSize;
      chunks.push(source.subarray(start, start + blockSize));
    }
    parts[id] = Buffer.concat(chunks).subarray(0, byteLength);
  }
  if (!sparseIds && !parts[0]) throw new Error('Missing text stream');
  return parts;
}

function* readPieces(parts: Buffer[]) {
  const directory = parts[0];
  const count = u32(directory, 8);
  if (count > (directory.length - 12) / 8) throw new Error('Invalid piece list');
  for (let index = 0; index < count; index++) {
    const offset = 12 + index * 8;
    const wordCount = u32(directory, offset);
    const source = parts[u32(directory, offset + 4)];
    if (!source) throw new Error('Missing text piece');
    yield { source, wordCount };
  }
}

export function textUnits(parts: Buffer[]): number[] {
  const first = parts[0];
  const words: number[] = [];
  function append(source: Buffer, start: number, wordCount: number) {
    if (wordCount > (source.length - start) / 2) throw new Error('Truncated text');
    for (let index = 0; index < wordCount; index++) {
      words.push(source.readUInt16BE(start + index * 2));
    }
  }
  if (signature(first, 'TextV.01')) {
    append(first, 12, u32(first, 8));
  } else if (signature(first, 'QLSTV.01')) {
    for (const { source, wordCount } of readPieces(parts)) append(source, 0, wordCount);
  } else {
    throw new Error('Unsupported text format');
  }
  return words;
}

export function readCharacterStyles(parts: Buffer[], wordCount: number): number[] | undefined {
  const source = parts[0];
  if (signature(source, 'TextV.01')) return readPieceStyles(source, 12, wordCount);
  if (!signature(source, 'QLSTV.01')) return;
  const styles: number[] = [];
  for (const piece of readPieces(parts)) {
    const pieceStyles = readPieceStyles(piece.source, 0, piece.wordCount);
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
