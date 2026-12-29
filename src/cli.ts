#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { convertJtd } from './index.js';

const help = `miku-jtd2md - local-first Ichitaro JTD to Markdown converter

USAGE
  miku-jtd2md <input.jtd> [options]
  miku-jtd2md --help
  miku-jtd2md --version

CONTRACT
  Read one local JTD document (up to 64 MiB).
  Write UTF-8 Markdown to stdout by default. Warnings and errors go to stderr.
  Use --out to save Markdown to a file. --summary adds text to stdout.
  When --out is omitted, --summary mixes summary text with Markdown.
  Parent directories are created. Existing files are protected.

OPTIONS
  --out <file>          Write Markdown to a new file.
  --front-matter <mode>  include (default) or exclude YAML metadata.
  --summary             Print counts and warnings to stdout.
  --summary-out <file>  Write the summary to a new file.
  --verbose             Report input, output and elapsed time to stderr.
  --version             Show product name and version. Use alone.
  --help                Show this help. Use alone.

OUTPUTS
  Extracted text and paragraphs. Complete text box grids become Markdown
  tables at the end of the document. Merged cells use ←M← and ↑M↑.
  Extraction is experimental. Formatting, images and layout may be lost.

EXAMPLES
  miku-jtd2md sample.jtd
  miku-jtd2md sample.jtd --out results/sample.md --verbose
  miku-jtd2md sample.jtd --front-matter exclude --summary-out report.txt

EXIT CODES
  0  Success, help or version
  1  Invalid arguments, file or conversion error`;

class UsageError extends Error {}

function parseCommand(args: string[]) {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        out: { type: 'string', multiple: true },
        'front-matter': { type: 'string', default: 'include' },
        summary: { type: 'boolean' },
        'summary-out': { type: 'string', multiple: true },
        verbose: { type: 'boolean' },
      },
    });
    const [input] = positionals;
    if (!input || positionals.length !== 1) {
      throw new UsageError('Specify exactly one input file. Use --out <file> to save Markdown.');
    }
    const mode = values['front-matter'];
    if (mode !== 'include' && mode !== 'exclude') {
      throw new UsageError('--front-matter requires include or exclude.');
    }
    const paths = new Set([resolve(input)]);
    for (const files of [values.out, values['summary-out']]) {
      if (!files) continue;
      if (files.length !== 1 || !files[0] || paths.has(resolve(files[0]))) {
        throw new UsageError('Specify distinct input, Markdown and summary paths, each only once.');
      }
      paths.add(resolve(files[0]));
    }
    return { input, output: values.out?.[0], summaryPath: values['summary-out']?.[0],
      summary: values.summary, verbose: values.verbose, mode };
  } catch (error) {
    if (error instanceof TypeError) throw new UsageError(error.message);
    throw error;
  }
}

async function writeNewFile(path: string, content: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content, { flag: 'wx' });
}

async function main(args: string[]) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(help);
    return;
  }
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  if (args.length === 1 && args[0] === '--version') {
    console.log(pkg.name, pkg.version);
    return;
  }

  const { input, output, summaryPath, summary, verbose, mode } = parseCommand(args);
  const start = performance.now();
  if (verbose) console.error('verbose: reading', input);
  const result = convertJtd(await readFile(input));
  const metadata = [
    '---', 'title: ' + JSON.stringify(basename(input)), 'type: converted',
    'conversion:', '  tool: ' + pkg.name, '  version: ' + JSON.stringify(pkg.version),
    '---', '', '',
  ].join('\n');
  const markdown = mode === 'include' ? metadata + result.markdown : result.markdown;
  const report = [
    'markdownBytes: ' + Buffer.byteLength(markdown),
    'warnings: ' + result.warnings.length,
    ...result.warnings.map(message => 'Warning: ' + message),
    '',
  ].join('\n');

  if (output) await writeNewFile(output, markdown);
  else process.stdout.write(markdown);
  if (summaryPath) await writeNewFile(summaryPath, report);
  if (summary) process.stdout.write(report);
  for (const warning of result.warnings) console.error('Warning:', warning);
  if (verbose) {
    console.error('verbose: wrote', output ?? 'stdout', 'in', Math.round(performance.now() - start), 'ms');
  }
}

main(process.argv.slice(2)).catch(error => {
  console.error('Error:', error instanceof Error ? error.message : String(error));
  if (error instanceof UsageError) console.error('Run miku-jtd2md --help for usage.');
  process.exitCode = 1;
});
