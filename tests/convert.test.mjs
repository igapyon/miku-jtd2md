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
test('extracts Japanese text and paragraphs from synthetic JTD stream',()=>{const r=convertJtd(fixture('こんにちは\n世界'));assert.equal(r.markdown,'こんにちは\n\n世界\n');assert.deepEqual(r.warnings, []);assert.deepEqual(r.notices, []);});
test('reads a single document sheet and rejects ambiguous sheet contents', () => {
 const source = CFB.read(fixture('帳票の本文'), { type: 'buffer' });
 const body = CFB.find(source, '/DocumentText').content;
 const sheets = CFB.utils.cfb_new();
 CFB.utils.cfb_add(sheets, '/ObjectSheets/DocSheet/DOCS_0004/DocumentText', body);
 assert.equal(convertJtd(CFB.write(sheets, { type: 'buffer' })).markdown, '帳票の本文\n');
 CFB.utils.cfb_add(sheets, '/ObjectSheets/DocSheet/DOCS_0001/DocumentText', body);
 assert.throws(() => convertJtd(CFB.write(sheets, { type: 'buffer' })), /Multiple document sheets/);
 CFB.utils.cfb_add(sheets, '/DocumentText', body);
 assert.equal(convertJtd(CFB.write(sheets, { type: 'buffer' })).markdown, '帳票の本文\n');
});

test('recovers text after an observed damaged ruled-cell marker', () => {
 const header = [0x1c, 0x30, 12, 0, 4, 8, 0xff, 0, 12, 0, 0x30];
 const result = convertJtd(fixture(String.fromCharCode(...header, 0x96fb) + '電話'));
 assert.equal(result.markdown, '電話\n');
 assert.ok(result.warnings.some(warning => warning.includes('damaged closing marker')));
 assert.throws(() => convertJtd(fixture(String.fromCharCode(...header, 0x96fb) + '住所')),
   /Unsupported or malformed text record/);
});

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
 assert.ok(!result.warnings.some(warning => warning.includes('text box')));
});


test('renders an isolated ruled field and preserves text when the span pattern changes', () => {
  const units = (...words) => String.fromCharCode(...words);
  const header = units(28, 16, 27, 0, 0x8f, 15, 160, 0, 3, 43, 0, 8, 43,
    27, 0, 8, 106, 8, 1, 19, 0, 65535, 0, 27, 0, 16, 31);
  const span = (left, right, flag) => units(28, 48, 12, 0, left, right, flag, 0, 12, 0, 48, 31);
  const convert = flag => convertJtd(fixture(
    header + span(0, 2, 255) + span(6, 48, flag) + '項目' + span(50, 158, 255) + '値' +
    units(14) + '後続の本文',
  ));

  const restored = convert(3);
  assert.match(restored.markdown, /\| 項目 \| 値 \|\n\| --- \| --- \|\n\n後続の本文/);
  assert.deepEqual(restored.warnings, []);

  const fallback = convert(0);
  assert.match(fallback.markdown, /項目値\n後続の本文/);
  assert.doesNotMatch(fallback.markdown, /\| --- \|/);
  assert.match(fallback.warnings.join('\n'), /ruled table cells or boundaries/);
});

test('keeps the blank value in an isolated closed ruled field', () => {
  const header = [28, 16, 25, 0, 0x8f, 13, 160, 0, 3, 35, 0, 0, 33,
    19, 0, 0, 118, 19, 0, 65535, 0, 25, 0, 16, 31];
  const span = (left, right, flag) => [28, 48, 12, 0, left, right, flag, 0, 12, 0, 48, 31];
  const row = String.fromCharCode(...header, ...span(0, 2, 255), ...span(6, 38, 3)) +
    '番号' + String.fromCharCode(...span(40, 158, 3), 14);
  const { markdown, warnings } = convertJtd(fixture(row + '備考'));
  assert.match(markdown, /\| 番号 \|  \|\n\| --- \| --- \|\n\n備考/);
  assert.deepEqual(warnings, []);
});

test('groups a continued choice field only when the numbered rows match', () => {
  const units = (...words) => String.fromCharCode(...words);
  const open = [0x8f, 13, 164, 0, 0, 19, 0, 0, 16, 19, 0, 0, 142, 19, 0];
  const closed = [0x8f, 15, 164, 0, 0, 27, 0, 8, 16, 27, 0, 8, 138, 8, 3, 19, 0];
  const pitch = [0x20, 4, 9, 150, 9, 150];
  const span = (left, right, flag, continuation) =>
    units(28, 48, 12, 0, left, right, flag, continuation, 12, 0, 48, 31);
  function row(label, value, { bottom = false, continuation = 2 } = {}) {
    const geometry = bottom ? [...pitch, ...closed] : open;
    const length = geometry.length + 10;
    return units(28, 16, length, 0, ...geometry, 65535, 0, length, 0, 16, 31) +
      span(2, 18, 255, continuation) + label + span(20, 162, 0, 2) + value + units(14);
  }
  function form(labels, values) {
    return convertJtd(fixture(labels.map((label, index) => row(label, values[index], {
      bottom: index === labels.length - 1,
      continuation: labels.length === 5 && index === 1 ? 0 : 2,
    })).join('') + row('次の欄', '後続') + '最後の本文'));
  }

  const three = form(['分類の', '種類', ''], ['1　甲', '2　乙', '3　丙']);
  assert.match(three.markdown, /\| 分類の<br>種類 \| 1　甲<br>2　乙<br>3　丙 \|/);
  assert.match(three.markdown, /次の欄[\s\S]*後続[\s\S]*最後の本文/);

  const five = form(['', '', '区分', '', ''], ['1　甲', '2　乙', '3　丙', '4　丁', '5　戊']);
  assert.match(five.markdown, /\| 区分 \| 1　甲<br>2　乙<br>3　丙<br>4　丁<br>5　戊 \|/);

  const fallback = form(['分類の', '種類', ''], ['1　甲', '4　乙', '3　丙']);
  assert.doesNotMatch(fallback.markdown, /分類の<br>種類/);
  for (const text of ['分類の', '種類', '1　甲', '4　乙', '3　丙', '後続']) {
    assert.ok(fallback.markdown.includes(text));
  }
});

