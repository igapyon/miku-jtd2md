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
test('extracts Japanese text and paragraphs from synthetic JTD stream',()=>{const r=convertJtd(fixture('こんにちは\n世界'));assert.equal(r.markdown,'こんにちは\n\n世界\n');assert.deepEqual(r.warnings, []);assert.match(r.notices[0], /^Experimental extraction:/);});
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
  assert.match(result.notices[0], /^Experimental extraction:/);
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
