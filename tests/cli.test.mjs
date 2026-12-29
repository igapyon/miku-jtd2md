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
  assert.match(standard.stderr, /^Notice: Experimental extraction:/m);
  assert.doesNotMatch(standard.stderr, /^Warning:/m);
  assert.doesNotMatch(standard.stdout, /^Notice:/m);
  const body = cli(input, '--front-matter', 'exclude', '--verbose');
  assert.equal(body.status, 0);
  assert.match(body.stderr, /verbose: reading/);
  assert.equal(standard.stdout.split('\n---\n\n')[1], body.stdout);
  const saved = cli(input, '--out', output, '--summary-out', report, '--summary');
  assert.equal(saved.status, 0);
  assert.equal(readFileSync(output, 'utf8'), standard.stdout);
  assert.equal(readFileSync(report, 'utf8'), saved.stdout);
  assert.match(saved.stdout, /^warnings: 0$/m);
  assert.match(saved.stdout, /^Notice: Experimental extraction:/m);
  assert.doesNotMatch(saved.stdout, /^Warning:/m);
  assert.match(saved.stdout, /markdownBytes: \d+/);
  assert.equal(cli(input, '--out', output, '--front-matter', 'exclude').status, 1);
  assert.equal(readFileSync(output, 'utf8'), standard.stdout);
});

test('exports images and a manifest with links relative to the Markdown file', t => {
  const dir = mkdtempSync(join(tmpdir(), 'jtd-assets-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = 'tests/fixtures/jtd/word-image-alt-text-basic-02.jtd';
  const assets = join(dir, 'images (export)');
  const output = join(dir, 'doc', 'result.md');
  const result = cli(source, '--out', output, '--assets-dir', assets);
  assert.equal(result.status, 0, result.stderr);
  const markdown = readFileSync(output, 'utf8');
  const manifestPath = join(assets, 'manifest.json');
  const saved = readFileSync(manifestPath, 'utf8');
  const manifest = JSON.parse(saved);
  assert.equal(manifest.version, 1);
  assert.deepEqual(manifest.assets.map(asset => [asset.path, asset.mediaType]), [
    ['image1.jpg', 'image/jpeg'],
    ['image2.png', 'image/png'],
  ]);
  for (const asset of manifest.assets) {
    assert.equal(readFileSync(join(assets, asset.path)).length, asset.size);
    assert.ok(markdown.includes(`![](../images%20%28export%29/${asset.path})`));
  }
  assert.equal(cli(source, '--assets-dir', assets).status, 1);
  assert.equal(readFileSync(manifestPath, 'utf8'), saved);
});

test('rolls back new image and Markdown outputs when a summary path already exists', t => {
  const dir = mkdtempSync(join(tmpdir(), 'jtd-rollback-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const report = join(dir, 'summary.txt');
  assert.equal(cli(input, '--summary-out', report).status, 0);
  const saved = readFileSync(report, 'utf8');
  const source = 'tests/fixtures/jtd/word-image-alt-text-basic-02.jtd';
  const assets = join(dir, 'assets');
  const output = join(dir, 'result.md');
  const failed = cli(source, '--assets-dir', assets, '--out', output, '--summary-out', report);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /EEXIST/);
  assert.equal(readFileSync(report, 'utf8'), saved);
  const retried = cli(source, '--assets-dir', assets, '--out', output);
  assert.equal(retried.status, 0, retried.stderr);
});
