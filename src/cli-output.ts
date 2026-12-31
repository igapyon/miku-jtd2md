import { mkdir, open, rmdir, unlink } from 'node:fs/promises';
import { basename, dirname, relative, resolve, sep } from 'node:path';
import type { JtdImage } from './index.js';

function imageFilename(image: JtdImage): string {
  return `image${image.index + 1}.${image.extension}`;
}

function imageMediaType(image: JtdImage): string {
  if (image.extension === 'jpg') return 'image/jpeg';
  if (image.extension === 'png') return 'image/png';
  if (image.extension === 'gif') return 'image/gif';
  throw new Error(`Unsupported image extension: ${image.extension}`);
}

export function imageMarkdownPath(image: JtdImage, assetsDir: string, markdownPath?: string): string {
  const target = resolve(assetsDir, imageFilename(image));
  const markdownDir = markdownPath ? dirname(resolve(markdownPath)) : process.cwd();
  return relative(markdownDir, target).split(sep)
    .map(segment => encodeURIComponent(segment).replace(/[()]/g, char => char === '(' ? '%28' : '%29'))
    .join('/');
}

export function addFrontMatter(markdown: string, input: string, pkg: { name: string; version: string }): string {
  const metadata = [
    '---', 'title: ' + JSON.stringify(basename(input)), 'type: converted',
    'conversion:', '  tool: ' + pkg.name, '  version: ' + JSON.stringify(pkg.version),
    '---', '', '',
  ].join('\n');
  return metadata + markdown;
}

export function formatSummary(markdown: string, warnings: readonly string[], notices: readonly string[]): string {
  return [
    'markdownBytes: ' + Buffer.byteLength(markdown),
    'warnings: ' + warnings.length,
    ...notices.map(message => 'Notice: ' + message),
    ...warnings.map(message => 'Warning: ' + message),
    '',
  ].join('\n');
}

interface FileOutputs {
  assetsDir?: string;
  output?: string;
  summaryPath?: string;
  markdown: string;
  report: string;
  images: readonly JtdImage[];
}

export async function writeOutputFiles({
  assetsDir, output, summaryPath, markdown, report, images,
}: FileOutputs): Promise<void> {
  const createdFiles: string[] = [];
  let createdAssetsDir: string | undefined;
  async function writeNewFile(path: string, content: string | Uint8Array) {
    await mkdir(dirname(path), { recursive: true });
    const file = await open(path, 'wx');
    createdFiles.push(path);
    try {
      await file.writeFile(content);
    } finally {
      await file.close();
    }
  }

  try {
    if (assetsDir) {
      await mkdir(dirname(resolve(assetsDir)), { recursive: true });
      await mkdir(assetsDir);
      createdAssetsDir = assetsDir;
      const assets = images.map(image => ({
        kind: 'image',
        sourcePath: `EmbedItems/Embedding ${image.index + 1}/Contents`,
        path: imageFilename(image),
        mediaType: imageMediaType(image),
        size: image.data.byteLength,
      }));
      for (const image of images) {
        await writeNewFile(resolve(assetsDir, imageFilename(image)), image.data);
      }
      await writeNewFile(resolve(assetsDir, 'manifest.json'), JSON.stringify({ version: 1, assets }, null, 2) + '\n');
    }
    if (output) await writeNewFile(output, markdown);
    if (summaryPath) await writeNewFile(summaryPath, report);
  } catch (error) {
    const cleanup = await Promise.allSettled(createdFiles.map(path => unlink(path)));
    if (createdAssetsDir) cleanup.push(...await Promise.allSettled([rmdir(createdAssetsDir)]));
    for (const result of cleanup) {
      if (result.status === 'rejected') console.error('Cleanup failed:', result.reason.message);
    }
    throw error;
  }
}
