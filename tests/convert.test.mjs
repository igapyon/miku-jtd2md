import { readFileSync } from 'node:fs';

import test from 'node:test';
import assert from 'node:assert/strict';
import CFB from 'cfb';
import { convertJtd } from '../dist/index.js';
function fixture(text) {
 const units=Array.from(text, c=>c.charCodeAt(0));
 const t=Buffer.alloc(12+units.length*2);t.write('TextV.01');t.writeUInt32BE(units.length,8);units.forEach((v,i)=>t.writeUInt16BE(v,12+i*2));
 const blocks=Math.ceil(t.length/256), n=20+blocks*256+20+blocks*4+4, s=Buffer.alloc(n);s.write('SsmgV.01');s.writeUInt32BE(1,8);s.writeUInt32BE(256,12);s.writeUInt32BE(blocks,16);t.copy(s,20);let p=20+blocks*256;s.writeUInt32BE(t.length,p+8);s.writeUInt32BE(blocks,p+12);s.writeUInt32BE(blocks,p+16);for(let i=0;i<blocks;i++)s.writeUInt32BE(i,p+20+4*i);
 const f=CFB.utils.cfb_new();CFB.utils.cfb_add(f,'/DocumentText',s);return CFB.write(f,{type:'buffer'});
}
test('extracts Japanese text and paragraphs from synthetic JTD stream',()=>{const r=convertJtd(fixture('こんにちは\n世界'));assert.equal(r.markdown,'こんにちは\n\n世界\n');assert.ok(r.warnings.length);});
test('rejects invalid files',()=>assert.throws(()=>convertJtd(Buffer.from('not a JTD'))));

test('reconstructs the table grid and merged cell from a real JTD fixture', async () => {
 const { readFile } = await import('node:fs/promises');
 const result = convertJtd(await readFile(new URL('./fixtures/jtd/word-table-merged-cell-basic.jtd', import.meta.url)));
 assert.equal(result.markdown, [
   'Table merged cell fixture',
   '',
   '| A1 | A2 | A3 |',
   '| --- | --- | --- |',
   '| B1 | B2 | ←M← |',
   '| C1 | C2 | C3 |',
   '',
 ].join('\n'));
 assert.ok(result.warnings.some(warning => warning.includes('based on geometry')));
});


test('recovers headings and list structure from converted JTD fixtures', async () => {
 const { readFile } = await import('node:fs/promises');
 const examples = [
   ['headings', ['# Heading 1', '## Heading 2', '### Heading 3', '#### Heading 4', '##### Heading 5', '###### Heading 6']],
   ['bullet-list', ['- Apple', '- Banana', '- Cherry']],
   ['numbered-list', ['1. Apple', '1. Banana', '1. Cherry']],
   ['nested-list', ['- Fruit', '    - Apple', '    - Banana', '- Vegetable', '    - Carrot']],
 ];
 for (const [name, expected] of examples) {
   const path = new URL(`./fixtures/jtd/word-${name}-basic.jtd`, import.meta.url);
   const { markdown } = convertJtd(await readFile(path));
   const separator = name === 'headings' ? '\n\n' : '\n';
   assert.ok(markdown.includes(expected.join(separator)), name);
 }
});

test('escapes Markdown markers in plain text', () => {
 assert.equal(convertJtd(fixture('# literal\n- literal\n1. literal')).markdown, '\\# literal\n\n\\- literal\n\n\\1. literal\n');
});


test('extracts inline formatting and external links from real JTD fixtures', async () => {
 const { readFile } = await import('node:fs/promises');
 const format = convertJtd(await readFile(new URL('./fixtures/jtd/word-inline-formatting-basic.jtd', import.meta.url))).markdown;
 assert.match(format, /\*\*Bold\*\* \*Italic\* <ins>Underline<\/ins> ~~Strike~~ \*\*\*BoldItalic\*\*\*/);
 const links = convertJtd(await readFile(new URL('./fixtures/jtd/word-links-basic.jtd', import.meta.url))).markdown;
 assert.match(links, /\[Example site\]\(https:\/\/example\.com\/\)/);
 assert.match(links, /Jump link: Go to target section\n/);
 assert.doesNotMatch(links, /target\\_section/);
});

