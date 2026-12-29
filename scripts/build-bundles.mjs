import { build } from 'esbuild';
import { chmod, mkdir, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const pkg = JSON.parse(await readFile('package.json', 'utf8'));
await mkdir('bundle', { recursive: true });
const banner = "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);";
const options = { bundle: true, platform: 'node', format: 'esm', target: 'node22', banner: { js: banner } };
const cliSource = await readFile('dist/cli.js', 'utf8');
const packageRead = "JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))";
if (!cliSource.includes(packageRead)) throw new Error('CLI package metadata expression not found');
await build({ ...options, stdin: { contents: cliSource.replace(packageRead, JSON.stringify({ name: pkg.name, version: pkg.version })), resolveDir: 'dist', sourcefile: 'cli.js' }, outfile: 'bundle/miku-jtd2md.mjs' });
await chmod('bundle/miku-jtd2md.mjs', 0o755);
await build({ ...options, entryPoints: ['dist/index.js'], footer: { js: `export const metadata = ${JSON.stringify({ name: pkg.name, version: pkg.version })};` }, outfile: 'bundle/miku-jtd2md-runtime.mjs' });
execFileSync('git', ['archive', '--format=tar.gz', '--prefix=miku-jtd2md-sources/', '-o', 'bundle/miku-jtd2md-sources.tgz', 'HEAD']);
