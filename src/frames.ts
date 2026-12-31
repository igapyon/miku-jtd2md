import CFB from 'cfb';
import { isEmbeddedReference } from './embedded-reference.js';

export function* frameRecords(file: ReturnType<typeof CFB.read>): Generator<Buffer> {
  const entry = CFB.find(file, '/Frame');
  if (!entry?.content) return;
  const buffer = Buffer.from(entry.content);
  for (let offset = 8; offset + 4 <= buffer.length;) {
    const type = buffer.readUInt16BE(offset);
    const length = buffer.readUInt16BE(offset + 2);
    if (length === 0) break;
    if (offset + 4 + length > buffer.length) throw new Error('Truncated frame');
    if (type === 0x102 && length >= 6) yield buffer.subarray(offset, offset + 4 + length);
    offset += 4 + length;
  }
}

// Only accept the observed single-stroke layout. The frame and vector lists
// have independent numbering, so verify the indexed bounds and frame aspect.
function horizontalStrokes(file: ReturnType<typeof CFB.read>, frames: Map<number, Buffer>, vectors: Buffer): Set<number> {
  const strokes = new Set<number>();
  const index = CFB.find(file, '/FigureData/main_data/FDMIndex')?.content;
  if (!index || index.length !== 26 + frames.size * 22 || vectors.length !== frames.size * 32) return strokes;
  const data = Buffer.from(index);
  if (data.readUInt16BE(0) !== 0x030b || data.readUInt32BE(22) !== frames.size) return strokes;
  const seen = new Set<number>();
  for (const [id, frame] of frames) {
    const ordinal = frame.readUInt32BE(10);
    if (!ordinal || ordinal > frames.size || seen.has(ordinal)) return new Set();
    seen.add(ordinal);
    const position = 26 + (ordinal - 1) * 22;
    const offset = data.readUInt32BE(position);
    if (offset !== (ordinal - 1) * 32 || data.readUInt16BE(position + 4) !== 0x100) continue;
    const line = vectors.subarray(offset, offset + 32);
    if (line.readUInt32BE(0) !== 0x01000160 || line.readUInt16BE(4) !== 32 ||
        line.readUInt16BE(6) !== 0 || line.readUInt16BE(8) !== 8 ||
        line.readInt32BE(20) !== line.readInt32BE(28)) continue;
    const left = line.readInt32BE(16), right = line.readInt32BE(24), y = line.readInt32BE(20);
    const width = frame.readUInt32BE(34), height = frame.readUInt32BE(38);
    // In this layout the index adds four units of padding at either end.
    // Frame dimensions use 2.5 units per padded vector unit, rounded to integers.
    if (right > left && width === Math.round((right - left + 8) * 2.5) && height === 20 && width >= height * 10 &&
        data.readInt32BE(position + 6) === left - 4 && data.readInt32BE(position + 10) === right + 4 &&
        data.readInt32BE(position + 14) === y - 4 && data.readInt32BE(position + 18) === y + 4) {
      strokes.add(id);
    }
  }
  return strokes;
}

// This parcel annotation is a text record flanked by two bracket paths.
function parcelUnit(file: ReturnType<typeof CFB.read>, frame: Buffer, vectors: Buffer): string | undefined {
  const index = CFB.find(file, '/FigureData/main_data/FDMIndex')?.content;
  if (!index || index.length !== 108) return;
  const data = Buffer.from(index);
  const ordinal = frame.readUInt32BE(10);
  if (data.readUInt32BE(16) !== 4 || ordinal < 1 || ordinal > 4) return;
  const entry = 20 + (ordinal - 1) * 22;
  if (data.readUInt16BE(entry + 4) !== 0x0b00) return;
  const offset = data.readUInt32BE(entry);
  const record = vectors.subarray(offset, offset + 468);
  if (record.length !== 468 || record.readUInt32BE(0) !== 0x01000b60 ||
      record.readUInt16BE(4) !== record.length || record.readUInt16BE(6) !== 3 ||
      record.readUInt32BE(60) !== 0x06600032 || record.readUInt32BE(110) !== 0x06600032 ||
      record.readUInt16BE(160) !== 0x1460) return;
  const [left, top, right, bottom] = [20, 24, 28, 32].map(position => record.readInt32BE(position));
  if (![left, right, top, bottom].every((value, i) => value === data.readInt32BE(entry + 6 + i * 4)) ||
      Math.round((right - left) * 2.5) !== frame.readUInt32BE(34) ||
      Math.round((bottom - top) * 2.5) !== frame.readUInt32BE(38)) return;
  const text = record.subarray(388, 406);
  if (!text.equals(Buffer.from('000720780000000d815e003100300061000d', 'hex'))) return;
  return '／10a';
}

export function readFigureLines(file: ReturnType<typeof CFB.read>, words: number[], notices: string[], warnings: string[], parcelUnits: Map<number, string>): Set<number> {
  const vectors = CFB.find(file, '/FigureData/main_data/FDMVector')?.content;
  const lines = new Set<number>();
  if (!vectors?.length) return lines;
  const figures = new Map<number, Buffer>();
  try {
    for (const record of frameRecords(file)) {
      if (record.length >= 42 && record.readUInt16BE(8) === 4) figures.set(record.readUInt32BE(4), record);
    }
  } catch {
    warnings.push('Vector data is present but the frame stream is truncated; check drawings in the source.');
    return lines;
  }
  if (!figures.size) return lines;
  const data = Buffer.from(vectors);
  const strokes = horizontalStrokes(file, figures, data);
  const omitted = new Set<number>();
  for (let i = 0; i < words.length; i++) {
    if (!isEmbeddedReference(words, i)) continue;
    const id = words[i + 8] + words[i + 9] * 65536;
    if (!figures.has(id)) continue;
    if (strokes.has(id)) lines.add(i);
    else {
      omitted.add(id);
      const unit = parcelUnit(file, figures.get(id)!, data);
      if (unit) parcelUnits.set(i, unit);
    }
  }
  if (omitted.size) {
    const ids = [...omitted].join(', ');
    if (data.length >= 6 && data.readUInt32BE(0) === 0x01000160 && data.readUInt16BE(4) > data.length) {
      warnings.push(`Vector record is truncated (frame IDs: ${ids}); check the source document.`);
    } else {
      notices.push(`Unsupported vector drawings skipped (frame IDs: ${ids}).`);
    }
  }
  return lines;
}