test('places sparse text boxes at unique body references and preserves ambiguous ones', () => {
  const boxId = 5;
  const ref = String.fromCharCode(28, 0, 14, 0, 48, 65535, 0x507, 18, boxId, 0, 14, 0, 0, 31);
  const boxFile = CFB.read(fixture('写真説明'), { type: 'buffer' });
  const boxStore = Buffer.from(CFB.find(boxFile, '/DocumentText').content);
  const directory = 20 + boxStore.readUInt32BE(12) * boxStore.readUInt32BE(16);
  boxStore.writeUInt32BE(boxId, directory);

  const frame = Buffer.alloc(68);
  frame.writeUInt16BE(0x102, 8);
  frame.writeUInt16BE(56, 10);
  frame.writeUInt32BE(boxId, 12);
  frame.writeUInt16BE(2, 16);

  function convert(body) {
    const file = CFB.read(fixture(body), { type: 'buffer' });
    CFB.utils.cfb_add(file, '/LayoutBoxText', boxStore);
    CFB.utils.cfb_add(file, '/Frame', frame);
    return convertJtd(CFB.write(file, { type: 'buffer' }));
  }

  const located = convert('前' + ref + '後');
  assert.equal(located.markdown, '前\n\n写真説明\n\n後\n');
  assert.deepEqual(located.warnings, []);

  const ambiguous = convert('前' + ref + '中' + ref + '後');
  assert.equal(ambiguous.markdown, '前中後\n\n写真説明\n');
  assert.match(ambiguous.warnings.join('\n'), /appended in part ID order/);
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
  const result = convertJtd(fixture('-keisen'));
  assert.equal(result.markdown, convertJtd(fixture('')).markdown);
  assert.ok(!result.warnings.some(warning => warning.includes('ruled table cells')));
});

test('reports uncertain frame coverage and missing table anchors separately', () => {
  const input = readFileSync(new URL('./fixtures/jtd/word-table-merged-cell-basic.jtd', import.meta.url));
  const file = CFB.read(input, { type: 'buffer' });
  const frame = CFB.find(file, '/Frame');
  const bytes = Buffer.from(frame.content);
  const parent = bytes.indexOf(Buffer.from('01020038000000000002', 'hex'));
  assert.ok(parent >= 0);
  const width = bytes.readUInt32BE(parent + 34);
  bytes.writeUInt32BE(width + 1, parent + 34);
  frame.content = bytes;
  const partial = convertJtd(CFB.write(file, { type: 'buffer' }));
  assert.ok(partial.warnings.some(warning => warning.includes('cover the frame')));
  assert.match(partial.markdown, /B2 .*←M←/);

  bytes.writeUInt32BE(width, parent + 34);
  bytes.writeUInt32BE(9, parent + 4);
  frame.content = bytes;
  const unordered = convertJtd(CFB.write(file, { type: 'buffer' }));
  assert.ok(unordered.warnings.some(warning => warning.includes('frame order')));
  assert.ok(!unordered.warnings.some(warning => warning.includes('cover the frame')));

  bytes.writeUInt32BE(0, parent + 4);
  frame.content = bytes;
  CFB.utils.cfb_add(file, '/EmbedItems/EmbeddingInfo', Buffer.from([1]));
  const appended = convertJtd(CFB.write(file, { type: 'buffer' }));
  assert.ok(appended.warnings.some(warning => warning.includes('appended at the end')));
  assert.equal(appended.markdown.match(/B2/g)?.length, 1);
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
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /Embedding 2/);
  assert.deepEqual(result.notices, []);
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

test('reconstructs a grid across empty ruled boundaries', () => {
  const header = [28, 16, 17, 0, 143, 5, 40, 0, 0, 0, 0, 65535, 0, 17, 0, 16, 31];
  const cell = (left, right) => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31];
  const boundary = [...header, ...cell(0, 0), 14];
  const row = (a, b) => [...header, ...cell(2, 18), a, ...cell(22, 38), b, 14];
  const result = convertJtd(fixture(String.fromCharCode(
    ...boundary, ...row(65, 66), ...boundary, ...row(67, 68), ...boundary)));
  assert.equal(result.markdown, '| A | B |\n| --- | --- |\n| C | D |\n');
  assert.ok(!result.warnings.some(warning => warning.includes('ruled table cells')));
});

test('closes a ruled grid before an empty boundary carrying a page break', () => {
  const header = [28, 16, 17, 0, 143, 5, 40, 0, 0, 0, 0, 65535, 0, 17, 0, 16, 31];
  const cell = (left, right) => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31];
  const boundary = [...header, ...cell(0, 0), 14];
  const row = (a, b) => [...header, ...cell(2, 18), a, ...cell(22, 38), b, 14];
  const result = convertJtd(fixture(String.fromCharCode(
    ...boundary, ...row(65, 66), ...boundary, ...row(67, 68),
    ...header, ...cell(0, 0), 12, 69)));
  assert.equal(result.markdown, '| A | B |\n| --- | --- |\n| C | D |\n\n\nE\n');
  assert.ok(!result.warnings.some(warning => warning.includes('ruled table cells')));
});

test('restores a bounded inset grid without absorbing the following form', () => {
  const header = geometry => {
    const row = [28, 16, 0, 0, ...geometry, 65535, 0, 0, 0, 16, 31];
    row[2] = row[row.length - 4] = row.length;
    return row;
  };
  const normal = header([143, 5, 152, 0, 0, 0, 0]);
  const divider = header([143, 21, 152, 0, 0, 19, 0, 0, 4, 23, 0, 20, 68, 23, 0, 20, 66, 20, 3, 19, 0, 0, 0]);
  const cell = (left, right, text = '') => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31, ...Array.from(text, char => char.charCodeAt(0))];
  const row = (a, b) => [...normal, ...cell(2, 6), ...cell(8, 76, a), ...cell(78, 148, b), ...cell(150, 152), 14];
  const separator = [...divider, ...cell(2, 6), ...cell(150, 152), 14];
  const end = [...normal, ...cell(150, 152), 14];
  const input = fixture(String.fromCharCode(...row('A', 'B'), ...separator, ...row('', ''), ...row('', ''), ...end, 69));
  const result = convertJtd(input);
  assert.match(result.markdown, /\| A \| B \|\n\| --- \| --- \|\n\|  \|  \|\n\|  \|  \|/);
  assert.match(result.markdown, /E\n$/);
  const unruled = fixture(String.fromCharCode(...row('A', 'B'), ...normal, ...cell(2, 6), ...cell(150, 152), 14, ...row('', ''), ...row('', ''), ...end));
  assert.doesNotMatch(convertJtd(unruled).markdown, /\| A \| B \|/);
});

