import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { convertJtd, metadata } from '../bundle/miku-jtd2md-runtime.mjs';

const pkg = JSON.parse(await readFile('package.json', 'utf8'));
assert.deepEqual(metadata, { name: pkg.name, version: pkg.version });
const cli = 'bundle/miku-jtd2md.mjs';
assert.match(execFileSync('node', [cli, '--help'], { encoding: 'utf8' }), /--out/);
assert.equal(execFileSync('node', [cli, '--version'], { encoding: 'utf8' }).trim(), `${pkg.name} ${pkg.version}`);
const input = await readFile('tests/fixtures/jtd/word-headings-basic.jtd');
const result = convertJtd(input);
assert.match(result.markdown, /Heading 1/);
const output = execFileSync('node', [cli, 'tests/fixtures/jtd/word-headings-basic.jtd', '--front-matter', 'exclude'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
assert.equal(output, result.markdown);
console.log('CLI and runtime bundle smoke tests passed');
