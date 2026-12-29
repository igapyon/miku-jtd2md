import CFB from 'cfb';
import { extractImages, type JtdImage } from './images.js';
import { renderMarkdown } from './markdown-renderer.js';
import { readNotes } from './notes.js';
import { renderTextBoxes } from './text-boxes.js';
import { readCharacterStyles, textUnits, unpack } from './text-stream.js';

export type { JtdImage } from './images.js';

const MAX_INPUT = 64 * 1024 * 1024;

export function convertJtd(input: Uint8Array, options?: { imagePath?: (image: JtdImage) => string }): { markdown: string; warnings: string[]; images: JtdImage[] } {
  if (input.byteLength > MAX_INPUT) throw new Error('Input exceeds 64 MiB limit');
  let file: ReturnType<typeof CFB.read>;
  try { file=CFB.read(Buffer.from(input),{type:'buffer'}); } catch { throw new Error('Invalid or unsupported compound file'); }
  const entry=CFB.find(file,'/DocumentText');
  if(!entry?.content) throw new Error('DocumentText stream not found; compressed or unsupported JTD');
  const parts = unpack(Buffer.from(entry.content));
  const words = textUnits(parts);
  const warnings = ['Experimental extraction: formatting, tables, images and other elements may be missing.'];
  const { images, imagePaths } = options?.imagePath
    ? extractImages(file, image => options.imagePath!(image), warnings)
    : { images: [], imagePaths: new Map<number, string>() };
  const { appended, table } = renderTextBoxes(file, words, warnings);
  const markdown = renderMarkdown(words, {
    styles: readCharacterStyles(parts, words.length),
    imagePaths,
    notes: readNotes(file),
    warnings,
    table,
  }) + appended;
  return { markdown, warnings, images };
}