test('merges physical lines only inside confirmed horizontal grid bands', () => {
  const header = geometry => {
    const row = [28, 16, 0, 0, ...geometry, 65535, 0, 0, 0, 16, 31];
    row[2] = row[row.length - 4] = row.length;
    return row;
  };
  const normal = header([143, 5, 172, 0, 0, 0, 0]);
  const cell = (left, right, text = '') => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31, ...Array.from(text, char => char.charCodeAt(0))];
  const border = (style, horizontal = 20) => [
    ...header([143, 25, 172, 0, 4, style, 0, horizontal, 34, style, 0, 20, 44,
      style, 0, 20, 26, 20, 1, style, 0, 20, 46, style - 4, 0, 0, 5]),
    ...cell(0, 4), ...cell(4, 4), ...cell(166, 172), 14,
  ];
  const row = (left, right) => [...normal, ...cell(0, 4), ...cell(6, 40, left),
    ...cell(42, 86), ...cell(88, 116, right), ...cell(118, 164), ...cell(166, 172), 14];
  const makeInput = middleRule => fixture(String.fromCharCode(...border(22), ...row('A', 'B'), ...row('C', ''), ...row('', ''),
    ...border(23, middleRule), ...row('D', 'E'), ...row('', 'F'), ...border(21), 71));
  const result = convertJtd(makeInput(20));
  assert.match(result.markdown, /\| A C \|  \| B \|  \|\n\| D \|  \| E F \|  \|/);
  assert.match(result.markdown, /G\n$/);
  assert.doesNotMatch(convertJtd(makeInput(0)).markdown, /\| A C \|  \| B \|/);
});

test('restores paired form rows only when horizontal rules define their groups', () => {
  const header = geometry => {
    const row = [28, 16, 0, 0, 2, 3, 0, 76, 0, ...geometry, 65535, 0, 0, 0, 16, 31];
    row[2] = row[row.length - 4] = row.length;
    return row;
  };
  const top = header([143, 11, 152, 0, 0, 8, 146, 8, 1, 8, 0, 0, 0]);
  const plain = header([143, 17, 152, 0, 0, 19, 0, 0, 36, 19, 0, 0, 28, 19, 0, 0, 80, 19, 0]);
  const ruled = (closed, line = 8) => header([143, 21, 152, 0, 0, closed ? 27 : 19, 0, closed ? 8 : 0, 36,
    27, 0, line, 28, 27, 0, 8, 77, 8, 1, 8, 0, 19, 0]);
  const cell = (left, right, text = '', flags = 0) => [28, 48, 12, 0, left, right, flags, 0, 12, 0, 48, 31,
    ...Array.from(text, char => char.charCodeAt(0))];
  const row = (head, a, b, c) => [...head, ...cell(2, 38, a), ...cell(40, 68, b), ...cell(70, 150, c), 14];
  const makeInput = line => fixture(String.fromCharCode(...top, ...cell(0, 152, '', 255), 14,
    ...row(plain, 'P', 'A', ''), ...row(ruled(false), 'Q', '', ''),
    ...row(plain, '', 'B', ''), ...row(ruled(true, line), '', '', 'kg'),
    ...row(plain, 'R', 'C', ''), ...row(ruled(true), '', '', ''), 90));
  const result = convertJtd(makeInput(8));
  assert.match(result.markdown, /\| PQ \| A \|  \|\n\| ↑M↑ \| B \| kg \|\n\| R \| C \|  \|/);
  assert.match(result.markdown, /Z\n$/);
  assert.doesNotMatch(convertJtd(makeInput(0)).markdown, /\| PQ \| A \|/);
});

test('restores a segmented header and stops before the following form field', () => {
  const header = geometry => {
    const row = [28, 16, 0, 0, ...geometry, 65535, 0, 0, 0, 16, 31];
    row[2] = row[row.length - 4] = row.length;
    return row;
  };
  const cell = (left, right, text = '', flags = 255) => [28, 48, 12, 0, left, right, flags, 0, 12, 0, 48, 31,
    ...Array.from(text, char => char.charCodeAt(0))];
  const top = header([143, 17, 160, 0, 3, 38, 0, 36, 0, 20, 60, 22, 0, 20, 88, 20, 1, 18, 0]);
  const group = header([143, 13, 160, 0, 3, 35, 0, 0, 61, 19, 0, 0, 90, 19, 0]);
  const rule = (width = 12) => header([143, 29, 160, 0, 3, 39, 0, 36, 0, 20, width,
    23, 0, 20, 46, 23, 0, 20, 28, 23, 0, 20, 28, 23, 0, 20, 28, 20, 1, 19, 0]);
  const body = header([143, 25, 160, 0, 3, 35, 0, 0, 13, 19, 0, 0, 46,
    19, 0, 0, 28, 19, 0, 0, 28, 19, 0, 0, 30, 19, 0]);
  const bottom = header([143, 33, 160, 0, 3, 39, 0, 36, 0, 20, 12, 21, 0, 20, 18,
    22, 0, 20, 26, 21, 0, 20, 28, 21, 0, 20, 28, 21, 0, 20, 28, 20, 1, 19, 0]);
  const border = head => [...head, ...cell(0, 2), 14];
  const line = values => [...body, ...cell(0, 2), ...cell(6, 18, values[0], 3), ...cell(20, 66, values[1], 3),
    ...cell(68, 96, values[2], 3), ...cell(98, 126, values[3], 3), ...cell(128, 158, values[4], 3), 14];
  const makeInput = separator => fixture(String.fromCharCode(...border(top), ...group, ...cell(0, 2),
    ...cell(6, 66, 'GROUP', 3), ...cell(68, 158, 'TOTAL'), 14, ...border(rule()),
    ...line(['A', 'B', 'C', 'D', 'E']), ...border(rule(separator)), ...line(['1', '', '', '', '']),
    ...border(rule()), ...line(['2', '', '', '', '']), ...border(bottom),
    ...group, ...cell(0, 2), ...cell(6, 66, 'Z', 3), ...cell(68, 158), 14));
  const result = convertJtd(makeInput(12));
  assert.match(result.markdown, /\| GROUP \| ←M← \| TOTAL \| ←M← \| ←M← \|/);
  assert.match(result.markdown, /\| A \| B \| C \| D \| E \|\n\| 1 \|/);
  assert.match(result.markdown, /Z\n+$/);
  assert.doesNotMatch(convertJtd(makeInput(0)).markdown, /\| GROUP \| ←M← \| TOTAL \|/);
});

