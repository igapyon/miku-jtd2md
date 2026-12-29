import CFB from 'cfb';
import { u32 } from './binary.js';

export function readNotes(file: ReturnType<typeof CFB.read>): Map<number, string> {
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
        .replace(/[\u0000-\u0009\u000b-\u001f]/g, '');
      if (text) notes.set(id, text);
    }
    offset = end;
  }
  return notes;
}
