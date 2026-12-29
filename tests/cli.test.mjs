import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

function cli(...args) {
  return spawnSync(process.execPath, ['dist/cli.js', ...args], { encoding: 'utf8' });
}

const input = 'tests/fixtures/jtd/word-headings-basic.jtd';

test('help and version run alone and positional output is rejected', () => {
  assert.match(cli('--help').stdout, /--out <file>/);
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.equal(cli('--version').stdout.trim(), pkg.name + ' ' + pkg.version);
  for (const args of [[input, 'output.md'], [input, '--help'], [input, '--out'], [input, '--unknown']]) {
    const result = cli(...args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /--help/);
  }
});

test('stdout and --out agree, with diagnostics and summary routed separately', t => {
  const dir = mkdtempSync(join(tmpdir(), 'jtd-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'sub', 'result.md');
  const report = join(dir, 'summary.txt');
  const standard = cli(input);
  assert.equal(standard.status, 0);
  assert.match(standard.stdout, /^---\ntitle: "word-headings-basic.jtd"/);
  const body = cli(input, '--front-matter', 'exclude', '--verbose');
  assert.equal(body.status, 0);
  assert.match(body.stderr, /verbose: reading/);
  assert.equal(standard.stdout.split('\n---\n\n')[1], body.stdout);
  const saved = cli(input, '--out', output, '--summary-out', report, '--summary');
  assert.equal(saved.status, 0);
  assert.equal(readFileSync(output, 'utf8'), standard.stdout);
  assert.equal(readFileSync(report, 'utf8'), saved.stdout);
  assert.match(saved.stdout, /markdownBytes: \d+/);
  assert.equal(cli(input, '--out', output, '--front-matter', 'exclude').status, 1);
  assert.equal(readFileSync(output, 'utf8'), standard.stdout);
});