test('keeps form labels and values within their ruled two-column bands', () => {
  const header = geometry => {
    const row = [28, 16, 0, 0, 2, 3, 0, 76, 0, ...geometry, 65535, 0, 0, 0, 16, 31];
    row[2] = row[row.length - 4] = row.length;
    return row;
  };
  const cell = (left, right, text = '', flags = 255) => [28, 48, 12, 0, left, right, flags, 0, 12, 0, 48, 31,
    ...Array.from(text, char => char.charCodeAt(0))];
  const outer = header([143, 9, 152, 0, 2, 8, 145, 8, 1, 0, 0]);
  const line = (left, right, rule = 8) => [...header([143, 13, 152, 0, 2, 27, 0, rule, 52,
    27, 0, 8, 92, 19, 0]), ...cell(0, 2), ...cell(4, 56, left, 0), ...cell(58, 150, right, 2), 14];
  const makeInput = rule => fixture(String.fromCharCode(...outer, ...cell(0, 152, '\n'), 14,
    ...line('A', '1'), ...line('B', '2', rule), ...line('C', '3'), ...line('D', '4'), ...line('E', '5'), ...outer, ...cell(0, 152, '\n'), 14, 90));
  const result = convertJtd(makeInput(8));
  assert.match(result.markdown, /\| A \| 1 \|\n\| B \| 2 \|\n\| C \| 3 \|/);
  assert.match(result.markdown, /Z\n$/);
  assert.doesNotMatch(convertJtd(makeInput(0)).markdown, /\| A \| 1 \|\n\| B \| 2 \|/);
  const pageTop = header([143, 7, 152, 0, 2, 8, 147, 0, 0]);
  const paragraph = [28, 16, 10, 0, 65535, 0, 10, 0, 16, 31, 10];
  const continued = fixture(String.fromCharCode(...pageTop, ...cell(0, 152, '\n'), 14,
    ...line('A', '1'), ...line('B', '2'), ...line('C', '3'), ...line('D', '4'), ...line('E', '5'), ...line('F', '6'),
    ...paragraph, ...pageTop, ...cell(0, 152, '\n'), 14, 90));
  assert.match(convertJtd(continued).markdown, /\| A \| 1 \|\n\| B \| 2 \|/);
  const noNextPage = fixture(String.fromCharCode(...pageTop, ...cell(0, 152, '\n'), 14,
    ...line('A', '1'), ...line('B', '2'), ...line('C', '3'), ...line('D', '4'), ...line('E', '5'), ...line('F', '6'), 90));
  assert.doesNotMatch(convertJtd(noNextPage).markdown, /\| A \| 1 \|\n\| B \| 2 \|/);
  const marker = [...header([143, 15, 152, 0, 1, 36, 0, 39, 0, 0, 52, 19, 0, 0, 92, 19, 0]),
    ...cell(6, 56), ...cell(58, 150), 14];
  const split = (width = 47) => [...header([143, 17, 152, 0, 2, 27, 0, 8, 3, 8, 0, 8, width,
    27, 0, 8, 92, 19, 0]), ...cell(0, 2), ...cell(4, 56, 'D', 0), ...cell(58, 150, '4', 2), 14];
  const followingText = [28, 16, 10, 0, 65535, 0, 10, 0, 16, 31, 90];
  const lastPage = width => fixture(String.fromCharCode(...pageTop, ...cell(0, 152, '\n'), 14,
    ...line('A', '1'), ...line('B', '2'), ...marker, ...line('C', '3'), ...split(width), ...line('E', '5'),
    ...paragraph, ...followingText));
  assert.match(convertJtd(lastPage()).markdown, /\| C \| 3 \|\n\| D \| 4 \|/);
  assert.match(convertJtd(lastPage()).markdown, /Z\n$/);
  assert.doesNotMatch(convertJtd(lastPage(46)).markdown, /\| C \| 3 \|\n\| D \| 4 \|/);
});

test('ends a short fields table before a full-width form heading', () => {
  const header = geometry => {
    const row = [28, 16, 0, 0, ...geometry, 65535, 0, 0, 0, 16, 31];
    row[2] = row[row.length - 4] = row.length;
    return row;
  };
  const cell = (left, right, text = '') => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31,
    ...Array.from(text, char => char.charCodeAt(0))];
  const border = style => header([143, 17, 152, 0, 0, style, 0, 20, 48, style, 0, 20, 92, 20, 3, style - 4, 0, 0, 1]);
  const bottom = width => header([143, 15, 152, 0, 0, 23, 0, 20, 48, 21, 0, 20, width, 19, 0, 0, 1]);
  const body = header([143, 15, 152, 0, 0, 19, 0, 0, 48, 19, 0, 0, 96, 19, 0, 0, 1]);
  const heading = header([143, 11, 152, 0, 0, 19, 0, 0, 146, 19, 0, 0, 1]);
  const edge = head => [...head, ...cell(150, 152), 14];
  const row = (a, b) => [...body, ...cell(2, 50, a), ...cell(52, 148, b), ...cell(150, 152), 14];
  const makeInput = width => fixture(String.fromCharCode(...edge(border(22)), ...row('A', '1'), ...edge(border(23)),
    ...row('B', '2'), ...edge(bottom(width)), ...heading, ...cell(2, 148, 'Z'), ...cell(150, 152), 14));
  const result = convertJtd(makeInput(96));
  assert.match(result.markdown, /\| A \| 1 \|\n\| B \| 2 \|/);
  assert.match(result.markdown, /Z\n+$/);
  assert.doesNotMatch(convertJtd(makeInput(95)).markdown, /\| A \| 1 \|\n\| B \| 2 \|/);
});

test('restores two-column prefixed forms across horizontal rules', () => {
  const header = geometry => {
    const row = [28, 16, 0, 0, 2, 3, 0, 76, 0, ...geometry, 65535, 0, 0, 0, 16, 31];
    row[2] = row[row.length - 4] = row.length;
    return row;
  };
  const cell = (left, right, text = '', flags = 255) => [28, 48, 12, 0, left, right, flags, 0, 12, 0, 48, 31,
    ...Array.from(text, char => char.charCodeAt(0))];
  const top = header([143, 11, 152, 0, 0, 8, 144, 8, 1, 8, 2, 0, 0]);
  const plain = header([143, 13, 152, 0, 0, 19, 0, 0, 36, 19, 0, 0, 110, 19, 0]);
  const bottom = width => header([143, 17, 152, 0, 0, 27, 0, 8, 36, 27, 0, 8, width, 8, 1, 8, 2, 19, 0]);
  const row = (head, a, b) => [...head, ...cell(2, 38, a, 0), ...cell(40, 150, b, 2), 14];
  const makeInput = width => fixture(String.fromCharCode(...top, ...cell(0, 152), 14,
    ...row(plain, '', ''), ...row(bottom(105), 'A', '1'), ...row(plain, '', ''),
    ...row(bottom(width), 'B', '2'), ...row(plain, '', ''), ...row(bottom(105), 'C', '3'), 90));
  const result = convertJtd(makeInput(105));
  assert.match(result.markdown, /\| A \| 1 \|\n\| B \| 2 \|\n\| C \| 3 \|/);
  assert.match(result.markdown, /Z\n$/);
  assert.doesNotMatch(convertJtd(makeInput(104)).markdown, /\| A \| 1 \|\n\| B \| 2 \|/);
});

