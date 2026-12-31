import type CFB from 'cfb';

export interface JtdImage { index: number; extension: string; data: Uint8Array; }

const IMAGE_FORMATS = [
  { extension: 'jpg', start: Buffer.from('ffd8ff', 'hex'), end: Buffer.from('ffd9', 'hex') },
  { extension: 'png', start: Buffer.from('89504e470d0a1a0a', 'hex'), end: Buffer.from('0000000049454e44ae426082', 'hex') },
];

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
}

export function extractImages(
  file: ReturnType<typeof CFB.read>,
  imagePath: (image: JtdImage) => string,
  warnings: string[],
): { images: JtdImage[]; imagePaths: Map<number, string> } {
  const images: JtdImage[] = [];
  const imagePaths = new Map<number, string>();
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
    imagePaths.set(index, imagePath(image));
  }
  return { images, imagePaths };
}