test('separates paragraphs while preserving row and page breaks', () => {
  const input = fixture('甲\n乙\n\n丙\u000e丁\u000c戊\n');
  assert.equal(convertJtd(input).markdown, '甲\n\n乙\n\n丙\n丁\n戊\n');
});

test('extracts embedded images in their text positions when requested', () => {
 const input = readFileSync(new URL('./fixtures/jtd/word-image-alt-text-basic-02.jtd', import.meta.url));
 const result = convertJtd(input, { imagePath: image => `assets/image${image.index + 1}.${image.extension}` });
 assert.equal(result.images.length, 2);
 assert.match(result.markdown, /!\[\]\(assets\/image1\.jpg\)[\s\S]*After image with alt text\.[\s\S]*!\[\]\(assets\/image2\.png\)[\s\S]*After image/);
 assert.deepEqual([...result.images[1].data.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
});

test('restores comment references and bodies from an imported JTD', () => {
  const input = readFileSync(new URL('./fixtures/jtd/word-reviewing-comments-basic.jtd', import.meta.url));
  assert.equal(convertJtd(input).markdown, [
    'コメントのテスト', '', 'コメントってどんな[^comment-1]もの。', '',
    'コメントへのコメントとは[^comment-2][^comment-3]。', '',
    '[^comment-1]: コメントがどのように扱われるのか。',
    '[^comment-2]: コメントへのコメントとは。',
    '[^comment-3]: これがコメントへの返信。', '',
  ].join('\n'));
});

test('reconstructs the ruled table with the same horizontal merge as the text-box table', () => {
  const fixture = suffix => readFileSync(new URL(
    `./fixtures/jtd/word-table-merged-cell-basic${suffix}.jtd`, import.meta.url));
  assert.equal(convertJtd(fixture('-keisen')).markdown, convertJtd(fixture('')).markdown);
});

test('keeps a referenced text-box table before the following body paragraph', () => {
  const input = readFileSync(new URL('./fixtures/jtd/word-table-merged-cell-basic.jtd', import.meta.url));
  const file = CFB.read(input, { type: 'buffer' });
  const stream = CFB.find(file, '/DocumentText');
  const content = Buffer.from(stream.content);
  // This fixture keeps its first TextV.01 record in the first 256-byte block.
  const textStart = 32;
  const textEnd = textStart + content.readUInt32BE(28) * 2;
  assert.ok(textEnd <= 276);
  const paragraphEnd = content.indexOf(Buffer.from('000a001c0010', 'hex'), textStart) + 2;
  assert.ok(paragraphEnd > textStart);
  const firstParagraph = content.subarray(textStart, paragraphEnd);
  const rest = content.subarray(paragraphEnd, textEnd);
  Buffer.concat([rest, firstParagraph]).copy(content, textStart);
  stream.content = content;
  const result = convertJtd(CFB.write(file, { type: 'buffer' }));
  assert.match(result.markdown, /^\| A1 \| A2 \| A3 \|[\s\S]*\| C1 \| C2 \| C3 \|\n\nTable merged cell fixture\n$/);
});

test('skips an incomplete embedded PNG while preserving the other image', () => {
  const input = readFileSync(new URL('./fixtures/jtd/word-image-alt-text-basic-02.jtd', import.meta.url));
  const file = CFB.read(input, { type: 'buffer' });
  const entry = CFB.find(file, '/EmbedItems/Embedding 2/Contents');
  const bytes = Buffer.from(entry.content);
  const offset = bytes.indexOf(Buffer.from('89504e470d0a1a0a', 'hex'));
  assert.ok(offset >= 4);
  const end = offset + bytes.readUInt32LE(offset - 4);
  assert.ok(end <= bytes.length);
  bytes[end - 1] ^= 0xff;
  entry.content = bytes;
  const result = convertJtd(CFB.write(file, { type: 'buffer' }), {
    imagePath: image => `image${image.index + 1}.${image.extension}`,
  });
  assert.deepEqual(result.images.map(image => image.index), [0]);
  assert.ok(result.markdown.includes('![](image1.jpg)'));
  assert.ok(!result.markdown.includes('image2.png'));
  assert.ok(result.warnings.some(warning => warning.includes('Embedding 2')));
});

test('renders a recognized ruby pair and preserves the base when the reading selector is unknown', () => {
  const control = [28, 0, 12, 0, 5, 0, 0x205, 0x200, 12, 0, 0, 31];
  const field = (kind, selector, text) => [28, 1, 7, 0, kind, selector, 29,
    ...Array.from(text, char => char.charCodeAt(0)), 30, 5, 0, 1, 31];
  const input = selector => fixture(String.fromCharCode(
    ...control, ...field(0, 3, '字'), ...field(1, selector, 'じ&'), 0x3002));
  assert.equal(convertJtd(input(0x82)).markdown, '<ruby>字<rt>じ&#38;</rt></ruby>。\n');
  assert.equal(convertJtd(input(0x83)).markdown, '字。\n');
});

test('does not absorb a following paragraph without a ruled-table header', () => {
  const paragraph = tag => [28, 16, 17, 0, 0, 1, 39, 2, 3, 0, 81, 0, tag, 0, 17, 16, 31];
  const cell = (left, right, label) => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31, label.charCodeAt(0)];
  const row = (tag, a, b) => [...paragraph(tag), ...cell(2, 54, a), ...cell(56, 106, b), 14];
  const input = fixture(String.fromCharCode(...row(0x8f, 'A', 'B'), ...row(0x8f, 'C', 'D'),
    ...row(0xffff, 'E', 'F')));
  assert.match(convertJtd(input).markdown, /\| C \| D \|\n\nEF/);
});

test('keeps wraps in a ruled cell without adding Markdown table rows', () => {
  const paragraph = [28, 16, 17, 0, 0, 1, 39, 2, 3, 0, 81, 0, 143, 0, 17, 16, 31];
  const cell = (left, right, text) => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31,
    ...Array.from(text, char => char.charCodeAt(0))];
  const row = (left, right) => [...paragraph, ...cell(2, 54, left), ...cell(56, 106, right), 14];
  const input = fixture(String.fromCharCode(...row('見出し', '備考'), ...row('\n銀河\n\n鉄道\n', '\n')));
  assert.equal(convertJtd(input).markdown, '| 見出し | 備考 |\n| --- | --- |\n| 銀河 鉄道 |  |\n');
});

