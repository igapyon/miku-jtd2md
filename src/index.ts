import CFB from 'cfb';
import { readFigureLines } from './frames.js';
import { extractImages, type JtdImage } from './images.js';
import { renderMarkdown } from './markdown-renderer.js';
import { readNotes } from './notes.js';
import { renderTextBoxes } from './text-boxes.js';
import { readCharacterStyles, textUnits, unpack } from './text-stream.js';

export type { JtdImage } from './images.js';

const MAX_INPUT = 64 * 1024 * 1024;

export function convertJtd(input: Uint8Array, options?: { imagePath?: (image: JtdImage) => string }): { markdown: string; notices: string[]; warnings: string[]; images: JtdImage[] } {
  if (input.byteLength > MAX_INPUT) throw new Error('Input exceeds 64 MiB limit');
  let file: ReturnType<typeof CFB.read>;
  try { file=CFB.read(Buffer.from(input),{type:'buffer'}); } catch { throw new Error('Invalid or unsupported compound file'); }
  const rootEntry = CFB.find(file, '/DocumentText');
  const sheets = rootEntry ? [] : file.FullPaths.flatMap((path, i) =>
    /^[^/]+\/ObjectSheets\/DocSheet\/DOCS_[0-9]+\/DocumentText$/i.test(path) &&
      file.FileIndex[i].type === 2 ? [file.FileIndex[i]] : []);
  if (!rootEntry && sheets.length > 1) throw new Error('Multiple document sheets are unsupported');
  if (!rootEntry && sheets.length === 1 && file.FullPaths.some(path =>
    /\/(?:Frame|Note|LayoutBoxText|FigureData|EmbedItems)(?:\/|$)/i.test(path))) {
    throw new Error('Document sheets with separate layout resources are unsupported');
  }
  const entry = rootEntry ?? sheets[0];
  if(!entry?.content) throw new Error('DocumentText stream not found; compressed or unsupported JTD');
  const parts = unpack(Buffer.from(entry.content));
  const words = textUnits(parts);
  const warnings: string[] = [];
  const notices: string[] = [];
  const { images, imagePaths, referenceIds } = options?.imagePath
    ? extractImages(file, image => options.imagePath!(image), warnings)
    : { images: [], imagePaths: new Map<number, string>(), referenceIds: new Map<number, number | undefined>() };
  const parcelUnits = new Map<number, string>();
  const figureLines = readFigureLines(file, words, notices, warnings, parcelUnits);
  const { appended, table, located } = renderTextBoxes(file, words, warnings);
  const linkedImageIds = new Set<number>();
  let markdown = renderMarkdown(words, {
    styles: readCharacterStyles(parts, words.length),
    imagePaths,
    linkedImageIds,
    figureLines,
    parcelUnits,
    notes: readNotes(file),
    warnings,
    table,
    locatedBoxes: located,
  }) + appended;
  for (const image of images) {
    const referenceId = referenceIds.get(image.index);
    if (referenceId === undefined || !linkedImageIds.has(referenceId)) {
      warnings.push(`Embedding ${image.index + 1} was extracted but has no Markdown link.`);
    }
  }
  if (located?.size) {
    warnings.push('Text boxes with skipped body references are appended at the end.');
    markdown += '\n' + [...located.values()].join('\n\n') + '\n';
  }
  if (figureLines.size) {
    notices.push('Horizontal vector lines are represented by short text strokes at their body references; size and position are approximate.');
  }
  return { markdown, notices, warnings, images };
}
