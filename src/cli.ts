#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { parseCommand, UsageError } from './cli-args.js';
import { addFrontMatter, formatSummary, imageMarkdownPath, writeOutputFiles } from './cli-output.js';
import { convertJtd } from './index.js';

const help = `miku-jtd2md - local-first Ichitaro JTD to Markdown converter

USAGE
  miku-jtd2md <input.jtd> [options]
  miku-jtd2md --help
  miku-jtd2md --version

CONTRACT
  Read one local JTD document (up to 64 MiB).
  Write UTF-8 Markdown to stdout by default. Notices, warnings and errors go to stderr.
  Use --out to save Markdown to a file. --summary adds text to stdout.
  When --out is omitted, --summary mixes summary text with Markdown.
  Parent directories are created. Existing files are protected.

OPTIONS
  --out <file>          Write Markdown to a new file.
  --assets-dir <dir>    Export embedded images and manifest.json to a new directory.
  --front-matter <mode>  include (default) or exclude YAML metadata.
  --summary             Print counts and warnings to stdout.
  --summary-out <file>  Write the summary to a new file.
  --verbose             Report input, output and elapsed time to stderr.
  --version             Show product name and version. Use alone.
  --help                Show this help. Use alone.

OUTPUTS
  Markdown with YAML metadata by default. Supported tables are placed
  at their detected position, or appended when the position is unknown.
  With --assets-dir, supported JPEG, PNG and GIF images are exported with a
  manifest. Links are relative to --out, or to the current directory for
  stdout. Extraction is experimental. Check the result against the source.

EXAMPLES
  miku-jtd2md sample.jtd
  miku-jtd2md sample.jtd --out results/sample.md --assets-dir results/assets
  miku-jtd2md sample.jtd --front-matter exclude --summary-out report.txt

EXIT CODES
  0  Success, help or version
  1  Invalid arguments, file or conversion error`;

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

  const { input, output, assetsDir, summaryPath, summary, verbose, mode } = parseCommand(args);
  const start = performance.now();
  if (verbose) console.error('verbose: reading', input);
  const result = convertJtd(await readFile(input), assetsDir ? {
    imagePath: image => imageMarkdownPath(image, assetsDir, output),
  } : undefined);
  const markdown = mode === 'include' ? addFrontMatter(result.markdown, input, pkg) : result.markdown;
  const report = formatSummary(markdown, result.warnings, result.notices);

  await writeOutputFiles({ assetsDir, output, summaryPath, markdown, report, images: result.images });
  if (!output) process.stdout.write(markdown);
  if (summary) process.stdout.write(report);
  for (const notice of result.notices) console.error('Notice:', notice);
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