test('joins consecutive declarations of the same ruled cell', () => {
  const paragraph = [28, 16, 17, 0, 0, 1, 39, 2, 3, 0, 81, 0, 143, 0, 17, 16, 31];
  const cell = (left, right, text) => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31,
    ...Array.from(text, char => char.charCodeAt(0))];
  const input = fixture(String.fromCharCode(
    ...paragraph, ...cell(2, 54, '見出し'), ...cell(56, 106, '備考'), 14,
    ...paragraph, ...cell(2, 54, '続き\n'), ...cell(2, 54, 'あり'), ...cell(56, 106, '<字>&amp;|'), 14));
  assert.equal(convertJtd(input).markdown, '| 見出し | 備考 |\n| --- | --- |\n| 続き あり | &lt;字&gt;&amp;amp;\\| |\n');
});

function qlstFixture(first, firstUnits, second, secondUnits) {
  const header = Buffer.alloc(28);
  header.write('QLSTV.01');
  [2, firstUnits, 1, secondUnits, 2].forEach((value, index) => header.writeUInt32BE(value, 8 + 4 * index));
  const parts = [header, first, second];
  const stream = Buffer.alloc(20 + parts.length * (256 + 24));
  stream.write('SsmgV.01');
  stream.writeUInt32BE(parts.length, 8);
  stream.writeUInt32BE(256, 12);
  stream.writeUInt32BE(parts.length, 16);
  for (const [id, part] of parts.entries()) {
    part.copy(stream, 20 + id * 256);
    const entry = 20 + 256 * parts.length + 24 * id;
    [id, 0, part.length, 1, 1, id].forEach((value, i) => stream.writeUInt32BE(value, entry + i * 4));
  }
  const file = CFB.utils.cfb_new();
  CFB.utils.cfb_add(file, '/DocumentText', stream);
  return CFB.write(file, { type: 'buffer' });
}