test('restores a final multiline form field only with matching enclosing rules', () => {
  const header = geometry => {
    const row = [28, 16, 0, 0, ...geometry, 65535, 0, 0, 0, 16, 31];
    row[2] = row[row.length - 4] = row.length;
    return row;
  };
  const cell = (left, right, text = '') => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31,
    ...Array.from(text, char => char.charCodeAt(0))];
  const top = header([143, 23, 152, 0, 0, 23, 0, 20, 4, 21, 0, 20, 42,
    22, 0, 20, 24, 21, 0, 20, 70, 19, 0, 0, 1]);
  const body = header([143, 15, 152, 0, 0, 19, 0, 0, 48, 19, 0, 0, 96, 19, 0, 0, 1]);
  const bottom = width => header([143, 15, 152, 0, 0, 21, 0, 20, 48, 21, 0, 20, width, 17, 0, 0, 1]);
  const row = (a, b) => [...body, ...cell(2, 50, a), ...cell(52, 148, b), ...cell(150, 152), 14];
  const makeInput = width => fixture(String.fromCharCode(...top, ...cell(150, 152), 14,
    ...row('LABEL', 'VALUE'), ...row('', 'MORE'), ...row('', ''), ...bottom(width), ...cell(150, 152), 14));
  const result = convertJtd(makeInput(96));
  assert.match(result.markdown, /\| LABEL \| VALUE MORE \|/);
  assert.doesNotMatch(convertJtd(makeInput(95)).markdown, /\| LABEL \| VALUE MORE \|/);
});

test('restores opening form fields only until the column layout changes', () => {
  const header = geometry => {
    const row = [28, 16, 0, 0, ...geometry, 65535, 0, 0, 0, 16, 31];
    row[2] = row[row.length - 4] = row.length;
    return row;
  };
  const cell = (left, right, text = '', flags = 3) => [28, 48, 12, 0, left, right, flags, 0, 12, 0, 48, 31,
    ...Array.from(text, char => char.charCodeAt(0))];
  const underlined = header([143, 15, 160, 0, 3, 35, 0, 0, 45, 27, 0, 8, 104, 8, 1, 19, 0]);
  const plain = header([143, 13, 160, 0, 3, 35, 0, 0, 45, 19, 0, 0, 106, 19, 0]);
  const close = width => header([143, 15, 160, 0, 3, 43, 0, 8, 45, 27, 0, 8, width, 8, 1, 19, 0]);
  const shortClose = header([143, 13, 160, 0, 3, 43, 0, 8, 45, 27, 0, 8, 106, 19, 0]);
  const next = header([143, 17, 160, 0, 3, 35, 0, 0, 19, 27, 0, 8, 90, 8, 0, 8, 40, 19, 0]);
  const row = (head, a, b) => [...head, ...cell(0, 2, '', 255), ...cell(6, 50, a), ...cell(52, 158, b), 14];
  const makeInput = width => fixture(String.fromCharCode(...row(underlined, 'A', '1'), ...row(plain, 'B', ''),
    ...row(close(104), '', ''), ...row(underlined, 'C', '2'), ...row(plain, 'D', ''),
    ...row(close(width), '', ''), ...row(shortClose, 'E', '3'),
    ...next, ...cell(0, 2, '', 255), ...cell(6, 24, ''), ...cell(26, 158, 'Z'), 14));
  const result = convertJtd(makeInput(104));
  assert.match(result.markdown, /\| A B \| 1 \|\n\| C D \| 2 \|\n\| E \| 3 \|/);
  assert.match(result.markdown, /Z\n+$/);
  assert.doesNotMatch(convertJtd(makeInput(103)).markdown, /\| A B \| 1 \|\n\| C D \| 2 \|/);
});

test('preserves merged labels above repeated form entries', () => {
  const header = geometry => {
    const row = [28, 16, 0, 0, ...geometry, 65535, 0, 0, 0, 16, 31];
    row[2] = row[row.length - 4] = row.length;
    return row;
  };
  const cell = (left, right, text = '', flags = 3) => [28, 48, 12, 0, left, right, flags, 0, 12, 0, 48, 31,
    ...Array.from(text, char => char.charCodeAt(0))];
  const top = header([143, 17, 160, 0, 3, 35, 0, 0, 19, 27, 0, 8, 90, 8, 0, 8, 40, 19, 0]);
  const line = (i, width = 66) => header([143, 23, 160, 0, 3, i === 4 ? 43 : 35, 0, i === 4 ? 8 : 0, 19,
    i === 0 || i === 4 ? 27 : 19, 0, i === 0 || i === 4 ? 8 : 0, 22, 27, 0, 8, width,
    8, 0, 8, 36, 8, 3, 19, 0]);
  const row = (i, width) => [...line(i, width), ...cell(0, 2, '', 255), ...cell(6, 24, i === 1 ? 'PARENT' : ''),
    ...cell(26, 48, i === 0 ? 'MAIN' : ''), ...cell(50, 158, String(i + 1)), 14];
  const next = header([143, 15, 160, 0, 3, 43, 0, 8, 43, 27, 0, 8, 106, 8, 1, 19, 0]);
  const makeInput = width => fixture(String.fromCharCode(...top, ...cell(0, 2, '', 255), ...cell(6, 24),
    ...cell(26, 158, 'HEADER'), 14, ...row(0, 66), ...row(1, 66), ...row(2, width), ...row(3, 66), ...row(4, 66),
    ...next, ...cell(0, 2, '', 255), ...cell(6, 48, 'Z'), ...cell(50, 158), 14));
  const result = convertJtd(makeInput(66));
  assert.match(result.markdown, /\| PARENT \| HEADER \| ←M← \|/);
  assert.match(result.markdown, /\| ↑M↑ \| MAIN \| 1 \|\n\| ↑M↑ \| ↑M↑ \| 2 \|/);
  assert.match(result.markdown, /Z\n+$/);
  assert.doesNotMatch(convertJtd(makeInput(65)).markdown, /\| PARENT \| HEADER \| ←M← \|/);
});

test('keeps a spanning form label with its list of entries', () => {
  const header = geometry => {
    const row = [28, 16, 0, 0, ...geometry, 65535, 0, 0, 0, 16, 31];
    row[2] = row[row.length - 4] = row.length;
    return row;
  };
  const cell = (left, right, text = '', flags = 3) => [28, 48, 12, 0, left, right, flags, 0, 12, 0, 48, 31,
    ...Array.from(text, char => char.charCodeAt(0))];
  const plain = header([143, 13, 160, 0, 3, 35, 0, 0, 19, 19, 0, 0, 132, 19, 0]);
  const close = width => header([143, 15, 160, 0, 3, 43, 0, 8, 19, 27, 0, 8, width, 8, 1, 19, 0]);
  const footer = header([143, 21, 160, 0, 3, 35, 0, 0, 19, 19, 0, 0, 36, 19, 0, 0, 20, 19, 0, 0, 72, 19, 0]);
  const line = (head, label, value) => [...head, ...cell(0, 2, '', 255), ...cell(6, 24, label), ...cell(26, 158, value), 14];
  const foot = text => [...footer, ...cell(0, 2, '', 255), ...cell(6, 24, text), ...cell(26, 62), ...cell(64, 84), ...cell(86, 158), 14];
  const makeInput = width => fixture(String.fromCharCode(...line(plain, '', 'A'), ...line(plain, '', 'B'),
    ...line(plain, 'LABEL', 'C'), ...line(plain, '', 'D'), ...line(close(width), '', 'E'), ...foot(''), ...foot('Z')));
  const result = convertJtd(makeInput(130));
  assert.match(result.markdown, /\| LABEL \| A<br>B<br>C<br>D<br>E \|/);
  assert.match(result.markdown, /Z/);
  assert.doesNotMatch(convertJtd(makeInput(129)).markdown, /\| LABEL \| A<br>B<br>C<br>D<br>E \|/);
});

