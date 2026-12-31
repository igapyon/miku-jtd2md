import type CFB from 'cfb';

export interface JtdImage { index: number; extension: string; data: Uint8Array; }

const IMAGE_FORMATS = [
  { extension: 'jpg', start: Buffer.from('ffd8ff', 'hex'), end: Buffer.from('ffd9', 'hex') },
  { extension: 'png', start: Buffer.from('89504e470d0a1a0a', 'hex'), end: Buffer.from('0000000049454e44ae426082', 'hex') },
];
const GIF_SIGNATURES = [Buffer.from('GIF89a'), Buffer.from('GIF87a')];

function skipGifSubBlocks(bytes: Buffer, start: number): { end: number; count: number } | undefined {
  let offset = start;
  let count = 0;
  while (offset < bytes.length) {
    const length = bytes[offset++];
    if (length === 0) return { end: offset, count };
    if (length > bytes.length - offset) return;
    offset += length;
    count++;
  }
}

// Locate the GIF trailer by walking its block framing; a raw 0x3b byte can
// also occur inside compressed image data and does not establish its extent.
function gifEnd(bytes: Buffer, start: number): number | undefined {
  if (start + 13 > bytes.length) return;
  let offset = start + 6;
  const screenFlags = bytes[offset + 4];
  offset += 7;
  if (screenFlags & 0x80) {
    const colorTableBytes = 3 * (1 << ((screenFlags & 0x07) + 1));
    if (colorTableBytes > bytes.length - offset) return;
    offset += colorTableBytes;
  }

  let imageCount = 0;
  while (offset < bytes.length) {
    const marker = bytes[offset++];
    if (marker === 0x3b) return imageCount ? offset : undefined;
    if (marker === 0x21) {
      if (offset >= bytes.length) return;
      offset++; // Extension label; its data uses the common sub-block framing.
      const blocks = skipGifSubBlocks(bytes, offset);
      if (!blocks) return;
      offset = blocks.end;
      continue;
    }
    if (marker !== 0x2c || offset + 9 > bytes.length) return;

    const imageFlags = bytes[offset + 8];
    offset += 9;
    if (imageFlags & 0x80) {
      const colorTableBytes = 3 * (1 << ((imageFlags & 0x07) + 1));
      if (colorTableBytes > bytes.length - offset) return;
      offset += colorTableBytes;
    }
    if (offset >= bytes.length) return;
    const minimumCodeSize = bytes[offset++];
    if (minimumCodeSize < 2 || minimumCodeSize > 8) return;
    const blocks = skipGifSubBlocks(bytes, offset);
    if (!blocks || blocks.count === 0) return;
    offset = blocks.end;
    imageCount++;
  }
}

function readGifImage(index: number, bytes: Buffer): JtdImage | undefined {
  for (const signature of GIF_SIGNATURES) {
    for (let start = bytes.indexOf(signature, 4); start !== -1; start = bytes.indexOf(signature, start + 1)) {
      const end = gifEnd(bytes, start);
      if (end !== undefined) return { index, extension: 'gif', data: bytes.subarray(start, end) };
    }
  }
}

function readEmbeddedImage(index: number, bytes: Buffer): JtdImage | undefined {
  for (const format of IMAGE_FORMATS) {
    for (let offset = bytes.indexOf(format.start, 4); offset !== -1;
         offset = bytes.indexOf(format.start, offset + 1)) {
      const length = bytes.readUInt32LE(offset - 4);
      if (length < format.start.length + format.end.length || length > bytes.length - offset) continue;
      const end = offset + length;
      if (!bytes.subarray(end - format.end.length, end).equals(format.end)) continue;
      return { index, extension: format.extension, data: bytes.subarray(offset, end) };
    }
  }
  return readGifImage(index, bytes);
}

// EmbeddingInfo links an Embedding storage number to the Frame ID in DocumentText.
function readEmbeddingFrameIds(file: ReturnType<typeof CFB.read>): { present: boolean; ids: Map<number, number> } {
  const pathIndex = file.FullPaths.findIndex(path => /^[^/]+\/EmbedItems\/EmbeddingInfo$/i.test(path));
  const entry = pathIndex < 0 ? undefined : file.FileIndex[pathIndex];
  if (!entry?.content) return { present: false, ids: new Map() };

  const bytes = Buffer.from(entry.content);
  if (bytes.length < 16) return { present: true, ids: new Map() };
  const count = bytes.readUInt32LE(0);
  const ids = new Map<number, number>();
  const ambiguous = new Set<number>();
  let offset = 16;
  for (let i = 0; i < count; i++) {
    if (offset + 0x2e > bytes.length) return { present: true, ids: new Map() };
    const embedding = bytes.readUInt32LE(offset + 8);
    const classLength = bytes.readUInt32LE(offset + 0x2a);
    const frameOffset = offset + 0x2e + classLength;
    if (classLength % 2 !== 0 || classLength > 256 || frameOffset + 0x50 > bytes.length) {
      return { present: true, ids: new Map() };
    }
    const className = bytes.subarray(offset + 0x2e, frameOffset).toString('utf16le').replace(/\0+$/, '');
    const frameId = bytes.readUInt32LE(frameOffset);
    if (className === 'JS.PictureCtrl.1' && !ambiguous.has(embedding)) {
      if (ids.has(embedding) && ids.get(embedding) !== frameId) {
        ids.delete(embedding);
        ambiguous.add(embedding);
      } else {
        ids.set(embedding, frameId);
      }
    }
    offset = frameOffset + 0x50;
  }
  return { present: true, ids };
}

export function extractImages(
  file: ReturnType<typeof CFB.read>,
  imagePath: (image: JtdImage) => string,
  warnings: string[],
): { images: JtdImage[]; imagePaths: Map<number, string>; referenceIds: Map<number, number | undefined> } {
  const images: JtdImage[] = [];
  const imagePaths = new Map<number, string>();
  const referenceIds = new Map<number, number | undefined>();
  const embeddingFrameIds = readEmbeddingFrameIds(file);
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
    const referenceId = embeddingFrameIds.present
      ? embeddingFrameIds.ids.get(index + 1)
      : index;
    images.push(image);
    referenceIds.set(index, referenceId);
    if (referenceId !== undefined) imagePaths.set(referenceId, imagePath(image));
  }
  return { images, imagePaths, referenceIds };
}
