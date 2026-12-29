import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

export class UsageError extends Error {}

export function parseCommand(args: string[]) {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        out: { type: 'string', multiple: true },
        'assets-dir': { type: 'string', multiple: true },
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
    if (values['assets-dir'] && (values['assets-dir'].length !== 1 || !values['assets-dir'][0])) throw new UsageError('Specify --assets-dir once.');
    return { input, output: values.out?.[0], assetsDir: values['assets-dir']?.[0], summaryPath: values['summary-out']?.[0],
      summary: values.summary, verbose: values.verbose, mode };
  } catch (error) {
    if (error instanceof TypeError) throw new UsageError(error.message);
    throw error;
  }
}