test('restores a ruled four-field strip without absorbing the following paragraph', () => {
  const header = geometry => {
    const row = [28, 16, 0, 0, ...geometry, 65535, 0, 0, 0, 16, 31];
    row[2] = row[row.length - 4] = row.length;
    return row;
  };
  const cell = (left, right, text = '', flags = 3) => [28, 48, 12, 0, left, right, flags, 0, 12, 0, 48, 31,
    ...Array.from(text, char => char.charCodeAt(0))];
  const plain = header([143, 21, 160, 0, 3, 35, 0, 0, 19, 19, 0, 0, 36, 19, 0, 0, 20, 19, 0, 0, 72, 19, 0]);
  const bottom = width => header([143, 23, 160, 0, 3, 37, 0, 20, 19, 21, 0, 20, 36, 21, 0, 20, 20, 21, 0, 20, width, 20, 1, 17, 0]);
  const line = values => [...plain, ...cell(0, 2, '', 255), ...cell(6, 24, values[0]),
    ...cell(26, 62, values[1]), ...cell(64, 84, values[2]), ...cell(86, 158, values[3]), 14];
  const makeInput = width => fixture(String.fromCharCode(...line(['', '', '', '']), ...line(['A', 'B', 'C', 'D']),
    ...bottom(width), ...cell(0, 2, '', 255), 14, 90));
  const result = convertJtd(makeInput(70));
  assert.match(result.markdown, /\| A \| B \| C \| D \|/);
  assert.match(result.markdown, /Z\n$/);
  assert.doesNotMatch(convertJtd(makeInput(69)).markdown, /\| A \| B \| C \| D \|/);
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
    ...paragraph([42, 6, 0, 2, 0, 100, 0, 102]), ...cell(0, 8, 73), ...cell(30, 40, 74), 14,
    ...paragraph([]), ...cell(0, 8, 75), 14));
  assert.equal(convertJtd(input).markdown, '| A | B | C | D |\n| --- | --- | --- | --- |\n| E |  |  | F |\n| G |  |  | H |\n| I |  |  | J |\n| K |  |  |  |\n');
});

test('warns for an unrendered multi-cell row but not a full-width ruled heading', () => {
  const header = [28, 16, 17, 0, 143, 5, 40, 0, 0, 0, 0, 65535, 0, 17, 0, 16, 31];
  const cell = (left, right, code) => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31, code];
  const warned = units => convertJtd(fixture(String.fromCharCode(...units))).warnings
    .some(warning => warning.includes('ruled table cells'));
  assert.equal(warned([...header, ...cell(0, 40, 65), 14]), false);
  assert.equal(warned([...header, ...cell(0, 18, 65), ...cell(20, 40, 66), 14]), true);
});

function insetForm({ shifted = false, margin = [], closed = true } = {}) {
  const line = (segments, cells) => {
    const geometry = [40, 0, 1, ...segments, 10];
    const length = geometry.length + 12;
    return [28, 16, length, 0, 143, geometry.length, ...geometry, 65535, 0, length, 0, 16, 31,
      ...cells.flatMap(([left, right, text]) => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31, ...text]), 14];
  };
  const rule = kind => line([kind, 0, 36, 12, kind, 0, 36, 14, kind - 4, 0, 0], [[30, 40, []]]);
  const row = (a, b, left = 16, tail = []) => line([35, 0, 0, 12, 35, 0, 0, 14, 35, 0, 0],
    [[4, 14, a], [left, 28, b], [29, 40, tail]]);
  const ruby = [28, 0, 12, 0, 5, 0, 0x205, 0x200, 12, 0, 0, 31,
    28, 1, 7, 0, 0, 3, 29, 65, 30, 5, 0, 1, 31,
    28, 1, 7, 0, 1, 0x82, 29, 97, 38, 30, 5, 0, 1, 31, 10];
  return fixture(String.fromCharCode(...rule(38), ...row(ruby, [66]), ...row([], [67]), ...rule(39),
    ...row([], [68], shifted ? 17 : 16, margin), ...row([], []), ...(closed ? rule(37) : []), 69));
}

test('restores inset form bands with ruby, wrapped labels and an empty outer margin', () => {
  const result = convertJtd(insetForm());
  assert.equal(result.markdown, [
    '| <ruby>A<rt>a&amp;</rt></ruby> | B<br>C |', '| --- | --- |', '|  | D |', '', 'E', '',
  ].join('\n'));
  assert.deepEqual(result.warnings, []);
});

test('preserves form text when columns shift, the margin contains data or the bottom rule is absent', () => {
  for (const options of [{ shifted: true }, { margin: [90] }, { closed: false }]) {
    const result = convertJtd(insetForm(options));
    assert.ok(!result.markdown.includes('| --- |'));
    assert.ok(result.markdown.includes('<ruby>A<rt>a&#38;</rt></ruby>'));
    assert.ok(result.markdown.includes('D'));
    if (options.margin) assert.ok(result.markdown.includes('Z'));
    assert.ok(result.warnings.some(warning => warning.includes('ruled table cells')));
  }
});

function extendedRow(prefix, spans, closed = false) {
  const geometry = [40, 0, 0];
  const cells = [];
  for (const [left, right, text, flag = 255] of spans) {
    geometry.push(closed ? 27 : 19, 0, closed ? 8 : 0, right - left);
    cells.push(28, 48, 12, 0, left, right, flag, 0, 12, 0, 48, 31, ...text);
  }
  geometry.push(19, 0);
  const length = 12 + prefix.length + geometry.length;
  return [28, 16, length, 0, ...prefix, 143, geometry.length, ...geometry,
    65535, 0, length, 0, 16, 31, ...cells, 14];
}