test('reads QLST style events per piece and falls back to plain text for incomplete styles', () => {
  const bold = Buffer.from('0041fe140484000000ff00', 'hex');
  const plain = Buffer.from('00420000000001', 'hex');
  assert.equal(convertJtd(qlstFixture(bold, 1, plain, 1)).markdown, '**A**B\n');
  assert.equal(convertJtd(qlstFixture(bold, 1, plain.subarray(0, 2), 1)).markdown, 'AB\n');
});

test('preserves a ruby record and a supplementary character across QLST piece boundaries', () => {
  const control = [28, 0, 12, 0, 5, 0, 0x205, 0x200, 12, 0, 0, 31];
  const base = [28, 1, 7, 0, 0, 3, 29, 0xd842, 0xdfb7, 30, 5, 0, 1, 31];
  const reading = [28, 1, 7, 0, 1, 0x82, 29, 0x3088, 0x3057, 30, 5, 0, 1, 31];
  const units = [...control, ...base, ...reading, 0x3002];
  const encode = words => Buffer.from(words.flatMap(word => [word >>> 8, word & 255]));
  for (const boundary of [4, control.length + 8]) {
    const input = qlstFixture(encode(units.slice(0, boundary)), boundary,
      encode(units.slice(boundary)), units.length - boundary);
    assert.equal(convertJtd(input).markdown, '<ruby>𠮷<rt>よし</rt></ruby>。\n');
  }
});

test('recognizes extended ruled row headers and stops before the next paragraph', () => {
  const header = [28, 16, 13, 0, 143, 5, 60, 0, 0, 0, 0, 65535, 0, 13, 0, 16, 31];
  header[2] = header[13] = header.length;
  const cell = (left, right, code) => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31, code];
  const row = (a, b) => [...header, ...cell(2, 20, a), ...cell(22, 58, b), 14];
  const input = fixture(String.fromCharCode(...row(65, 66), ...row(67, 68), 69));
  assert.equal(convertJtd(input).markdown, '| A | B |\n| --- | --- |\n| C | D |\n\nE\n');
});

test('reconstructs extended ruled rows with different gaps and omitted cells', () => {
  const paragraph = prefix => {
    const units = [28, 16, 0, 0, ...prefix, 143, 5, 40, 0, 0, 0, 0, 65535, 0, 0, 0, 16, 31];
    units[2] = units[units.length - 4] = units.length;
    return units;
  };
  const cell = (left, right, code) => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31, code];
  const input = fixture(String.fromCharCode(
    ...paragraph([]), ...cell(0, 8, 65), ...cell(12, 20, 66), ...cell(22, 28, 67), ...cell(30, 40, 68), 14,
    ...paragraph([42, 4, 0, 1, 0, 45]), ...cell(0, 8, 69), ...cell(30, 40, 70), 14,
    ...paragraph([32, 4, 2, 0, 2, 0]), ...cell(0, 8, 71), ...cell(30, 40, 72), 14,
    ...paragraph([42, 6, 0, 2, 0, 100, 0, 102]), ...cell(0, 8, 73), ...cell(30, 40, 74), 14));
  assert.equal(convertJtd(input).markdown, '| A | B | C | D |\n| --- | --- | --- | --- |\n| E |  |  | F |\n| G |  |  | H |\n| I |  |  | J |\n');
});

test('warns for an unrendered multi-cell row but not a full-width ruled heading', () => {
  const header = [28, 16, 17, 0, 143, 5, 40, 0, 0, 0, 0, 65535, 0, 17, 0, 16, 31];
  const cell = (left, right, code) => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31, code];
  const warned = units => convertJtd(fixture(String.fromCharCode(...units))).warnings
    .some(warning => warning.includes('ruled table cells'));
  assert.equal(warned([...header, ...cell(0, 40, 65), 14]), false);
  assert.equal(warned([...header, ...cell(0, 18, 65), ...cell(20, 40, 66), 14]), true);
});