test('recovers damaged markers only in a repeated ruled layout and retains the warning', () => {
  const first = extendedRow([], [[2, 10, [65]], [12, 20, [66]], [22, 38, [67]]]);
  const damaged = extendedRow([], [[2, 10, [68, 31]], [12, 20, [0x3000, 31]], [22, 38, [0x96fb, 0x8a71]]]);
  // A displaced marker can follow the cell text, or be absent altogether.
  damaged[damaged.indexOf(68) - 1] = 68;
  damaged[damaged.indexOf(0x3000) - 1] = 0x25cb;
  damaged[damaged.indexOf(0x96fb) - 1] = 0x96fb;
  const last = extendedRow([], [[2, 10, [0x8005]], [12, 20, [69]], [22, 38, [70]]]);
  last[last.indexOf(0x8005) - 1] = 10;
  const convert = (...rows) => convertJtd(fixture(String.fromCharCode(...rows.flat())));
  const result = convert(first, damaged, last, 71);
  assert.equal(result.markdown, [
    '| A | B | C |', '| --- | --- | --- |', '| D | 　 | 電話 |', '| 者 | E | F |', '', 'G', '',
  ].join('\n'));
  assert.deepEqual(result.warnings, ['Recovered text after a ruled cell with a damaged closing marker; check against the source.']);

  const shifted = extendedRow([], [[2, 10, [65]], [13, 20, [66]], [22, 38, [67]]]);
  const fallback = convert(shifted, damaged);
  assert.ok(!fallback.markdown.includes('|'));
  assert.ok(fallback.markdown.includes('電話'));
  assert.ok(fallback.warnings.some(warning => warning.includes('ruled table cells')));
  const unknown = damaged.slice();
  unknown[unknown.indexOf(68)] = 69;
  assert.throws(() => convert(first, unknown), /Unsupported or malformed text record/);
});

test('ends a blank writing grid before the next full-width prompt', () => {
  const prompt = code => extendedRow([], [[2, 38, [code]]], true);
  const blank = extendedRow([], [[2, 10, []], [12, 38, []]], true);
  const convert = (...rows) => convertJtd(fixture(String.fromCharCode(...rows.flat())));
  const result = convert(prompt(65), blank, blank, prompt(66), prompt(67));
  assert.equal(result.markdown, '| A | ←M← |\n| --- | --- |\n|  |  |\n|  |  |\n\nB\nC\n\n');
  assert.deepEqual(result.warnings, []);

  const shifted = extendedRow([], [[2, 9, []], [12, 38, []]], true);
  assert.match(convert(prompt(65), blank, shifted, prompt(66)).markdown, /\| B \| ←M← \|/);
  const filled = extendedRow([], [[2, 10, [68]], [12, 38, []]], true);
  assert.match(convert(prompt(65), blank, filled, prompt(66)).markdown, /\| B \| ←M← \|/);
  assert.match(convert(prompt(65), blank, prompt(66)).markdown, /\| B \| ←M← \|/);
});

test('keeps plain inset lines as prose but warns for partial spans', () => {
  const line = right => extendedRow([], [[2, right, [65, 10, 66]]]);
  const convert = right => convertJtd(fixture(String.fromCharCode(...line(right))));
  assert.equal(convert(38).markdown, 'A\n\nB\n\n');
  assert.deepEqual(convert(38).warnings, []);
  assert.ok(convert(36).warnings.some(warning => warning.includes('ruled table cells')));
});

test('preserves padded prose and visible fields around adjacent ruled grids', () => {
  const field = [28, 0, 12, 0, 7, 48, 0x20d, 0, 12, 0, 0, 31,
    28, 1, 7, 0, 0, 3, 29, 65, 124, 30, 5, 0, 1, 31];
  const prose = extendedRow([32, 4, 5, 0, 5, 0, 36, 1, 2], [[2, 38, [80, 10]]]);
  const first = extendedRow([36, 1, 0], [[2, 20, [...field, 66]], [22, 38, [67], 1]]);
  const last = extendedRow([32, 4, 5, 0, 5, 0, 36, 1, 0], [[2, 20, [68]], [22, 38, [69]]], true);
  const next = extendedRow([], [[2, 12, [70]], [14, 38, [71]]]);
  const result = convertJtd(fixture(String.fromCharCode(...prose, ...first, ...last, ...next, ...next, ...prose)));
  assert.equal(result.markdown, [
    'P', '', '| A\\|B | C |', '| --- | --- |', '| D | E |', '',
    '| F | G |', '| --- | --- |', '| F | G |', '', 'P', '',
  ].join('\n'));
  assert.ok(!result.warnings.some(warning => warning.includes('ruled table cells')));
});

test('keeps the fallback warning for an unsupported field in a ruled row', () => {
  const row = extendedRow([], [[2, 20, [65]], [22, 38, [66]]]);
  const unknown = [28, 0, 12, 0, 7, 48, 0x20d, 0, 12, 0, 0, 31,
    28, 1, 7, 0, 0, 3, 29, 67, 30, 5, 0, 2, 31];
  const result = convertJtd(fixture(String.fromCharCode(...row,
    ...extendedRow([], [[2, 20, unknown], [22, 38, [68]]]))));
  assert.ok(result.warnings.some(warning => warning.includes('ruled table cells')));
  assert.match(result.markdown, /CD/);
});

test('joins a narrow vertical heading only between horizontal rules', () => {
  const row = (label, item, closed = false) => extendedRow([], [
    [2, 6, label ? [label.charCodeAt(0), 10] : []],
    [8, 38, Array.from(item, c => c.charCodeAt(0))],
  ], closed);
  const convert = rows => convertJtd(fixture(String.fromCharCode(...rows.flat()))).markdown;
  const top = row('', '区分', true);
  const body = [row('', '備品'), row('対', ''), row('', ''), row('象', '旅費'), row('費', '')];
  const bottom = row('', '', true);
  const result = convert([top, ...body, bottom]);
  assert.match(result, /対象費 \| 備品/);
  assert.equal(result.match(/↑M↑/g)?.length, 5);
  assert.doesNotMatch(convert([top, ...body]), /↑M↑/);
  const codes = [row('甲', '東京'), row('乙', '大阪'), row('丙', '京都', true)];
  assert.doesNotMatch(convert([top, row('', '備品'), ...codes]), /↑M↑/);
  assert.doesNotMatch(convert([top, ...body, row('A', '', true)]), /↑M↑/);
});

function convertTwoColumnLabel(lastLine) {
  const cell = (left, right, text) => [left, right, Array.from(text, c => c.charCodeAt(0))];
  const row = (label, items, closed = false) => extendedRow([], [
    cell(2, 10, label),
    ...[12, 20, 28, 36].map((left, i) => cell(left, left + 6, items[i] ?? '')),
  ], closed);
  const headings = ['商品名', '販売数', '仕入量', '在庫数'];
  const rows = [
    ...[0, 1, 2].map(i => row('', headings.map(title => title[i]))),
    row('', []), row('地域', [], true),
    row('　　', 'A'), row('東千', 'B'), row('京葉', 'C'), row(lastLine, 'D', true),
  ];
  return convertJtd(fixture(String.fromCharCode(...rows.flat()))).markdown;
}

test('reads two vertical label columns top to bottom, left column first', () => {
  const markdown = convertTwoColumnLabel('都県');
  assert.deepEqual(markdown.trimEnd().split('\n').slice(2), [
    '| 東京都千葉県 | A |  |  |  |',
    '| ↑M↑ | B |  |  |  |',
    '| ↑M↑ | C |  |  |  |',
    '| ↑M↑ | D |  |  |  |',
  ]);
});

for (const [column, lastLine] of [['left', '　県'], ['right', '都　']]) {
  test(`keeps vertical label rows separate when the ${column} column has only two characters`, () => {
    const markdown = convertTwoColumnLabel(lastLine);
    assert.deepEqual(markdown.trimEnd().split('\n').slice(2), [
      '| 　　 | A |  |  |  |',
      '| 東千 | B |  |  |  |',
      '| 京葉 | C |  |  |  |',
      `| ${lastLine} | D |  |  |  |`,
    ]);
  });
}

test('excludes an empty double border row from the vertical heading', () => {
  const row = (letter, label) => extendedRow([], [
    [0, 8, []], [12, 16, letter ? [letter.charCodeAt(0)] : []],
    [18, 36, Array.from(label, c => c.charCodeAt(0))], [40, 48, []],
  ]);
  const border = [28, 16, 27, 0, 143, 15, 48, 0, 9, 39, 0, 36, 5, 22, 0, 36, 19, 35, 0, 0, 8,
    65535, 0, 27, 0, 16, 31, ...extendedRow([], [[0, 8, []], [40, 48, []]]).slice(-25)];
  const units = [...border, ...row('', ''), ...row('経', '旅費'), ...row('', ''),
    ...row('費', '備品'), ...row('額', ''), ...border];
  const result = convertJtd(fixture(String.fromCharCode(...units)));
  assert.match(result.markdown, /経費額/);
  assert.equal(result.markdown.match(/↑M↑/g)?.length, 4);
  assert.ok(!result.warnings.some(warning => warning.includes('ruled table cells')));
});

test('distinguishes a legacy full-width spacer from unrendered data', () => {
  const header = [28, 16, 27, 0, 0, 1, 39, 2, 3, 0, 81, 0, 143, 7, 162, 0, 0,
    8, 159, 0, 0, 65535, 0, 27, 0, 16, 31];
  const convert = (right, text) => convertJtd(fixture(String.fromCharCode(
    ...header, 28, 48, 12, 0, 0, right, 255, 0, 12, 0, 48, 31, text, 14)));
  const warned = result => result.warnings.some(warning => warning.includes('ruled table cells'));
  assert.equal(warned(convert(162, 10)), false);
  assert.equal(warned(convert(160, 10)), true);
  const data = convert(162, 65);
  assert.equal(warned(data), true);
  assert.match(data.markdown, /A/);
});

test('reports only referenced vector frames once, with and without image export', () => {
  const ref = id => String.fromCharCode(28, 0, 14, 0, 48, 65535, 0x507, 18, id, 0, 14, 0, 0, 31);
  const file = CFB.read(fixture('前' + ref(0) + ref(2) + ref(2) + ref(3) + '後'), { type: 'buffer' });
  const frame = (id, kind) => {
    const record = Buffer.alloc(60);
    record.writeUInt16BE(0x102, 0);
    record.writeUInt16BE(56, 2);
    record.writeUInt32BE(id, 4);
    record.writeUInt16BE(kind, 8);
    return record;
  };
  CFB.utils.cfb_add(file, '/Frame', Buffer.concat([
    Buffer.alloc(8), frame(0, 4), frame(2, 4), frame(3, 2), frame(5, 4),
  ]));
  CFB.utils.cfb_add(file, '/FigureData/main_data/FDMVector', Buffer.alloc(64, 1));
  const input = CFB.write(file, { type: 'buffer' });
  for (const options of [{}, { imagePath: () => 'unused.png' }]) {
    const result = convertJtd(input, options);
    assert.equal(result.markdown, '前後\n');
    assert.deepEqual(result.images, []);
    assert.deepEqual(result.warnings, []);
    assert.deepEqual(result.notices.filter(message => message.includes('frame IDs')),
      ['Unsupported vector drawings skipped (frame IDs: 0, 2).']);
  }
});

test('renders indexed horizontal strokes at body references and rejects inconsistent geometry', () => {
  const ref = id => String.fromCharCode(28, 0, 14, 0, 48, 65535, 0x507, 18, id, 0, 14, 0, 0, 31);
  const file = CFB.read(fixture('前' + ref(0) + ref(2) + '後'), { type: 'buffer' });
  const frames = Buffer.alloc(16 + 2 * 60);
  frames.writeUInt32BE(0x01010004, 8);
  frames.writeUInt32BE(2, 12);
  const index = Buffer.alloc(26 + 2 * 22);
  const vectors = Buffer.alloc(64);
  index.writeUInt16BE(0x030b, 0);
  index.writeUInt32BE(2, 22);
  for (let i = 0; i < 2; i++) {
    const frame = 16 + i * 60;
    frames.writeUInt32BE(0x01020038, frame);
    frames.writeUInt32BE(i * 2, frame + 4);
    frames.writeUInt16BE(4, frame + 8);
    frames.writeUInt32BE(i + 1, frame + 10);
    frames.writeUInt32BE(1003, frame + 34);
    frames.writeUInt32BE(20, frame + 38);
    const entry = 26 + i * 22;
    const x = -1000 + i * 500;
    index.writeUInt32BE(i * 32, entry);
    index.writeUInt16BE(256, entry + 4);
    [x - 4, x + 397, -24, -16].forEach((v, j) => index.writeInt32BE(v, entry + 6 + j * 4));
    vectors.writeUInt32BE(0x01000160, i * 32);
    vectors.writeUInt16BE(32, i * 32 + 4);
    vectors.writeUInt16BE(8, i * 32 + 8);
    [x, -20, x + 393, -20].forEach((v, j) => vectors.writeInt32BE(v, i * 32 + 16 + j * 4));
  }
  CFB.utils.cfb_add(file, '/Frame', frames);
  CFB.utils.cfb_add(file, '/FigureData/main_data/FDMIndex', index);
  const entry = CFB.utils.cfb_add(file, '/FigureData/main_data/FDMVector', vectors);
  const convert = () => convertJtd(CFB.write(file, { type: 'buffer' }));
  const result = convert();
  assert.equal(result.markdown, '前───　───後\n');
  assert.deepEqual(result.warnings, []);
  assert.ok(result.notices.some(message => message.includes('Horizontal vector lines')));

  const diagonal = Buffer.from(vectors);
  diagonal.writeInt32BE(-10, 60);
  entry.content = diagonal;
  const mixed = convert();
  assert.equal(mixed.markdown, '前───後\n');
  assert.deepEqual(mixed.warnings, []);
  assert.ok(mixed.notices.includes('Unsupported vector drawings skipped (frame IDs: 2).'));
  entry.content = vectors.subarray(0, 31);
  entry.size = entry.content.length;
  const truncated = convert();
  assert.equal(truncated.markdown, '前後\n');
  assert.match(truncated.warnings[0], /truncated .*frame IDs: 0, 2\)/);
});
