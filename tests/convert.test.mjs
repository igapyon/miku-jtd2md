import { readFileSync } from 'node:fs';

import test from 'node:test';
import assert from 'node:assert/strict';
import CFB from 'cfb';
import { convertJtd } from '../dist/index.js';
import { readRuledTable } from '../dist/ruled-table.js';
function fixture(text) {
 const units=Array.from(text, c=>c.charCodeAt(0));
 const t=Buffer.alloc(12+units.length*2);t.write('TextV.01');t.writeUInt32BE(units.length,8);units.forEach((v,i)=>t.writeUInt16BE(v,12+i*2));
 const blocks=Math.ceil(t.length/256), n=20+blocks*256+20+blocks*4+4, s=Buffer.alloc(n);s.write('SsmgV.01');s.writeUInt32BE(1,8);s.writeUInt32BE(256,12);s.writeUInt32BE(blocks,16);t.copy(s,20);let p=20+blocks*256;s.writeUInt32BE(t.length,p+8);s.writeUInt32BE(blocks,p+12);s.writeUInt32BE(blocks,p+16);for(let i=0;i<blocks;i++)s.writeUInt32BE(i,p+20+4*i);
 const f=CFB.utils.cfb_new();CFB.utils.cfb_add(f,'/DocumentText',s);return CFB.write(f,{type:'buffer'});
}
function gif89a() {
 return Buffer.from([
  ...Buffer.from('GIF89a'),
  1, 0, 1, 0, 0x80, 0, 0,
  0, 0, 0, 255, 255, 255,
  0x21, 0xfe, 3, 0x41, 0x42, 0x43, 0,
  0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0,
  2, 2, 0x44, 0x01, 0, 0x3b,
 ]);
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

test('extracts a structurally complete GIF from an embedded payload wrapper', () => {
 const input = readFileSync(new URL('./fixtures/jtd/word-image-alt-text-basic-02.jtd', import.meta.url));
 const file = CFB.read(input, { type: 'buffer' });
 const entry = CFB.find(file, '/EmbedItems/Embedding 2/Contents');
 const gif = gif89a();
 entry.content = Buffer.concat([Buffer.from('09000100', 'hex'), gif, Buffer.alloc(48)]);
 const result = convertJtd(CFB.write(file, { type: 'buffer' }), {
  imagePath: image => `assets/image${image.index + 1}.${image.extension}`,
 });
 assert.deepEqual(result.images.map(image => image.extension), ['jpg', 'gif']);
 assert.deepEqual(result.images[1].data, gif);
 assert.match(result.markdown, /!\[\]\(assets\/image1\.jpg\)[\s\S]*!\[\]\(assets\/image2\.gif\)[\s\S]*After image/);
 assert.deepEqual(result.warnings, []);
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
  for (const invalidId of [1, 0xffffffff]) {
    bytes.writeUInt32BE(invalidId, parent + 4);
    frame.content = bytes;
    const mismatched = convertJtd(CFB.write(file, { type: 'buffer' }));
    assert.ok(mismatched.warnings.some(warning => warning.includes('frame IDs do not match')));
    assert.doesNotMatch(mismatched.markdown, /^\| ---/m);
    for (const text of ['A1', 'A2', 'B2', 'C3']) {
      assert.ok(mismatched.markdown.includes(text));
    }
  }

  bytes.writeUInt32BE(0, parent + 4);
  frame.content = bytes;
  CFB.utils.cfb_add(file, '/EmbedItems/EmbeddingInfo', Buffer.from([1]));
  const appended = convertJtd(CFB.write(file, { type: 'buffer' }));
  assert.ok(appended.warnings.some(warning => warning.includes('appended at the end')));
  assert.equal(appended.markdown.match(/B2/g)?.length, 1);
});

test('assigns table cells by text-box ID when frame records are reordered', () => {
  const input = readFileSync(new URL('./fixtures/jtd/word-table-merged-cell-basic.jtd', import.meta.url));
  const ordered = convertJtd(input);
  const file = CFB.read(input, { type: 'buffer' });
  const frame = CFB.find(file, '/Frame');
  const bytes = Buffer.from(frame.content);
  const start = bytes.indexOf(Buffer.from('01020038000000000002', 'hex'));
  assert.ok(start >= 0);
  const records = [];
  let end = start;
  for (let i = 0; i < 3; i++) {
    assert.equal(bytes.readUInt16BE(end), 0x102);
    const next = end + 4 + bytes.readUInt16BE(end + 2);
    records.push(bytes.subarray(end, next));
    end = next;
  }
  frame.content = Buffer.concat([bytes.subarray(0, start), ...records.reverse(), bytes.subarray(end)]);
  const reordered = convertJtd(CFB.write(file, { type: 'buffer' }));
  assert.equal(reordered.markdown, ordered.markdown);
  assert.deepEqual(reordered.warnings, ordered.warnings);
});

test('requires the parent box to reference each child before assigning table cells', () => {
  const input = readFileSync(new URL('./fixtures/jtd/word-table-merged-cell-basic.jtd', import.meta.url));
  for (const childId of [undefined, 0, 2, 9]) {
    const file = CFB.read(input, { type: 'buffer' });
    const stream = CFB.find(file, '/LayoutBoxText');
    const bytes = Buffer.from(stream.content);
    // The parent is the only part containing this complete reference to child 1.
    const ref = Buffer.from('001c0000000e00000030ffff0507001200010000000e00000000001f', 'hex');
    const position = bytes.indexOf(ref);
    assert.ok(position >= 0);
    assert.equal(bytes.indexOf(ref, position + ref.length), -1);
    if (childId === undefined) bytes.fill(0, position, position + ref.length);
    else bytes.writeUInt16BE(childId, position + 16);
    stream.content = bytes;
    const result = convertJtd(CFB.write(file, { type: 'buffer' }));
    assert.doesNotMatch(result.markdown, /^\| ---/m);
    assert.match(result.markdown, /A3[\s\S]*A2[\s\S]*A1[\s\S]*C1/);
    assert.ok(result.warnings.some(warning => warning.includes('appended in part ID order')));
  }
});

test('uses individual body references even when the text-box IDs are consecutive', () => {
  const input = readFileSync(new URL('./fixtures/jtd/word-table-merged-cell-basic.jtd', import.meta.url));
  const source = CFB.read(input, { type: 'buffer' });
  const ref = id => String.fromCharCode(28, 0, 14, 0, 48, 65535, 0x507, 18, id, 0, 14, 0, 0, 31);
  const ids = [8, 7, 6, 5, 4, 3, 2, 1];
  function convert(body) {
    const file = CFB.read(fixture(body), { type: 'buffer' });
    for (const path of ['/Frame', '/LayoutBoxText']) {
      CFB.utils.cfb_add(file, path, CFB.find(source, path).content);
    }
    return convertJtd(CFB.write(file, { type: 'buffer' }));
  }

  const result = convert('前' + ids.map(ref).join('間') + '後');
  assert.equal(result.markdown, [
    '前', 'C1', '間', 'C2', '間', 'C3', '間', 'B1', '間', 'B2',
    '間', 'A1', '間', 'A2', '間', 'A3', '後',
  ].join('\n\n') + '\n');
  assert.deepEqual(result.warnings, []);

  const ambiguous = convert('前' + ids.map(ref).join('間') + ref(1) + '後');
  assert.match(ambiguous.markdown, /^前間.*後\n\n\| A1 \| A2 \| A3 \|/);
  assert.ok(ambiguous.warnings.some(warning => warning.includes('body reference could not be identified')));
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

test('skips a short unrelated frame record while retaining the text-box table', () => {
  const input = readFileSync(new URL('./fixtures/jtd/word-table-merged-cell-basic.jtd', import.meta.url));
  const expected = convertJtd(input);
  const file = CFB.read(input, { type: 'buffer' });
  const entry = CFB.find(file, '/Frame');
  const bytes = Buffer.from(entry.content);
  // A six-byte payload carries the ID but has no object-type or geometry fields.
  const short = Buffer.from('010200060000ffff0000', 'hex');
  entry.content = Buffer.concat([bytes.subarray(0, 8), short, bytes.subarray(8)]);
  const actual = convertJtd(CFB.write(file, { type: 'buffer' }));
  assert.equal(actual.markdown, expected.markdown);
  assert.deepEqual(actual.warnings, expected.warnings);
});

test('reports an unsupported image payload while preserving other images and body text', () => {
  const input = readFileSync(new URL('./fixtures/jtd/word-image-alt-text-basic-02.jtd', import.meta.url));
  const original = convertJtd(input, { imagePath: image => `assets/${image.index}.${image.extension}` });
  const file = CFB.read(input, { type: 'buffer' });
  const entry = CFB.find(file, '/EmbedItems/Embedding 2/Contents');
  // Keep the complete image blocks but remove the GIF trailer.
  entry.content = Buffer.concat([Buffer.from('09000100', 'hex'), gif89a().subarray(0, -1), Buffer.alloc(48)]);
  const result = convertJtd(CFB.write(file, { type: 'buffer' }), {
    imagePath: image => `assets/${image.index}.${image.extension}`,
  });
  assert.deepEqual(result.images.map(image => image.extension), ['jpg']);
  assert.match(result.markdown, /!\[\]\(assets\/0.jpg\)/);
  assert.doesNotMatch(result.markdown, /assets\/1/);
  assert.equal(result.markdown, original.markdown.replace(/!\[\]\(assets\/1.png\)\n\n/, ''));
  assert.ok(result.warnings.some(warning => /Embedding 2.*unsupported or incomplete/.test(warning)));
});

test('keeps inset rows with a continuation flag after a wrapped blank margin', () => {
  const top = [28, 16, 29, 0, 143, 17, 176, 0, 6, 22, 0, 20, 18, 20, 0, 20, 114, 22, 0, 20, 30, 18, 0, 65535, 0, 29, 0, 16, 31];
  const body = [28, 16, 25, 0, 143, 13, 176, 0, 6, 19, 0, 0, 134, 19, 0, 0, 30, 19, 0, 65535, 0, 25, 0, 16, 31];
  const cell = (left, right, flag) => [28, 48, 12, 0, left, right, flag, 0, 12, 0, 48, 31];
  const header = [...top, ...cell(0, 6, 255), 10, 14,
    ...body, ...cell(0, 6, 255), 10, ...cell(8, 142, 1), 65, ...cell(144, 174, 1), 66, 14];
  const row = (a, b) => [...body, ...cell(0, 6, 255), ...cell(8, 142, 0), a, ...cell(144, 174, 1), b, 14];
  const input = fixture(String.fromCharCode(...header, ...row(67, 68), ...row(69, 70)));
  const result = convertJtd(input);
  assert.match(result.markdown, /\|  \| A \| B \|\n\|  \| C \| D \|\n\|  \| E \| F \|/);
});

test('groups writing lines inside partial rules and preserves the following paragraph', () => {
  const cell = (left, right, flag = 255) => [28, 48, 12, 0, left, right, flag, 0, 12, 0, 48, 31];
  const header = geometry => {
    const size = geometry.length + 12;
    return [28, 16, size, 0, 143, geometry.length, ...geometry, 65535, 0, size, 0, 16, 31];
  };
  const form = (widths, bottom = 21) => {
    const rule = style => [...header([176, 0, 6,
      ...widths.slice(0, -1).flatMap(width => [style, 0, 20, width]),
      style, 0, 20, widths.at(-1) - 6, 20, 5, style - 4, 0]), ...cell(0, 6), 14];
    const row = (flag, texts) => {
      let left = 8;
      const cells = widths.flatMap((width, i) => {
        const span = cell(left, left + width, i === 0 ? flag : 1);
        left += width + 2;
        return [...span, ...Array.from(texts[i] ?? '', c => c.charCodeAt(0))];
      });
      return [...header([176, 0, 6, ...widths.flatMap(width => [19, 0, 0, width]), 19, 0]),
        ...cell(0, 6), ...cells, 14];
    };
    return convertJtd(fixture(String.fromCharCode(...rule(22), ...row(1, ['A', 'B', 'C', 'D']), ...rule(23),
      ...row(0, []), ...row(1, ['Y|N']), ...row(0, []), ...rule(bottom), 90))).markdown;
  };
  assert.equal(form([38, 126]), '| A | B |\n| --- | --- |\n| Y\\|N |  |\n\nZ\n');
  assert.equal(form([32, 36, 52, 40]), '| A | B | C | D |\n| --- | --- | --- | --- |\n| Y\\|N |  |  |  |\n\nZ\n');
  assert.doesNotMatch(form([38, 126], 23), /\| A \| B \|\n\| ---/);
});

test('separates stacked grids and carries a vertical label across their divider', () => {
  const area = [6, 20, 24, 20, 32, 28, 30];
  const split = [6, 20, 2, 20, 20, 32, 28, 30];
  const detail = [6, 20, 46, 14, 16, 28, 30];
  const line = (widths, texts, ruled = false, edge = false) => {
    const size = 17 + widths.length * 4;
    const geometry = widths.flatMap((width, i) => {
      if (edge && i >= 3 && i <= 5) return [22, 0, 20, width];
      return ruled ? [27, 0, 8, width] : [19, 0, 0, width];
    });
    const cells = [];
    let left = 2;
    for (const [i, width] of widths.entries()) {
      if (widths.length === 5 && i === 3) left += 34;
      if (!edge || i < 3 || i === 6) {
        cells.push(28, 48, 12, 0, left, left + width, i === 1 ? 0 : 255, 0, 12, 0, 48, 31,
          ...Array.from(texts[i] ?? '', c => c.charCodeAt(0)));
      }
      left += width + 2;
    }
    return [28, 16, size, 0, 143, geometry.length + 5, 176, 0, 0, ...geometry, 19, 0,
      65535, 0, size, 0, 16, 31, ...cells, 14];
  };
  const form = (extra = '', edge = [], entry = split) => convertJtd(fixture(String.fromCharCode(
    ...edge,
    ...line(area, ['', '', '面積', '田', '畑', '園', '草']), ...line(area, ['', '', '㎡']),
    ...line(area, []), ...line(area, ['', '自作']), ...line(entry, ['', '', extra]), ...line(entry, []),
    ...line(area, ['所']), ...line(area, ['有', '貸付']), ...line(entry, ['地']), ...line(entry, []),
    ...line([6, 166], []), ...line([6, 20, 46, 32, 28, 30], ['', '', '', '地目']),
    ...line([6, 20, 46, 28, 30], ['', '', '所在', '面積', '理由']),
    ...line(detail, ['', '', '', '登記', '現況']), ...line(detail, []), ...line(detail, ['', '非耕作']),
    ...line(detail, ['', '', 'A|B']), ...line(detail, [], true), 90,
  )));
  const result = form().markdown;
  assert.match(result, /面積㎡ \| 田 .*\n.*\n\| 所有地 \| 自作 .*\n\| 所有地 \| 貸付 /);
  assert.match(result, /所在 \| 地目 \| ←M← .*\n.*\n.*登記 \| 現況 .*\n\| 所有地 \| 非耕作 \| A\\\|B .*\n\nZ\n/);
  assert.ok(form('X').markdown.includes('X'));
  const withRule = form('', line(area, [], false, true));
  assert.equal(withRule.markdown, result);
  const plain = form('', line(area, [], false, true), area);
  assert.equal(plain.markdown, result);
  assert.deepEqual(plain.warnings, []);
  assert.match(form('123', [], area).markdown, /自作 \| 123 /);
  assert.deepEqual(withRule.warnings, []);
  assert.ok(form('', line(area, ['', '', 'data'], false, true)).markdown.includes('data'));
});

test('restores split headings and group labels after a spaced grid prefix', () => {
  function line(widths, texts = [], top = 0) {
    const length = top || 5 + widths.length * 4;
    const size = 23 + length;
    const geometry = widths.flatMap(width => [top ? 38 : 35, 0, top ? 36 : 0, width + 2]);
    while (geometry.length < length - 5) geometry.push(0);
    const cells = [];
    let left = 4;
    for (const [i, width] of widths.entries()) {
      cells.push(28, 48, 12, 0, left, left + width, 1, 0, 12, 0, 48, 31,
        ...Array.from(texts[i] ?? '', c => c.charCodeAt(0)));
      left += width + 4;
    }
    if (top) cells.splice(0, cells.length, 28, 48, 12, 0, 0, 0, 255, 0, 12, 0, 48, 31);
    return [28, 16, size, 0, 2, 3, 0, 102, 0, 32, 4, 2, 0, 2, 0, 143, length, 204, 0, 1,
      ...geometry, 35, 0, 65535, 0, size, 0, 16, 31, ...cells, 14];
  }
  const convert = rows => convertJtd(fixture(String.fromCharCode(...rows.flat(), 90))).markdown;
  const head = [32, 16, 56, 58, 18];
  const fields = [32, 16, 16, 16, 16, 16, 16, 18, 18];
  const crop = [
    line(head, [], 27), line(head, ['', 'A', 'B', 'C', 'D']), line(head, ['', '', '', '', 'E']),
    line(fields, [], 45), line(fields, ['F', 'G|H']), line(fields, [], 45),
    line(fields, ['I']), line(fields, ['J']), line(fields, [], 51),
  ];
  assert.match(convert(crop), /A \| B \| ←M← \| ←M← \| C \| ←M← \| ←M← \| DE .*\n.*\n\| F \| G\\\|H .*\n\| IJ .*\n\nZ\n/);
  const machines = [46, 12, 12, 12, 12, 14, 66];
  const parts = [32, 10, ...machines.slice(1)];
  const group = name => [line(parts, ['', 'own', '1']), line([32], [name]), line(parts, ['', 'rent', '2'])];
  const grid = [
    line(machines, [], 53), line(machines, ['Type']), line(machines, ['', 'A', 'B', 'C', 'D', 'E', 'F']),
    line(machines, ['Count']), line(parts, [], 63), ...group('current'), line(parts, [], 49),
    ...group('future'), line([32]), line(machines), line(machines, ['funds']), line(machines, [], 59),
  ];
  const result = convert(grid);
  assert.match(result, /Type<br>Count .*\n.*\n\| current \| own \| 1 .*\n\| ↑M↑ \| rent \| 2 /);
  assert.match(result, /future \| own .*\n.*\n\| funds \| ←M← .*\n\nZ\n/);
  grid[5] = line(parts, ['extra', 'own', '1']);
  assert.ok(convert(grid).includes('extra'));
});

test('joins wrapped labels across a right-only divider and preserves both answers', () => {
  const cell = (left, right) => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31];
  const control = [28, 0, 18, 0, 21, 0, 23, 144, 0, 2, 6256, 0, 0, 0, 18, 0, 0, 31,
    28, 1, 7, 0, 0, 1, 29, 3, 30, 5, 0, 1, 31];
  const line = (style, label = '', answer = '', right = style) => {
    const cells = cell(0, 4);
    if (style === 35) {
      cells.push(...cell(8, 42), ...Array.from(label, c => c.charCodeAt(0)));
      if (answer) cells.push(...cell(46, 200), ...control, ...Array.from(answer, c => c.charCodeAt(0)));
    }
    return [28, 16, 38, 0, 2, 3, 0, 102, 0, 32, 4, 5, 0, 5, 0, 143, 15, 204, 0, 5,
      style, 0, style === 35 ? 0 : 36, 36, right, 0, right === 35 ? 0 : 36, 156,
      style === 38 || style === 37 ? style - 4 : 35, 0, 0, 0, 65535, 0, 38, 0, 16, 31, ...cells, 14];
  };
  const form = (divider = 39) => convertJtd(fixture(String.fromCharCode(
    ...line(38), ...line(35, 'A', 'a|1'), ...line(35, 'B', '', divider), ...line(35, 'C', 'b'),
    ...line(39), ...line(35, 'D', 'c'), ...line(35, 'E', '', 39), ...line(35, '', 'd'), ...line(37), 90,
  ))).markdown;
  assert.equal(form(), '|  |  |\n| --- | --- |\n| ABC | a&#124;1 |\n| ↑M↑ | b |\n| DE | c |\n| ↑M↑ | d |\n\nZ\n');
  assert.doesNotMatch(form(35), /ABC/);
});

test('uses the labels below a full top rule as headings and keeps independent entries', () => {
  const cell = (left, right) => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31];
  const line = (style, a, b) => {
    const stroke = style === 19 ? 0 : 20;
    const cells = cell(0, 6);
    if (a) cells.push(...cell(8, 30), a, ...cell(32, 74), b);
    return [28, 16, 25, 0, 143, 13, 76, 0, 6, style, 0, stroke, 22, style, 0, stroke, 42,
      stroke ? style - 4 : style, 0, 65535, 0, 25, 0, 16, 31, ...cells, 14];
  };
  const result = convertJtd(fixture(String.fromCharCode(...line(22), ...line(19, 65, 66), ...line(23),
    ...line(19, 67, 68), ...line(19, 69, 70), ...line(21), 90)));
  assert.equal(result.markdown, '| A | B |\n| --- | --- |\n| C | D |\n| E | F |\n\nZ\n');
});

test('joins wrapped column headings above a double-ruled entry grid', () => {
  const cell = (left, right) => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31];
  const line = (style, texts = [], shifted = 0) => {
    const stroke = style === 27 ? 8 : style === 19 ? 0 : 20;
    const cells = cell(0, 2);
    if (texts.length) {
      cells.push(...cell(4, 34), ...Array.from(texts[0], c => c.charCodeAt(0)),
        ...cell(38 + shifted, 48), ...Array.from(texts[1], c => c.charCodeAt(0)));
    }
    return [28, 16, 25, 0, 143, 13, 50, 0, 2, style, 0, stroke, 31,
      style + 16, 0, style === 22 ? 36 : stroke, 11, style === 22 ? 18 : 19, 0,
      65535, 0, 25, 0, 16, 31, ...cells, 14];
  };
  const form = (shift = 0) => convertJtd(fixture(String.fromCharCode(
    ...line(22), ...line(19, ['Full', 'Age']), ...line(19, ['Name', ''], shift), ...line(23),
    ...line(19, ['A|B', '30']), ...line(19, ['', '']), ...line(27, ['C', '40']), 90,
  ))).markdown;
  assert.equal(form(), '| FullName | Age |\n| --- | --- |\n| A\\|B | 30 |\n|  |  |\n| C | 40 |\n\nZ\n');
  assert.doesNotMatch(form(1), /FullName/);
});

test('rebuilds grouped and flat margin grids without dropping wrapped entries', () => {
  const cell = (left, right) => [28, 48, 12, 0, left, right, 0, 0, 12, 0, 48, 31];
  const flat = [[8, 48], [52, 116], [120, 192]];
  const wide = [[8, 48], [52, 140], [144, 192]];
  const split = [[8, 48], [52, 94], [98, 140], [144, 192]];
  const line = (spans, texts, style = 35) => {
    const prefix = [2, 3, 0, 102, 0, 32, 4, 2, 0, 2, 0];
    if (spans !== flat) prefix.push(36, 1, 2);
    const geometry = spans.flatMap(([left, right]) => [style, 0, style === 35 ? 0 : 36, right - left + 2]);
    const cells = cell(0, 4);
    if (texts) for (const [i, span] of spans.entries()) {
      cells.push(...cell(...span), ...Array.from(texts[i] ?? '', c => c.charCodeAt(0)));
    }
    const length = geometry.length + 7, size = prefix.length + length + 12;
    return [28, 16, size, 0, ...prefix, 143, length, 204, 0, 5, ...geometry,
      style === 38 || style === 37 ? style - 4 : 35, 0, 0, 8, 65535, 0, size, 0, 16, 31,
      ...cells, ...cell(196, 204), 14];
  };
  const render = lines => convertJtd(fixture(String.fromCharCode(...lines.flat(), 90))).markdown;
  const grouped = [
    line(wide, null, 38), line(wide, ['', 'Group', 'Other']), line([wide[0], wide[2]], ['Type', 'Info']),
    line(split, ['', 'A', 'B']), line(split, null, 39), line(split, ['Now', '1', '2', '3']),
    line(split, null, 39), line(split, ['Plan']), line(split, null, 37),
  ];
  assert.equal(render(grouped), '| Type | Group | ←M← | OtherInfo |\n| --- | --- | --- | --- |\n' +
    '| ↑M↑ | A | B | ↑M↑ |\n| Now | 1 | 2 | 3 |\n| Plan |  |  |  |\n\nZ\n');
  const sales = [
    line(flat, null, 38), line(flat, ['Year', 'A', 'B']), line(flat, null, 39), line(flat, ['Y1', '5']),
    line(flat, null, 39), line(flat, ['Next', '', 'X']), line(flat, []), line(flat, ['Year', '', 'Y']),
    line(flat, null, 37),
  ];
  assert.equal(render(sales), '| Year | A | B |\n| --- | --- | --- |\n| Y1 | 5 |  |\n| NextYear |  | X<br>Y |\n\nZ\n');
  sales.pop();
  assert.doesNotMatch(render(sales), /NextYear/);
});

test('keeps the grouped headings over aligned compact entries in six and eleven columns', () => {
  const render = (wide, shift = 0) => {
    const columns = wide ? 11 : 6;
    const width = columns * 16 + 4;
    const cell = (left, right, text = '') => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31,
      ...Array.from(text, c => c.charCodeAt(0))];
    const line = (length, style, cells, compact = false) => {
      const prefix = [2, 3, 0, 102, 0];
      if (!compact) prefix.push(32, 4, 2, 0, 2, 0);
      const size = prefix.length + length + 12;
      const geometry = [143, length, width, 0, 1, style, 0, style === 35 ? 0 : style === 43 ? 8 : 36];
      while (geometry.length < length + 2) geometry.push(0);
      return [28, 16, size, 0, ...prefix, ...geometry, 65535, 0, size, 0, 16, 31, ...cells, 14];
    };
    const rule = (length, style) => line(length, style, cell(0, 0));
    const data = (texts, compact = false, style = 35) => line(7 + columns * 4, style,
      Array.from({ length: columns }, (_, i) => cell(4 + i * 16 + (compact && i === 1 ? shift : 0),
        16 + i * 16, texts[i])).flat(), compact);
    const top = [...cell(4, 16), ...cell(20, 32), ...cell(36, 64), ...cell(68, 96, 'Votes')];
    if (wide) top.push(...cell(100, 176, 'Details'));
    const rows = [rule(wide ? 53 : 47, 38), line(wide ? 27 : 23, 35, top),
      line(wide ? 43 : 31, 35, [...cell(4, 16, wide ? '' : 'Name'), ...cell(20, 32), ...cell(36, 48)])];
    if (wide) {
      const firstSix = (...texts) => Array.from({ length: 6 }, (_, i) =>
        cell(4 + i * 16, 16 + i * 16, texts[i])).flat();
      rows.push(line(43, 35, [...firstSix('Name', 'Addr', 'Origin', 'Status', 'A', 'B'), ...cell(100, 128, 'Area'), ...cell(132, 160, 'Days'), ...cell(164, 176, 'Wo')]),
        line(43, 35, [...firstSix('', 'ess'), ...cell(100, 128), ...cell(132, 160), ...cell(164, 176)]),
        line(51, 35, [...firstSix('', ''), ...cell(164, 176, 'rk')]),
        data(['', '', '', '', '', '', 'Ty', 'Size', 'Past', 'Plan']), data(['', '', '', '', '', '', 'pe']),
        rule(77, 39), data(['A|B', 'City'], true), data([], true), rule(77, 37));
    } else {
      rows.push(data(['', 'Addr', 'Origin', 'Sta', 'A', 'B']), data(['', 'ess', '', 'tus']),
        rule(55, 39), data(['A|B', 'City'], true), data([], true, 43));
    }
    return convertJtd(fixture(String.fromCharCode(...rows.flat(), 90))).markdown;
  };
  const full = render(true);
  assert.match(full, /Votes \| ←M← \| Details \| ←M← \| ←M← \| ←M← \| ←M← \|/);
  assert.match(full, /Area \| ←M← \| Days \| ←M← \| Work \|\n.*Type \| Size \| Past \| Plan /);
  assert.match(full, /A\\\|B \| City .*\n\| (?: \| ){9} \|  \|\n\nZ/);
  assert.match(render(false), /Name \| Address \| Origin \| Status \| Votes \| ←M← .*\n.*\n.*A \| B \|\n\| A\\\|B \| City /);
  assert.doesNotMatch(render(false, 1), /Votes \| ←M←/);
});

test('separates the two paired totals from their blank right margin', () => {
  const cell = (left, right, text = '') => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31,
    ...Array.from(text, c => c.charCodeAt(0))];
  const line = (style, cells, wide = false) => {
    const size = wide ? 45 : 37;
    const widths = wide ? [46, 24, 22, 26, 24] : [46, 48, 52];
    const segments = widths.flatMap(width => [style, 0, style === 19 ? 0 : 20, width]);
    return [28, 16, size, 0, 32, 4, 8, 400, 8, 400, 143, size - 18, 176, 0, 0, ...segments,
      style === 22 || style === 21 ? style - 4 : 19, 0, 0, 21, 65535, 0, size, 0, 16, 31,
      ...cells, ...cell(154, 176), 14];
  };
  const first = cell(2, 48);
  const row = (label, values) => line(19, [...cell(2, 48, label), ...cell(50, 74, values[0]),
    ...cell(76, 98, values[1]), ...cell(100, 126, values[2]), ...cell(128, 152, values[3])], true);
  const totals = (note = '') => convertJtd(fixture(String.fromCharCode(
    ...line(22, []), ...line(19, [...first, ...cell(50, 98, 'Votes'), ...cell(100, 152, 'Share')]),
    ...line(19, cell(2, 48, note), true), ...row('', ['A', 'B', 'A', 'B']),
    ...line(23, [], true), ...row('Group1', '1234'), ...line(23, [], true), ...row('Group2', '5678'),
    ...line(23, [], true), ...row('Sum', ['6', '8', '10', '12']), ...line(21, [], true), 90,
  ))).markdown;
  assert.equal(totals(), '|  | Votes | ←M← | Share | ←M← |\n| --- | --- | --- | --- | --- |\n' +
    '| ↑M↑ | A | B | A | B |\n| Group1 | 1 | 2 | 3 | 4 |\n| Group2 | 5 | 6 | 7 | 8 |\n| Sum | 6 | 8 | 10 | 12 |\n\nZ\n');
  assert.ok(totals('extra').includes('extra'));
});

test('keeps two pairs of attendance columns under separate wrapped headings', () => {
  const columns = [[6, 36], [38, 76], [78, 96], [100, 114], [118, 136], [140, 152], [156, 168], [172, 184], [188, 200]];
  const groups = [...columns.slice(0, 5), [140, 168], [172, 200]];
  const cell = (left, right) => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31];
  const line = (length, style, spans = [], texts = []) => {
    const size = 23 + length;
    const geometry = [143, length, 204, 0, 3, style, 0, style === 35 ? 0 : 36];
    while (geometry.length < length - 2) geometry.push(0);
    const cells = cell(0, 2);
    for (const [i, [left, right]] of spans.entries()) {
      cells.push(...cell(left, right), ...Array.from(texts[i] ?? '', c => c.charCodeAt(0)));
    }
    return [28, 16, size, 0, 2, 3, 0, 102, 0, 32, 4, 8, 480, 8, 480, ...geometry,
      style === 35 ? 35 : style - 4, 0, 0, 0, 65535, 0, size, 0, 16, 31, ...cells, 14];
  };
  const form = (shift = 0, extra = '') => convertJtd(fixture(String.fromCharCode(
    ...line(53, 38), ...line(35, 35, [columns[0], columns[1], columns[2], columns[4], groups[5]]),
    ...line(35, 35, groups, ['Name', 'Addr', 'Origin', 'Sta', 'Title', 'Farm', 'Task']),
    ...line(35, 35, [...groups.slice(0, 5), [140 + shift, 168], groups[6]], ['', 'ess', '', 'tu', '', 'Days', 'Days']),
    ...line(43, 35, columns, [extra, '', '', 's', '', 'Past', 'Plan', 'Past', 'Plan']),
    ...line(69, 39), ...line(43, 35, columns, ['A|B', '', '', '', '', '1', '2', '3', '4']),
    ...line(43, 35, columns), ...line(69, 37), 90,
  ))).markdown;
  assert.equal(form(), '| Name | Address | Origin | Status | Title | FarmDays | ←M← | TaskDays | ←M← |\n' +
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |\n' +
    '| ↑M↑ | ↑M↑ | ↑M↑ | ↑M↑ | ↑M↑ | Past | Plan | Past | Plan |\n' +
    '| A\\|B |  |  |  |  | 1 | 2 | 3 | 4 |\n|  |  |  |  |  |  |  |  |  |\n\nZ\n');
  assert.doesNotMatch(form(1), /FarmDays/);
  assert.ok(form(0, 'extra').includes('extra'));
});

function insetFrameLine(geometry, spans, spacing = []) {
  const size = 10 + geometry.length + spacing.length;
  const cells = spans.flatMap(([left, right, text = '']) => [
    28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31, ...Array.from(text, c => c.charCodeAt(0)),
  ]);
  return [28, 16, size, 0, ...spacing, ...geometry, 65535, 0, size, 0, 16, 31, ...cells, 14];
}

test('keeps a closed choice box as one cell and declines a populated margin or a missing bottom', () => {
  const row = (style, spans) => insetFrameLine([143, 11, 176, 0, 0, style, 0, style === 19 ? 0 : 20, 28,
    style === 19 ? 19 : style - 4, 0, 0, 143], spans);
  const form = (margin = '', closed = true) => convertJtd(fixture(String.fromCharCode(
    ...row(22, [[32, 176]]), ...row(19, [[2, 30, '\n'], [32, 176]]),
    ...row(19, [[2, 30, ' 有|無'], [32, 176, margin]]), ...(closed ? row(21, [[32, 176]]) : []), 90,
  )));
  assert.equal(form().markdown, '| 有\\|無 |\n| --- |\n\nZ\n');
  assert.deepEqual(form().warnings, []);
  assert.ok(form('keep').markdown.includes('keep'));
  assert.doesNotMatch(form('', false).markdown, /^\| --- \|$/m);
});

test('keeps an inset heading in prose only when the top and bottom strokes coincide', () => {
  const form = (width, extra = '') => convertJtd(fixture(String.fromCharCode(
    ...insetFrameLine([143, 7, 176, 0, 0, 8, width, 0, 76], [[0, 176, '\n']]),
    ...insetFrameLine([143, 11, 176, 0, 0, 27, 0, 8, 96, 19, 0, 0, 75], [[2, 98, 'Ⅱ 追加'], [100, 176, extra]]),
    90,
  )));
  assert.equal(form(97).markdown.trim(), 'Ⅱ 追加\nZ');
  assert.deepEqual(form(97).warnings, []);
  assert.ok(form(96).warnings.some(w => w.includes('ruled table')));
  assert.ok(form(97, 'value').markdown.includes('value'));
  assert.ok(form(97, 'value').warnings.some(w => w.includes('ruled table')));
});

test('keeps a single writing space between matching full-width rules', () => {
  const rule = style => insetFrameLine([143, 9, 176, 0, 0, style, 0, 20, 172, style - 4, 0], [[0, 0]]);
  const line = text => insetFrameLine([143, 9, 176, 0, 0, 19, 0, 0, 172, 19, 0], [[2, 174, text]]);
  const form = (value, closed = true) => convertJtd(fixture(String.fromCharCode(
    ...rule(22), ...line(''), ...line(value), ...(closed ? rule(21) : []), 90,
  )));
  assert.equal(form('').markdown, '|  |\n| --- |\n\nZ\n');
  assert.deepEqual(form('').warnings, []);
  assert.ok(form('keep').markdown.includes('keep'));
  assert.doesNotMatch(form('', false).markdown, /\| --- \|/);
});

test('matches a blank top stroke to its inset box and a split rule to the next heading', () => {
  const edge = insetFrameLine([143, 7, 176, 0, 80, 8, 93, 0, 0], [[0, 176, '\n']]);
  const label = insetFrameLine([143, 9, 176, 0, 80, 27, 0, 8, 92, 19, 0], [[0, 80, '\n'], [82, 174, 'Section']]);
  const heading = insetFrameLine([143, 17, 176, 0, 80, 19, 0, 0, 20, 19, 0, 0, 20, 19, 0, 0, 48, 19, 0],
    [[0, 80, '\n'], [82, 102, '\n'], [104, 124, 'Name'], [126, 174, 'First']]);
  const middle = insetFrameLine([143, 17, 176, 0, 80, 19, 0, 0, 20, 23, 0, 20, 20, 23, 0, 20, 48, 19, 0],
    [[0, 80, '\n'], [82, 102, 'Plan']]);
  const bottom = insetFrameLine([143, 17, 176, 0, 80, 27, 0, 8, 20, 27, 0, 8, 20, 27, 0, 8, 48, 19, 0],
    [[0, 80, '\n'], [82, 102], [104, 124, 'Type'], [126, 174, 'Second']]);
  const prefix = [2, 3, 0, 102, 0];
  const split = text => insetFrameLine([143, 7, 204, 0, 107, 34, 0, 0, 94], [[0, 106], [110, 204, text]], prefix);
  const party = insetFrameLine([143, 15, 204, 0, 1, 8, 91, 0, 7, 8, 30, 8, 1, 8, 66, 0, 1],
    [[0, 204, '＜A＞          ＜B＞']], prefix);
  const form = text => convertJtd(fixture(String.fromCharCode(...edge, ...label, ...heading, ...middle, ...bottom, ...split(text), 88, 10, ...party)));
  assert.deepEqual(form('').warnings, []);
  assert.match(form('').markdown, /Section[\s\S]*X[\s\S]*＜A＞.*＜B＞/);
  assert.ok(form('keep').markdown.includes('keep'));
  assert.ok(form('keep').warnings.length > 0);
});

test('matches both grouped parcel headings and retains anchored output on fallback', () => {
  const columns = [[4, 48], [52, 66], [70, 80], [84, 102], [106, 126], [130, 154], [158, 174], [178, 200]];
  const groups = [columns[0], [52, 80], ...columns.slice(3, 6), [158, 200]];
  const line = (size, style, spans, texts = [], compact = false) => {
    const prefix = [2, 3, 0, 102, 0];
    if (!compact) prefix.push(32, 4, 5, 0, 5, 0);
    const length = prefix.length + size + 12;
    const geometry = [143, size, 204, 0, 1, style, 0, style === 35 ? 0 : 36];
    while (geometry.length < size - 2) geometry.push(0);
    const cells = spans.flatMap(([left, right], i) => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31,
      ...Array.from(texts[i] ?? '', c => c.charCodeAt(0))]);
    return [28, 16, length, 0, ...prefix, ...geometry, style === 35 ? 35 : style - 4, 0, 0, 0,
      65535, 0, length, 0, 16, 31, ...cells, 14];
  };
  const ref = [28, 0, 14, 0, 48, 65535, 1287, 18, 3, 0, 14, 0, 0, 31,
    28, 1, 7, 0, 0, 1, 29, 2, 30, 5, 0, 1, 31];
  const form = (shift = 0) => [
    ...line(35, 38, [[0, 0]]), ...line(31, 35, groups, ['', '', '', 'Fee', 'Owner', 'Other']),
    ...ref, ...line(35, 35, groups, ['Place', 'Use', 'Area', 's', 'Name', 'Rights']),
    ...line(39, 35, [columns[0], ...columns.slice(3)], ['', '', '', 'Not', 'Ki', 'Hold']),
    ...line(39, 35, columns, ['', 'Book', 'Now', '', 'Unit', 'Listed', 'nd', 'er']),
    ...line(41, 39, [[0, 0]]), ...line(39, 35, columns, ['X|Y', '', '', '1'], true),
    ...ref, ...ref, ...line(39, 35, [[4, 48 - shift], ...columns.slice(1)], ['', '', '', '2'], true),
    ...line(41, 37, [[0, 0]], [], true), 90,
  ];
  const source = form();
  const result = convertJtd(fixture(String.fromCharCode(...source)));
  assert.equal(result.markdown, '| Place | Use | ←M← | Area | Fees | OwnerName | OtherRights | ←M← |\n' +
    '| --- | --- | --- | --- | --- | --- | --- | --- |\n' +
    '| ↑M↑ | Book | Now | ↑M↑ | Unit | NotListed | Kind | Holder |\n| X\\|Y |  |  | 1<br>2 |  |  |  |  |\n\nZ\n');
  assert.equal(readRuledTable(source, 0, { hasObjectOutput: () => true }), undefined);
  assert.equal(readRuledTable(form(1), 0, { hasObjectOutput: () => false }), undefined);
  const broken = form();
  broken[broken.indexOf(1287) + 15] = 65;
  assert.equal(readRuledTable(broken, 0, { hasObjectOutput: () => false }), undefined);
});

test('keeps a spaced four-line writing area as one field only when blank and closed', () => {
  const line = (style, text = '') => insetFrameLine([143, 9, 204, 0, 0, style, 0,
    style === 19 ? 0 : 20, 200, style === 19 ? 19 : style - 4, 0],
    style === 19 ? [[2, 202, text]] : [[0, 0]], [2, 3, 0, 102, 0, 32, 4, 2, 0, 2, 0]);
  const box = (value, closed = true) => convertJtd(fixture(String.fromCharCode(
    ...line(22), ...line(19), ...line(19), ...line(19, value), ...line(19), ...(closed ? line(21) : []), 90,
  ))).markdown;
  assert.equal(box(''), '|  |\n| --- |\n\nZ\n');
  assert.ok(box('preserve').includes('preserve'));
  assert.doesNotMatch(box('', false), /^\| --- \|$/m);
});

test('keeps stacked labels and entered values within the three bands of a six-column grid', () => {
  const spans = [[4, 48], [52, 72], [76, 96], [100, 120], [124, 144], [148, 200]];
  const line = (style, cells) => {
    const geometry = [143, 31, 204, 0, 1];
    for (const width of [46, 22, 22, 22, 22, 54]) {
      geometry.push(style, 0, style === 35 ? 0 : 36, width);
    }
    geometry.push(style === 35 ? 35 : style - 4, 0, 0, 0);
    return insetFrameLine(geometry, cells, [2, 3, 0, 102, 0, 32, 4, 2, 0, 2, 0]);
  };
  const divider = insetFrameLine([143, 33, 204, 0, 1, 39, 0, 36, 46, 39, 0, 36, 22, 39, 0, 36,
    4, 20, 17, 23, 0, 20, 22, 23, 0, 20, 22, 23, 0, 20, 54, 35, 0, 0, 0],
    [[0, 0]], [2, 3, 0, 102, 0, 32, 4, 2, 0, 2, 0]);
  const row = (label, value = '', shift = 0) => line(35, spans.map(([left, right], i) =>
    [left, i === 1 ? right + shift : right, [label, value][i]]));
  const form = (shift = 0, closed = true) => [
    ...line(38, [[0, 0]]), ...row('Type\n'), ...row('Count'), ...divider,
    ...row('Owned', '1'), ...row('Current'), ...row('Lease', '2'), ...divider,
    ...row('Owned'), ...row('Planned'), ...row('Lease'), ...row(''), ...row(''),
    ...row('Funds', 'A|B', shift), ...row(''), ...(closed ? line(37, [[0, 0]]) : []), 90,
  ];
  const result = convertJtd(fixture(String.fromCharCode(...form())));
  assert.deepEqual(result.warnings, []);
  assert.equal(result.markdown, '| Type<br>Count |  |  |  |  |  |\n| --- | --- | --- | --- | --- | --- |\n' +
    '| Owned<br>Current<br>Lease | 1<br><br>2 |  |  |  |  |\n' +
    '| Owned<br>Planned<br>Lease<br><br><br>Funds | <br><br><br><br><br>A\\|B |  |  |  |  |\n\nZ\n');
  for (const source of [form(1), form(0, false)]) {
    assert.equal(readRuledTable(source, 0), undefined);
    assert.match(convertJtd(fixture(String.fromCharCode(...source))).markdown, /Funds/);
  }
});

function gasLine(columns, texts = [], closed = false) {
  const geometry = [143, 7 + 4 * columns.length, 160, 0, 1,
    ...columns.flatMap(([left, right]) => [35, 0, closed ? 8 : 0, right - left]), 35, 0, 0, 0];
  const size = 16 + geometry.length;
  const cells = columns.flatMap(([left, right], i) => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31,
    ...Array.from(texts[i] ?? '', char => char.charCodeAt(0))]);
  return [28, 16, size, 0, 32, 4, 6, 0, 6, 0, ...geometry, 65535, 0, size, 0, 16, 31, ...cells, 14];
};

test('reconstructs the gas manufacturing permit form around its disqualification section', () => {
  const top = [[4, 68], [72, 88], [92, 116], [120, 156]];
  const pair = [[4, 48], [52, 156]];
  const reason = [[4, 36], [40, 128], [132, 156]];
  const contact = [[4, 36], [40, 54], [56, 104], [108, 116], [120, 156]];
  const contactLine = [[4, 36], [40, 54], [56, 156]];
  const rows = [
    gasLine(top, ['', '※', '×整理番号', '']), gasLine([[4, 68], [72, 88]], ['', '一般']),
    gasLine(top, ['', '', '×審査結果', '']), gasLine([[4, 68], [72, 88]], ['高圧ガス製造許可申請書', '液石']),
    gasLine(top, ['', '', '×受理年月日', '年　　月　　日']),
    gasLine([[4, 68], [72, 88]], ['', '特定']), gasLine(top, ['', '', '×許可番号', ''], true),
    gasLine(pair, ['名称', '']), gasLine(pair, ['(事業所の名称を含む｡)', ''], true),
    gasLine(pair, ['', '〒']), gasLine(pair, ['', '']), gasLine(pair, ['事務所(本社)所在地', '']),
    gasLine(pair, ['', 'TEL　　　　　　　　　　FAX'], true), gasLine(pair, ['', '〒']),
    gasLine(pair, ['', '']), gasLine(pair, ['事業所所在地', '']),
    gasLine(pair, ['', 'TEL　　　　　　　　　　FAX'], true), gasLine(pair, ['製造する', '']),
    gasLine(pair, ['', '']), gasLine(pair, ['高圧ガスの種類', ''], true),
    gasLine(reason, ['', '1.　高圧ガス保安法第38条第１項の規定により許', '']),
    gasLine(reason, ['', '可を取り消され、取消しの日から２年を経過し', '']),
    gasLine(reason, ['', 'ない者', '']), gasLine([[4, 36]], ['']),
    gasLine(reason, ['', '2.　この法律又はこの法律に基づく命令の規定に', '']),
    gasLine(reason, ['欠格事由に', '違反し、罰金以上の刑に処せられ、その執行を', '']),
    gasLine(reason, ['', '終わり、又は執行を受けることがなくなった日', '']),
    gasLine(reason, ['関する事項', 'から２年を経過しない者', '']), gasLine([[4, 36]], ['']),
    gasLine(reason, ['', '3.　成年被後見人', '']), gasLine([[4, 36]], ['']),
    gasLine(reason, ['', '4.　法人であって、その業務を行う役員のうちに', '']),
    gasLine(reason, ['', '前三号のいずれかに該当する者があるもの', ''], true),
    gasLine(contact, ['', '所属', '安全課', '氏名', '山田']), gasLine([[4, 36]], ['連絡先']),
    gasLine(contactLine, ['', '電話', '03-0000-0000']),
    gasLine(contactLine, ['', 'e-mail', 'office@example.jp'], true),
  ];
  const result = convertJtd(fixture(String.fromCharCode(...rows.flat(), 90)));
  assert.deepEqual(result.warnings, []);
  assert.ok(result.markdown.includes('高圧ガス製造許可申請書'));
  assert.ok(result.markdown.includes('| 項目 | 記入欄 |'));
  assert.ok(result.markdown.includes('| 製造する<br>高圧ガスの種類 |  |'));
  assert.ok(result.markdown.includes('欠格事由に関する事項\n\n| 内容 | 記入欄 |'));
  const disqualificationRows = result.markdown.split('欠格事由に関する事項\n\n')[1].split('\n\n')[0].split('\n');
  assert.equal(disqualificationRows.length, 6);
  assert.ok(disqualificationRows[2].includes('1.　高圧ガス保安法第38条第１項') && disqualificationRows[2].endsWith('|  |'));
  assert.ok(disqualificationRows[2].includes('ない者 |  |'));
  assert.ok(disqualificationRows[3].includes('2.') && disqualificationRows[3].includes('この法律又はこの法律に基づく命令') &&
    disqualificationRows[3].includes('から２年を経過しない者 |  |'));
  assert.ok(disqualificationRows[4].includes('| 3.　成年被後見人 |  |'));
  assert.ok(disqualificationRows[5].includes('| 4.　法人であって、その業務を行う役員のうちに') &&
    disqualificationRows[5].endsWith('|  |'));
  assert.ok(disqualificationRows[5].includes('前三号のいずれかに該当する者があるもの |  |'));
  for (const expected of [
    '| 所属 | 安全課 |', '| 氏名 | 山田 |', '| 電話 | 03-0000-0000 |',
    '| e-mail | office@example.jp |',
  ]) assert.ok(result.markdown.includes(expected), `missing ${expected}`);
  assert.ok(result.markdown.endsWith('Z\n'));
});

test('splits the gas disqualification and contact sections into their source columns', () => {
  const reasons = [[4, 36], [40, 128], [132, 156]];
  const contacts = [[4, 36], [40, 52], [56, 104], [108, 116], [120, 156]];
  const contactLine = [[4, 36], [40, 52], [56, 156]];
  const rows = [
    gasLine(reasons, ['', '1　高圧ガス保安法第38条第１項の規定により許', '']),
    gasLine(reasons, ['', '可を取り消され、取消しの日から２年を経過し', '']),
    gasLine(reasons, ['', 'ない者', '']),
    gasLine([[4, 36]], ['欠格事由に']),
    gasLine(reasons, ['', '2　この法律又はこの法律に基づく命令の規定に', '']),
    gasLine(reasons, ['関する事項', '違反し、罰金以上の刑に処せられ、その執行を', '']),
    gasLine(reasons, ['', '終わり、又は執行を受けることがなくなった日', '']),
    gasLine(reasons, ['', 'から２年を経過しない者', '']),
    gasLine([[4, 36]], ['']),
    gasLine(reasons, ['', '3　成年被後見人', '有']),
    gasLine([[4, 36]], ['']),
    gasLine(reasons, ['', '4　法人であって、その業務を行う役員のうちに', '']),
    gasLine(reasons, ['', '前三号のいずれかに該当する者があるもの', ''], true),
    gasLine(contacts, ['', '所属', '安全課', '氏名', '山田']),
    gasLine([[4, 36]], ['連絡先']),
    gasLine(contactLine, ['', '電話', '03-0000-0000'], false),
    gasLine(contactLine, ['', 'e-mail', 'office@example.jp'], true),
  ];
  const result = convertJtd(fixture(String.fromCharCode(...rows.flat(), 90)));
  assert.deepEqual(result.warnings, []);
  assert.match(result.markdown, /欠格事由に関する事項\n\n\| 内容 \| 記入欄 \|/);
  const disqualificationRows = result.markdown.split('欠格事由に関する事項\n\n')[1].split('\n\n')[0].split('\n');
  assert.equal(disqualificationRows.length, 6);
  assert.ok(disqualificationRows[2].includes('| 1　高圧ガス保安法第38条第１項の規定により許') &&
    disqualificationRows[2].endsWith('|  |'));
  assert.ok(disqualificationRows[2].includes('ない者 |  |'));
  assert.ok(disqualificationRows[3].includes('2　') && disqualificationRows[3].includes('この法律又はこの法律に基づく命令の規定に') &&
    disqualificationRows[3].includes('から２年を経過しない者 |  |'));
  assert.ok(disqualificationRows[4].includes('| 3　成年被後見人 | 有 |'));
  assert.ok(disqualificationRows[5].includes('| 4　法人であって、その業務を行う役員のうちに') &&
    disqualificationRows[5].endsWith('|  |'));
  assert.ok(disqualificationRows[5].includes('前三号のいずれかに該当する者があるもの |  |'));
  assert.match(result.markdown, /連絡先\n\n\| 項目 \| 記入欄 \|[\s\S]*\| 所属 \| 安全課 \|[\s\S]*\| 氏名 \| 山田 \|[\s\S]*\| 電話 \| 03-0000-0000 \|[\s\S]*\| e-mail \| office@example\.jp \|/);
  assert.match(result.markdown, /Z\n$/);
});

test('normalizes indented columns in the gas qualification matrix without shifting role values', () => {
  const line = (columns, texts = [], closed = false) => {
    const geometry = [143, 7 + 4 * columns.length, 204, 0, 1,
      ...columns.flatMap(([left, right]) => [35, 0, closed ? 8 : 0, right - left]), 35, 0, 0, 0];
    const size = 16 + geometry.length;
    const cells = columns.flatMap(([left, right], i) => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31,
      ...Array.from(texts[i] ?? '', char => char.charCodeAt(0))]);
    return [28, 16, size, 0, 32, 4, 6, 0, 6, 0, ...geometry, 65535, 0, size, 0, 16, 31, ...cells, 14];
  };
  const roles = [[64, 76], [80, 92], [96, 108], [112, 124], [128, 140], [144, 156], [160, 172]];
  const header = [[4, 60], ...roles];
  const headerText = [
    ['', '保', '保', '保', '保', '保', '最', '保'],
    ['', '安', '安', '安', '', '安', '高', '安'],
    ['', '統', '技', '主', '安', '企', '保', '監'],
    ['', '括', '術', '任', '', '画', '安', '督'],
    ['', '者', '管', '者', '係', '推', '責', '者'],
    ['', '', '理', '', '', '進', '任', ''],
    ['事業所類型', '', '者', '', '員', '員', '者', ''],
  ];
  const rows = [
    ...headerText.map((text, index) => line(header, text, index === headerText.length - 1)),
    line([[4, 8], [12, 60], ...roles], ['分類', '①移動式設備', '○', '×', '×', '●', '×', '－', '－']),
    line([[4, 12], [16, 60], ...roles], ['定置', '②処理能力', '●', '×', '◎', '●', '◎', '－', '－']),
    line([[4, 8], [12, 172]], ['', '全役職に共通する注記'], true),
  ];
  const result = convertJtd(fixture(String.fromCharCode(...rows.flat(), 90)));
  assert.deepEqual(result.warnings, []);
  assert.match(result.markdown, /\| 事業所類型 \| ←M← \| 保安統括者 \| 保安技術管理者 \| 保安主任者 \| 保安係員 \| 保安企画推進員 \| 最高保安責任者 \| 保安監督者 \|/);
  assert.match(result.markdown, /\| 分類 \| ①移動式設備 \| ○ \| × \| × \| ● \| × \| － \| － \|/);
  assert.match(result.markdown, /\| 定置 \| ②処理能力 \| ● \| × \| ◎ \| ● \| ◎ \| － \| － \|/);
  assert.match(result.markdown, /\|  \| 全役職に共通する注記 \| ←M← \| ←M← \| ←M← \| ←M← \| ←M← \| ←M← \| ←M← \|/);
  assert.match(result.markdown, /\nZ\n$/);
});

test('reconstructs both high-pressure-gas organization charts with their shared row structure', () => {
  const six = [[4, 48], [52, 68], [72, 100], [104, 116], [120, 136], [140, 156]];
  const sixIndented = [[8, 48], ...six.slice(1)];
  const makeRows = (general = false, unknownHeading = false) => {
    const rows = [];
    const closed = new Set([0, 1, 2, 3, 4, 5, 6, 7, 10, 11, 18, 19, 26]);
    const add = (columns, text = [], index = rows.length) => rows.push(gasLine(columns, text, closed.has(index)));
    add([[0, 88]], [general ? '' : '（小規模事業所用）']);
    add([[0, 88], [92, 156]], ['', '平成八年五月一日届出']);
    add([[4, 36], [40, 156]], ['事業所名称', '福島工場']);
    add([[4, 36], [40, 156]], ['事業所所在地', '福島市一丁目']);
    add([[4, 36], [40, 88], [92, 116], [120, 156]], ['連絡担当部課', '安全課', '連絡担当者名', '山田']);
    add([[4, 36], [40, 88], [92, 156]], ['電話番号', '024-000-0000', 'e-mail：mail@example.jp']);
    add([[4, 156]], ['高圧ガス処理能力　事業所総計　50ｍ3／日']);
    add(six, [unknownHeading ? '未対応見出し甲' : general ? '保安責任者等の区分' : '保安統括者等の区分',
      '職名', '氏名', '免状の種類', '選任年月日', '講習受講年月']);
    add(six, [general ? '' : '保安統括者（正）', '所長', '山田', '甲種', '平成八年', '受講済']);
    add([[4, 48]], [general ? '最高保安責任者' : '']);
    add(six, [general ? '' : '同上（代理者）', '代理者', '鈴木', '乙種', '平成九年', '受講済']);
    for (let section = 0; section < 2; section++) {
      add([[4, 156]], [`製造施設の区分（第${section + 1}施設）`]);
      add(sixIndented, [`施設${section + 1}`, '職長', '佐藤', '丙種', '令和八年', '受講済']);
      add([[8, 48]], ['']);
      add(sixIndented, ['', '副主任', '鈴木', '乙種', '令和七年', '受講済']);
      add([[8, 48]], [general ? '保安監督者' : '保安係員']);
      add(sixIndented, ['', '担当', '高橋', '甲種', '令和六年', '受講済']);
      add([[8, 48]], ['']);
      add(sixIndented, ['', '担当', '伊藤', '乙種', '令和五年', '受講済']);
    }
    return rows;
  };
  for (const general of [false, true]) {
    const rows = makeRows(general);
    const result = convertJtd(fixture(String.fromCharCode(...rows.flat(), 90)));
    for (const text of ['福島工場', '福島市一丁目', '安全課', '山田', 'mail@example.jp', '50ｍ3／日',
      '所長', '甲種', '鈴木', general ? '保安監督者' : '保安係員', '伊藤']) {
      assert.ok(result.markdown.includes(text), `missing ${text}`);
    }
    assert.match(result.markdown, /Z\n$/);
    assert.deepEqual(result.warnings, []);
  }
  const fallback = convertJtd(fixture(String.fromCharCode(...makeRows(false, true).flat(), 90)));
  assert.match(fallback.markdown, /未対応見出し甲/);
  assert.match(fallback.markdown, /mail@example\.jp/);
  assert.match(fallback.markdown, /Z\n$/);
});


test('reconstructs large and continuation organization charts and keeps the final data row', () => {
  const six = [[4, 48], [52, 68], [72, 100], [104, 116], [120, 136], [140, 156]];
  const detail = [[4, 8], [12, 16], [20, 48], [52, 68], [72, 100], [104, 116], [120, 136], [140, 156]];
  const detailLabel = detail.slice(0, 3);
  const tailLine = values => {
    const spans = detail;
    const geometry = [143, 39, 160, 0, 1,
      ...spans.flatMap(([left, right]) => [35, 0, 0, right - left]), 35, 0, 0, 0];
    const header = [28, 16, 51, 0, ...geometry, 65535, 0, 51, 0, 16, 31];
    const styles = [
      [28, 0, 12, 0, 71, 0, 5, 528, 12, 0, 0, 31],
      [28, 1, 7, 0, 0, 1, 29, 6, 30, 5, 0, 1, 31],
      [28, 1, 7, 0, 1, 257, 29, 65289, 30, 5, 0, 1, 31],
    ];
    const cells = spans.flatMap(([left, right], index) => [
      ...(index === 2 ? styles.flat() : []),
      28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31,
      ...Array.from(values[index] ?? '', char => char.charCodeAt(0)),
    ]);
    return [...header, ...cells, 14];
  };
  const largeDetailRows = () => [
    gasLine(detail, ['', '', '保安主任者', '職長', '佐藤', '甲種', '令和八年', '受講済']),
    gasLine([[4, 8], [12, 16]], ['製', '⌒']),
    gasLine(detail, ['', '', '', '副主任', '鈴木', '乙種', '令和七年', '受講済']),
    gasLine(detailLabel, ['造', '', '']),
    gasLine(detail, ['', '', '', '担当', '高橋', '丙種', '令和六年', '受講済']),
    gasLine(detailLabel, ['施', '', '']),
    gasLine(detail, ['', '', '', '担当', '伊藤', '乙種', '令和五年', '受講済']),
    gasLine(detail, ['設', '', '保安係員', '担当', '田中', '甲種', '令和四年', '受講済']),
    gasLine(detail, ['', '', '', '担当', '小林', '甲種', '令和三年', '受講済']),
    gasLine(detailLabel, ['の', '', '']),
    gasLine(detail, ['', '', '', '担当', '渡辺', '丙種', '令和二年', '受講済']),
    gasLine(detailLabel, ['区', '', '']),
    gasLine(detail, ['', '', '', '担当', '加藤', '甲種', '平成九年', '受講済']),
    gasLine(detailLabel, ['分', '', '']),
  ];
  const continuationRows = () => [
    gasLine(detail, ['', '', '保安主任者', '職長', '佐藤', '甲種', '令和八年', '受講済']),
    gasLine([[4, 8], [12, 16]], ['', '⌒']),
    gasLine(detail, ['', '', '', '副主任', '鈴木', '乙種', '令和七年', '受講済']),
    gasLine(detailLabel, ['製', '', '']),
    gasLine(detail, ['造', '', '', '担当', '高橋', '丙種', '令和六年', '受講済']),
    gasLine(detailLabel, ['施', '', '']),
    gasLine(detail, ['設', '', '保安係員', '担当', '伊藤', '乙種', '令和五年', '受講済']),
    gasLine(detailLabel, ['の', '', '']),
    gasLine(detail, ['区', '', '', '担当', '田中', '甲種', '令和四年', '受講済']),
    gasLine(detailLabel, ['分', '', '']),
    gasLine(detail, ['', '', '', '担当', '渡辺', '丙種', '令和三年', '受講済']),
    gasLine([[4, 8], [12, 16]], ['', '']),
  ];
  const tail = ['','','','末尾職名','末尾氏名','甲種','令和二年','受講済'];
  const top = [
    gasLine([[0, 88]], ['（大規模事業所用）'], true),
    gasLine([[0, 88], [92, 156]], ['', '平成八年五月一日届出'], true),
    gasLine([[4, 36], [40, 156]], ['事業所名称', '福島工場'], true),
    gasLine([[4, 36], [40, 156]], ['事業所所在地', '福島市一丁目'], true),
    gasLine([[4, 36], [40, 88], [92, 116], [120, 156]], ['連絡担当部課', '安全課', '連絡担当者名', '山田'], true),
    gasLine([[4, 36], [40, 88], [92, 156]], ['電話番号', '024-000-0000', 'e-mail：mail@example.jp'], true),
    gasLine([[4, 156]], ['高圧ガス処理能力 50ｍ3／日'], true),
    gasLine(six, ['保安統括者等の区分', '職名', '氏名', '免状の種類', '選任年月日', '講習受講年月'], true),
    gasLine(six, ['保安統括者（正）', '所長', '山田', '甲種', '平成八年', '受講済']),
    gasLine([[4, 48]], ['']),
    gasLine(six, ['同上（代理者）', '代理者', '鈴木', '乙種', '平成九年', '受講済'], true),
    gasLine(six, ['保安企画推進員', '担当', '高橋', '甲種', '平成十年', '受講済'], true),
    gasLine(six, ['保安技術管理者', '担当', '伊藤', '乙種', '平成十一年', '受講済'], true),
  ];
  const largeInput = fixture(String.fromCharCode(...[...top, ...largeDetailRows()].flat(), ...tailLine(tail), 90));
  const large = convertJtd(largeInput);
  for (const text of ['福島工場', 'mail@example.jp', '保安主任者', '保安係員', '末尾職名', '末尾氏名']) {
    assert.ok(large.markdown.includes(text), `missing ${text}`);
  }
  assert.match(large.markdown, /Z\n$/);
  assert.deepEqual(large.warnings, []);

  for (const withHeader of [true, false]) {
    const bodyRows = continuationRows();
    const lines = withHeader
      ? [gasLine(six, ['保安統括者等の区分', '職名', '氏名', '免状の種類', '選任年月日', '講習受講年月'], true), ...bodyRows]
      : bodyRows;
    const continued = convertJtd(fixture(String.fromCharCode(...lines.flat(), ...tailLine(tail), 90)));
    for (const text of ['保安主任者', '保安係員', '末尾職名', '末尾氏名']) {
      assert.ok(continued.markdown.includes(text), `missing ${text}`);
    }
    assert.match(continued.markdown, /Z\n$/);
    assert.deepEqual(continued.warnings, []);
  }
});


function checkEnteredFields(rows, number) {
  const filled = [...rows];
  const pair = [[4, 48], [52, 156]];
  const columns = number < 8 ? [[4, 68], [72, 88]] : [[4, 64], [68, 76], [80, 88]];
  const header = [...columns, [92, 116], [120, 156]];
  const index = number < 8 ? 0 : 1;
  filled[index] = gasLine(header, number < 8 ? ['', '※', '×整理番号', '番号甲'] : ['', '一般', '', '×整理番号', '番号甲']);
  const convert = lines => convertJtd(fixture(String.fromCharCode(...lines.flat(), 90))).markdown;
  const expected = ['×整理番号 | 番号甲'];
  if (number === 9) {
    const role = [[4, 8], [12, 48], [52, 100], [104, 156]];
    for (const [i, label, left, right] of [[21, '選', '甲種', '乙種'], [24, '解', '丙種', '丁種']]) {
      filled[i] = gasLine(role, [label, '製造保安責任者免状の種類', left, right]);
      filled[i + 2] = gasLine(role, ['任', '保安統括者の氏名', '山田', '鈴木'], true);
      expected.push((i === 21 ? '選任' : '解任') + ' | 製造保安責任者免状の種類 | ' + left + ' | ' + right +
        ' |\n| ↑M↑ | 保安統括者の氏名 | 山田 | 鈴木');
    }
    filled[28] = gasLine(pair, ['', '異動']);
    filled[29] = gasLine(pair, ['解任の理由', '転勤']);
    filled[30] = gasLine(pair, ['', '引継済'], true);
    expected.push('解任の理由 | 異動<br>転勤<br>引継済');
  } else {
    filled[filled.length - 4] = gasLine([[4, 32], [36, 48], [52, 104], [108, 116], [120, 156]],
      ['', '所属', '技術|部', '氏名', '山田']);
    expected.push('所属 | 技術\\|部', '氏名 | 山田');
  }
  filled[10] = gasLine(pair, ['', '追記甲'], number !== 7);
  if (number === 7) {
    filled[17] = gasLine(pair, ['許可年月日及び', '令和八年'], false);
    filled[18] = gasLine(pair, ['許可番号', '第七号'], true);
    expected.push('許可年月日及び<br>許可番号 | 令和八年<br>第七号');
  }
  if (number === 8) {
    filled[2] = gasLine(header, ['', '', '○制定', '', '']);
    expected.push('○制定');
  }
  const markdown = convert(filled);
  assert.ok(markdown.includes('追記甲'));
  for (const value of expected) assert.ok(markdown.includes(value), value);
  assert.equal(markdown.split('山田').length - 1, number === 9 ? 2 : 1);
  assert.ok(markdown.endsWith('Z\n'));
  const broken = [...filled];
  broken[11] = gasLine([[4, 48], [53, 156]], ['', '列ずれ']);
  for (const input of [broken, filled.slice(0, -1)]) {
    const fallback = convert(input);
    for (const value of ['番号甲', '山田', 'Z']) assert.ok(fallback.includes(value), value);
    assert.ok(!fallback.includes('| 項目 | 記入欄 |'));
  }
}

test('keeps inspection choices, certificate lines and contacts in a grid with a ruled margin', () => {
  const edge = [158, 160];
  const line = (columns, texts = []) => gasLine([...columns, edge], texts);
  const rule = (text = '') => gasLine([edge], [text], true);
  const header = [[4, 66], [70, 86], [90, 114], [118, 154]];
  const short = header.slice(0, 2);
  const pair = [[4, 46], [50, 154]];
  const rows = [rule(), line(header, ['※', '※', '×整理番号', '受付甲']),
    line(short, ['高圧ガス保安協会', '一般']), line(header, ['', '', '×審査結果', '審査乙']),
    line(short, ['指定保安検査機関', '液石']), line(header, ['', '', '×受理年月日', '受理丙']),
    line(short, ['保安検査受検届書', '特定']), line(header, ['', '', '×許可番号', '許可丁']), rule()];
  const band = (...entries) => rows.push(...entries.map(entry => line(pair, entry)), rule());
  band(['名称', '工場'], [], ['(事業所の名称を含む｡)']);
  band(['', '〒'], ['事務所（本社）所在地', '本社住所'], [], ['', 'TEL FAX']);
  band(['', '〒'], ['事業所所在地', '工場住所'], [], ['', 'TEL FAX']);
  band([], ['検査を受けた特定施設', '施設甲'], []);
  band(['', '※ 交付日'], ['', '追記'], ['保安検査証の検査番号', '高圧ガス保安協会'],
    ['', '指定本検査機関名（東|西）'], ['', '第七号']);
  band([], ['検査を受けた年月日', '検査日'], []);
  rows.push(line([[4, 30], [34, 46], [50, 102], [106, 114], [118, 154]], ['', '所属', '検査部', '氏名', '鈴木']),
    line([[4, 30]], ['連絡先']), line([[4, 30], [34, 46], [50, 154]], ['', '電話', '123']),
    line([[4, 30], [34, 46], [50, 154]], ['', 'e-mail', 'sample@example.org']), rule());
  const convert = lines => convertJtd(fixture(String.fromCharCode(...lines.flat(), 90)));
  const { markdown, warnings } = convert(rows);
  assert.deepEqual(warnings, []);
  assert.ok(markdown.includes('| ※<br>高圧ガス保安協会<br>指定保安検査機関<br>保安検査受検届書 | ※ | ×整理番号 | 受付甲 |'));
  assert.ok(markdown.includes('| 保安検査証の検査番号 | ※ 交付日<br>追記<br>高圧ガス保安協会<br>指定本検査機関名（東\\|西）<br>第七号 |'));
  assert.ok(markdown.includes('| 所属 | 検査部 |\n| 氏名 | 鈴木 |'));
  assert.equal(markdown.split('第七号').length - 1, 1);
  assert.ok(markdown.endsWith('Z\n'));
  for (const ending of [[], rule('余白追記')]) {
    const fallback = convert([...rows.slice(0, -1), ending]).markdown;
    assert.doesNotMatch(fallback, /項目 \| 記入欄/);
    for (const value of ['受付甲', '第七号', '鈴木', 'Z', ...(ending.length ? ['余白追記'] : [])]) {
      assert.ok(fallback.includes(value), value);
    }
  }
});

test('reconstructs the high-pressure-gas chief supervisor appointment notice', () => {
  const five = [[4, 64], [68, 76], [80, 88], [92, 116], [120, 156]];
  const headerThree = [[4, 64], [68, 76], [80, 88]];
  const two = [[4, 48], [52, 156]];
  const role = [[4, 8], [12, 48], [52, 100], [104, 156]];
  const rows = [gasLine(five, ['', '※', '※', '', '']), gasLine(five, ['', '一般', '', '×整理番号', '']),
    gasLine(five, ['', '', '選任', '', '']), gasLine(headerThree, ['高圧ガス保安統括者届書', '液石', '']),
    gasLine(five), gasLine(five, ['', '特定', '解任', '×受理年月日', '年　　月　　日']),
    gasLine(five, [], true)];
  const labels = new Map([[8, '名称'], [9, '(事業所の名称を含む｡)'], [12, '事務所（本社）所在地'],
    [16, '事業所所在地'], [19, '保安統括者の区分'], [20, '製造施設の区分']]);
  const values = new Map([[11, '〒'], [14, 'TEL　　　　　　　　　　FAX'], [15, '〒'], [18, 'TEL　　　　　　　　　　FAX']]);
  for (let i = 7; i < 21; i++) rows.push(gasLine(two, [labels.get(i) ?? '', values.get(i) ?? ''], [10, 14, 18, 19, 20].includes(i)));
  rows.push(gasLine(role, ['選', '製造保安責任者免状の種類', '', '']));
  rows.push(gasLine([[4, 8]], ['']));
  rows.push(gasLine(role, ['任', '保安統括者の氏名', '', ''], true));
  rows.push(gasLine(role, ['解', '製造保安責任者免状の種類', '', '']));
  rows.push(gasLine([[4, 8]], ['']));
  rows.push(gasLine(role, ['任', '保安統括者の氏名', '', ''], true));
  rows.push(gasLine(two, ['選任・解任年月日', '平成　　　年　　　月　　　日'], true));
  rows.push(gasLine(two, ['', '']));
  rows.push(gasLine(two, ['解任の理由', '']));
  rows.push(gasLine(two, ['', ''], true));
  const result = convertJtd(fixture(String.fromCharCode(...rows.flat(), 90)));
  assert.match(result.markdown, /\| 高圧ガス保安統括者届書 \| ※ \| ※ \|/);
  assert.match(result.markdown, /\| 選任 \| 製造保安責任者免状の種類 \|/);
  assert.match(result.markdown, /\| ↑M↑ \| 保安統括者の氏名 \|/);
  assert.match(result.markdown, /\| 選任・解任年月日 \| 平成/);
  assert.match(result.markdown, /\| 解任の理由 \|  \|/);
  assert.deepEqual(result.warnings, []);
  checkEnteredFields(rows, 9);
});

test('reconstructs the high-pressure-gas prevention rules notice with its change choices', () => {
  const five = [[4, 64], [68, 76], [80, 88], [92, 116], [120, 156]];
  const headerThree = [[4, 64], [68, 76], [80, 88]];
  const two = [[4, 48], [52, 156]];
  const rows = [gasLine(five, ['', '※', '※', '', '']), gasLine(five, ['', '一般', '', '×整理番号', '']),
    gasLine(five, ['', '', '制定', '', '']), gasLine(headerThree, ['危害予防規程届書', '液石', '']),
    gasLine(five, ['', '', '変更', '', '']), gasLine(five, ['', '特定', '', '×受理年月日', '年　　月　　日']),
    gasLine(five, ['', '', '', '', ''], true)];
  const labels = new Map([[8, '名称'], [9, '(事業所の名称を含む｡)'], [13, '事務所（本社）所在地'], [17, '事業所所在地']]);
  const values = new Map([[11, '〒'], [14, 'TEL　　　　　　　　　　FAX'], [15, '〒'], [18, 'TEL　　　　　　　　　　FAX']]);
  for (let i = 7; i < 19; i++) rows.push(gasLine(two, [labels.get(i) ?? '', values.get(i) ?? ''], [10, 14, 18].includes(i)));
  rows.push(gasLine([[4, 32], [36, 48], [52, 104], [108, 116], [120, 156]], ['', '所属', '', '氏名', '']));
  rows.push(gasLine([[4, 32]], ['連絡先']));
  rows.push(gasLine([[4, 32], [36, 48], [52, 156]], ['', '電話', '－（　　　）－　　　　　　内線（　　　　）']));
  rows.push(gasLine([[4, 32], [36, 48], [52, 156]], ['', 'e-mail', ''], true));
  const result = convertJtd(fixture(String.fromCharCode(...rows.flat(), 90)));
  assert.match(result.markdown, /\| 危害予防規程届書 \| ※ \| ※ \|/);
  assert.match(result.markdown, /\| ↑M↑ \| 一般 \|  \| ×整理番号 \|/);
  assert.match(result.markdown, /\| ↑M↑ \|  \| 制定 \|/);
  assert.match(result.markdown, /\| ↑M↑ \|  \| 変更 \|/);
  assert.match(result.markdown, /\| 事務所（本社）所在地 \| 〒<br>TEL/);
  assert.deepEqual(result.warnings, []);
  checkEnteredFields(rows, 8);
});

test('reconstructs the high-pressure-gas completion inspection form with its date fields', () => {
  const four = [[4, 68], [72, 88], [92, 116], [120, 156]];
  const twoHeader = [[4, 68], [72, 88]];
  const two = [[4, 48], [52, 156]];
  const rows = [gasLine(four, ['', '※', '×整理番号', '']), gasLine(twoHeader, ['', '一般']),
    gasLine(four, ['', '', '×審査結果', '']), gasLine(twoHeader, ['製造施設完成検査申請書', '液石']),
    gasLine(four, ['', '', '×受理年月日', '年　　月　　日']), gasLine(twoHeader, ['', '特定']),
    gasLine(four, ['', '', '×許可番号', ''], true)];
  const labels = new Map([[7, '名称'], [8, '(事業所の名称を含む｡)'], [11, '事務所(本社)所在地'],
    [15, '事業所所在地'], [17, '許可年月日及び'], [18, '許可番号'], [20, '完成年月日']]);
  const values = new Map([[9, '〒'], [12, 'TEL　　　　　　　　　　FAX'], [13, '〒'], [16, 'TEL　　　　　　　　　　FAX'],
    [17, '平成　　　年　　　月　　　日'], [18, '福島県指令消第　　　　　号'], [20, '平成　　　年　　　月　　　日']]);
  for (let i = 7; i < 22; i++) rows.push(gasLine(two, [labels.get(i) ?? '', values.get(i) ?? ''], [8, 12, 16, 18, 21].includes(i)));
  rows.push(gasLine([[4, 32], [36, 48], [52, 104], [108, 116], [120, 156]], ['', '所属', '', '氏名', '']));
  rows.push(gasLine([[4, 32]], ['連絡先']));
  rows.push(gasLine([[4, 32], [36, 48], [52, 156]], ['', '電話', '－（　　　）－　　　　　　内線（　　　　）']));
  rows.push(gasLine([[4, 32], [36, 48], [52, 156]], ['', 'e-mail', ''], true));
  const result = convertJtd(fixture(String.fromCharCode(...rows.flat(), 90)));
  assert.match(result.markdown, /\| 製造施設完成検査申請書 \| ※ \| ×整理番号 \|/);
  assert.match(result.markdown, /\| 許可年月日及び<br>許可番号 \| 平成.*福島県指令消第/);
  assert.match(result.markdown, /\| 完成年月日 \| 平成/);
  assert.deepEqual(result.warnings, []);
  checkEnteredFields(rows, 7);
});

test('reconstructs the high-pressure-gas change permit form as separated field grids', () => {
  const four = [[4, 68], [72, 88], [92, 116], [120, 156]];
  const twoHeader = [[4, 68], [72, 88]];
  const two = [[4, 48], [52, 156]];
  const rows = [
    gasLine(four, ['', '※', '×整理番号', '']),
    gasLine(twoHeader, ['', '一般']),
    gasLine(four, ['高圧ガス製造施設等', '', '×審査結果', '']),
    gasLine(twoHeader, ['', '液石']),
    gasLine(four, ['変更許可申請書', '', '×受理年月日', '年　　月　　日']),
    gasLine(twoHeader, ['', '特定']),
    gasLine(four, ['', '', '×許可番号', ''], true),
  ];
  const fieldLabels = new Map([[8, '名称'], [9, '(事業所の名称を含む｡)'], [13, '事務所（本社）所在地'],
    [17, '事業所所在地'], [22, '変更の種類']]);
  for (let i = 7; i < 26; i++) {
    const text = fieldLabels.get(i) ?? (i === 11 || i === 15 ? '〒' : i === 14 || i === 18 ? 'TEL　　　　　　　　　　FAX' : '');
    rows.push(gasLine(two, [fieldLabels.has(i) ? text : '', fieldLabels.has(i) ? '' : text], [10, 14, 18, 25].includes(i)));
  }
  rows.push(gasLine([[4, 32], [36, 48], [52, 104], [108, 116], [120, 156]], ['', '所属', '', '氏名', '']));
  rows.push(gasLine([[4, 32]], ['連絡先']));
  rows.push(gasLine([[4, 32], [36, 48], [52, 156]], ['', '電話', '－（　　　）－　　　　　　内線（　　　　）']));
  rows.push(gasLine([[4, 32], [36, 48], [52, 156]], ['', 'e-mail', ''], true));
  const source = rows.flat();
  const result = convertJtd(fixture(String.fromCharCode(...source, 90)));
  assert.match(result.markdown, /\| 高圧ガス製造施設等<br>変更許可申請書 \| ※ \| ×整理番号 \|/);
  assert.match(result.markdown, /\| 名称<br>\(事業所の名称を含む｡\) \|  \|/);
  assert.match(result.markdown, /\| 事務所（本社）所在地 \| 〒<br>TEL/);
  assert.match(result.markdown, /\| 電話 \| －（　　　）－.*内線/);
  assert.match(result.markdown, /Z\n$/);
  assert.deepEqual(result.warnings, []);
  checkEnteredFields(rows, 5);
  assert.doesNotMatch(convertJtd(fixture(String.fromCharCode(...rows.slice(0, 6).flat(),
    ...gasLine(four, ['別の申請書', '', '×受理年月日', '年　　月　　日'], true), ...rows.slice(7).flat(), 90))).markdown,
    /\| 項目 \| 記入欄 \|/);
});

test('reconstructs container inspection office registration forms with touching column boundaries', () => {
  const line = (spans, texts = [], closed = false) => {
    const geometry = [143, 7 + 4 * spans.length, 160, 0, 1,
      ...spans.flatMap(([left, right]) => [35, 0, closed ? 8 : 0, right - left]),
      35, 0, 0, 0];
    const size = 16 + geometry.length;
    const cells = spans.flatMap(([left, right], index) => [
      28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31,
      ...Array.from(texts[index] ?? '', char => char.charCodeAt(0)),
    ]);
    return [28, 16, size, 0, 32, 4, 6, 0, 6, 0, ...geometry,
      65535, 0, size, 0, 16, 31, ...cells, 14];
  };
  const three = [[4, 56], [60, 108], [112, 156]];
  const two = [[4, 56], [60, 156]];
  const eligibility = [[4, 36], [40, 120], [124, 156]];
  const leftLabel = [[4, 36]];
  const contact = [[4, 36], [40, 48], [52, 104], [108, 116], [120, 156]];
  const phone = [[4, 36], [40, 48], [52, 156]];
  const makeForm = (title, leadingFields = false) => {
    const rows = [];
    if (leadingFields) {
      rows.push(line(three, ['', '×整理番号', '']));
      rows.push(line(three));
      rows.push(line(three, [title, '×受理年月日', '']));
      rows.push(line(three));
      rows.push(line(three, ['', '×審査結果', '年 月 日'], true));
    } else {
      rows.push(line(three, [title, '×整理番号', '']));
      rows.push(line(three, ['', '×受理年月日', '']));
      rows.push(line(three, ['', '×審査結果', '年 月 日'], true));
    }
    for (let index = 0; index < 9; index++) rows.push(line(two, [], index % 3 === 2));
    for (let index = 0; index < 18; index++) {
      const spans = [3, 8, 10, 14].includes(index) ? leftLabel : eligibility;
      const texts = index === 0 ? ['', '１ 欠格事由の確認', ''] :
        index === 10 ? ['関する事項', '', ''] : [];
      rows.push(line(spans, texts, index === 17));
    }
    rows.push(line(contact, ['', '所属', '', '氏名', '']));
    rows.push(line(leftLabel, ['連絡先']));
    rows.push(line(phone, ['', '電話', '内線'], true));
    return rows.flat();
  };

  for (const title of ['容器検査所登録申請書', '容器検査所登録更新申請書']) {
    for (const leadingFields of [false, true]) {
      const words = makeForm(title, leadingFields);
      const result = readRuledTable(words, 0);
      assert.ok(result);
      assert.equal(result.end, words.length);
      assert.match(result.markdown, new RegExp(title));
      assert.match(result.markdown, /欠格事由/);
      assert.match(result.markdown, /連絡先/);
      assert.match(result.markdown, /電話/);
      assert.ok(result.markdown.split('\n').filter(line => line.startsWith('|'))
        .every(line => line.split('|').length === 10));
    }
  }
  assert.equal(readRuledTable(makeForm('別の申請書'), 0), undefined);
});

test('reconstructs the container inspection required documents with their remarks column', () => {
  const line = (columns, texts = [], closed = false) => {
    const geometry = [143, 7 + 4 * columns.length, 176, 0, 1,
      ...columns.flatMap(([left, right]) => [35, 0, closed ? 8 : 0, right - left]), 35, 0, 0, 0];
    const size = 16 + geometry.length;
    const cells = columns.flatMap(([left, right], index) => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31,
      ...Array.from(texts[index] ?? '', char => char.charCodeAt(0))]);
    return [28, 16, size, 0, 32, 4, 6, 0, 6, 0, ...geometry, 65535, 0, size, 0, 16, 31, ...cells, 14];
  };
  const margin = [[0, 8]];
  const header = [[0, 8], [12, 16], [20, 92], [96, 172]];
  const continuation = [[0, 8], [16, 22], [26, 92], [96, 172]];
  const rows = [
    line(margin, [], true),
    line(header, ['', '№', '必要となる書類', '備考']),
    line(margin, [], true),
    line(continuation, ['', '', '', '1 超低温容器以外の容器再検査設備']),
    line(continuation, ['', '', '', '圧力計、膨張計、はかり、水槽、錆落']),
    line(continuation, ['', '', '', 'し設備、洗浄設備、乾燥設備、内部照']),
    line(continuation, ['', '(4)', '容器再検査設備の仕様書、構造図等', '明検査設備、その他の設備（バルブ脱着']),
    line(continuation, ['', '', '', '器、底部測定器、塗装設備等）等']),
    line(continuation),
    line(continuation, ['', '', '', '2 超低温容器の容器再検査設備']),
    line(continuation, ['', '', '', '気密試験設備（圧力計）、断熱性能']),
    line(continuation, ['', '', '', '試験設備（重さ計、流量計）、その他の']),
    line(continuation, ['', '', '', '設備（塗装設備等）']),
    line(margin),
    line(continuation, ['', '(5)', '残ガス回収のための設備の仕様書、', '可燃性ガス及び毒性ガスの容器再検査を']),
    line(continuation, ['', '', '構造図等', '行う容器検査所の場合']),
    line(margin),
    line(continuation, ['', '(6)', '容器再検査合否判定基準', '']),
    line(margin),
    line(continuation, ['', '(7)', '附属品再検査工程', '附属品再検査を行う容器検査所の場合']),
    line(continuation, ['', '', '', '以下(8)、(9)項において同じ']),
    line(margin),
    line(continuation, ['', '(8)', '附属品再検査設備の仕様書、構造図等', '気密試験、性能検査のための設備']),
    line(margin),
    line(continuation, ['', '(9)', '附属品再検査合否判定基準', '']),
    line(margin),
    line(continuation, ['', '(10)', '容器検査所登録マーク（刻印）', '使用するマーク（刻印）の拓本等']),
    line(margin, [], true),
    line(header, ['', '', '', '登録更新の申請にあっては、現容器検査所']),
    line(header, ['', '４', '容器検査所登録票', '登録票（「法的には、交付を受けた日から']),
    line(header, ['', '', '', '５年を経過したとき」となっていますが、']),
    line(header, ['', '', '', '申請時に添付してください）']),
    line(margin, [], true),
  ];
  const source = rows.flat();
  const result = convertJtd(fixture(String.fromCharCode(...source, 90)));
  assert.deepEqual(result.warnings, []);
  const table = result.markdown.split('\n').filter(line => line.startsWith('|'));
  assert.equal(table.length, 10);
  assert.equal(table[0], '| No. | 必要となる書類 | 備考 |');
  assert.ok(table[2].includes('(4)') && table[2].includes('容器再検査設備の仕様書、構造図等'));
  assert.ok(table[2].includes('超低温容器以外の容器再検査設備') && table[2].includes('超低温容器の容器再検査設備'));
  assert.ok(table[3].includes('(5)') && table[3].includes('残ガス回収のための設備の仕様書、<br>構造図等'));
  assert.ok(table[4].includes('(6)') && table[4].includes('容器再検査合否判定基準'));
  assert.ok(table[5].includes('(7)') && table[5].includes('以下(8)、(9)項において同じ'));
  assert.ok(table[6].includes('(8)') && table[6].includes('附属品再検査設備の仕様書、構造図等'));
  assert.ok(table[7].includes('(9)') && table[7].includes('附属品再検査合否判定基準'));
  assert.ok(table[8].includes('(10)') && table[8].includes('使用するマーク（刻印）の拓本等'));
  assert.ok(table[9].includes('| ４ | 容器検査所登録票 |') && table[9].includes('申請時に添付してください）'));
  assert.doesNotMatch(result.markdown, /←M←/);
  assert.ok(result.markdown.endsWith('Z\n'));
  const mismatched = [...rows];
  mismatched[1] = line(header, ['', '№', '別の一覧', '備考']);
  assert.equal(readRuledTable(mismatched.flat(), 0), undefined);
});

test('reconstructs the tower and vessel equipment list header with its grouped units', () => {
  const line = (columns, texts = [], closed = false) => {
    const geometry = [143, 7 + 4 * columns.length, 344, 0, 1,
      ...columns.flatMap(([left, right]) => [35, 0, closed ? 8 : 0, right - left]), 35, 0, 0, 0];
    const size = 16 + geometry.length;
    const cells = columns.flatMap(([left, right], index) => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31,
      ...Array.from(texts[index] ?? '', char => char.charCodeAt(0))]);
    return [28, 16, size, 0, 32, 4, 6, 0, 6, 0, ...geometry, 65535, 0, size, 0, 16, 31, ...cells, 14];
  };
  const margin = [[0, 8]];
  const body = [[0, 8], [12, 28], [32, 44], [48, 64], [68, 80], [84, 96], [100, 112],
    [116, 128], [132, 144], [148, 160], [164, 176], [180, 192], [196, 208], [212, 224],
    [228, 240], [244, 256], [260, 272], [276, 288], [292, 304], [308, 336]];
  const grouped = [[0, 8], [12, 28], [32, 44], [48, 64], [68, 80], [84, 112], [116, 144],
    [148, 176], [180, 192], [196, 224], [228, 256], [260, 304], [308, 336]];
  const baseLabels = [[0, 8], [12, 28], [32, 44], [48, 64], [68, 80], [180, 192], [308, 336]];
  const gasGroup = [[0, 8], [12, 28], [32, 44], [48, 64], [68, 80], [84, 96], [100, 112],
    [116, 128], [132, 144], [148, 160], [164, 176], [180, 192], [196, 208], [212, 224],
    [228, 240], [244, 256], [260, 288], [292, 304], [308, 336]];
  const gasLabel = [[0, 8], [12, 28], [32, 44], [48, 64], [68, 80], [84, 96], [100, 112],
    [116, 128], [132, 144], [148, 160], [164, 176], [180, 192], [196, 208], [212, 224],
    [228, 240], [244, 256], [292, 304], [308, 336]];
  const leafHeader = [
    '機器名称', '型式', '主要寸法（㎜）', '内容積（ｍ3）', '材質・胴', '材質・鏡',
    '使用肉厚・胴', '使用肉厚・鏡', '必要肉厚・胴', '必要肉厚・鏡', '内容物', '圧力・設計',
    '圧力・常用', '温度・設計', '温度・常用',
    '高圧ガス・ガス設備及び検査の区分：高圧ガス設備・特定',
    '高圧ガス・ガス設備及び検査の区分：高圧ガス設備・認定',
    '高圧ガス・ガス設備及び検査の区分：ガス設備', '備考',
  ];
  const firstValues = ['機器A', '型式A', '寸法A', '容積A', '材質A胴', '材質A鏡', '使用A胴', '使用A鏡',
    '必要A胴', '必要A鏡', '内容A', '圧力A設計', '圧力A常用', '温度A設計', '温度A常用', '特定A', '認定A', 'ガス設備A', '備考A'];
  const secondValues = firstValues.map(value => `${value}2`);
  secondValues[3] = '';
  secondValues[14] = '';
  const topLabels = Array(13).fill('');
  topLabels[11] = '高圧ガス・ガス設備';
  const middleLabels = Array(13).fill('');
  Object.assign(middleLabels, { 5: '材質', 6: '使用肉厚', 7: '必要肉厚', 9: '圧力', 10: '温度' });
  const lowerLabels = Array(13).fill('');
  lowerLabels[11] = '及び検査の区分';
  const gasTopLabels = Array(19).fill('');
  gasTopLabels[16] = '高圧ガス設備';
  const gasLabels = Array(18).fill('');
  gasLabels[16] = 'ガス';
  const leafLabels = Array(20).fill('');
  Object.assign(leafLabels, { 5: '胴', 6: '鏡', 7: '胴', 8: '鏡', 9: '胴', 10: '鏡',
    12: '設計', 13: '常用', 14: '設計', 15: '常用' });
  const units = Array(20).fill('');
  Object.assign(units, { 3: '（㎜）', 4: '(ｍ3)', 16: '特定', 17: '認定', 18: '設備' });
  const rows = [
    line(margin, [], true),
    line(grouped, topLabels),
    line(grouped, middleLabels),
    line(grouped, lowerLabels),
    line(baseLabels, ['', '機器名称', '型式', '主要寸法', '内容積', '内容物', '備考']),
    line(gasGroup, gasTopLabels),
    line(gasLabel, gasLabels),
    line(body, leafLabels),
    line(body, units),
    line(body),
    line(margin, [], true),
    line(body, ['', ...firstValues]),
    line(margin, [], true),
    line(body, ['', ...secondValues]),
    line(margin, [], true),
  ];
  const source = rows.flat();
  const result = convertJtd(fixture(String.fromCharCode(...source, 90)));
  assert.deepEqual(result.warnings, []);
  const table = result.markdown.split('\n').filter(line => line.startsWith('|'));
  assert.equal(table.length, 4);
  assert.equal(table[0], `| ${leafHeader.join(' | ')} |`);
  assert.equal(table[2], `| ${firstValues.join(' | ')} |`);
  assert.equal(table[3], `| ${secondValues.join(' | ')} |`);
  assert.doesNotMatch(result.markdown, /←M←/);
  assert.ok(result.markdown.endsWith('Z\n'));
  const mismatched = [...rows];
  const wrongGroupLabels = [...middleLabels];
  wrongGroupLabels[5] = '別の見出し';
  mismatched[2] = line(grouped, wrongGroupLabels);
  const fallback = readRuledTable(mismatched.flat(), 0);
  assert.ok(fallback);
  assert.ok(fallback.markdown.includes('別の見出し') && fallback.markdown.includes('機器A'));
  assert.doesNotMatch(fallback.markdown, /材質・胴/);
  const unexpectedHeader = [...rows];
  const extraText = [...topLabels];
  extraText[1] = '追加注記';
  unexpectedHeader[1] = line(grouped, extraText);
  const extraFallback = readRuledTable(unexpectedHeader.flat(), 0);
  assert.ok(extraFallback);
  assert.ok(extraFallback.markdown.includes('追加注記') && extraFallback.markdown.includes('機器A'));
  assert.doesNotMatch(extraFallback.markdown, /材質・胴/);
});

function syntheticAccidentNotice({ title = '事故届書', changedLabel = false } = {}) {
  const row = (columns, texts = []) => {
    const prefix = [32, 4, 2, 0, 2, 0];
    const geometry = [176, 0, 1, ...columns.flatMap(([left, right]) => [35, 0, 0, right - left])];
    const length = 12 + prefix.length + geometry.length;
    const cells = columns.flatMap(([left, right], index) => [28, 48, 12, 0, left, right, 255, 0, 12, 0, 48, 31,
      ...Array.from(texts[index] ?? '', char => char.charCodeAt(0))]);
    return [28, 16, length, 0, ...prefix, 143, geometry.length, ...geometry,
      65535, 0, length, 0, 16, 31, ...cells, 14];
  };
  const header = [[4, 68], [72, 88], [92, 116], [120, 156], [160, 176]];
  const body = [[4, 48], [52, 156], [160, 176]];
  const boundary = () => row([[0, 0], [160, 176]], ['', '']);
  const main = (label = '', value = '') => row(body, [label, value, '']);
  const contacts = [
    row([[4, 36], [40, 48], [52, 104], [108, 116], [120, 156], [160, 176]],
      ['', '所属', '営業部', '氏名', '担当者', '']),
    row([[4, 36], [160, 176]], ['連絡先', '']),
    row([[4, 36], [40, 48], [52, 156], [160, 176]], ['', '電話', '03-1234-5678', '']),
  ];
  return [
    boundary(),
    row(header, ['', '※', '', '', '']),
    row(header, ['', '一般', changedLabel ? '別の欄名' : '×整理番号', '', '']),
    row(header, ['', '', '', '', '']),
    row(header, [title, '液石', '', '', '']),
    row(header, ['', '', '', '', '']),
    row(header, ['', '冷凍', '×受理年月日', '年　月　日', '']),
    row(header, ['', '', '', '', '']),
    boundary(),
    main(), main('氏名又は名称', '申請者の値'),
    main('(事業所の名称又は販売所の名称を含む｡)'), main(),
    boundary(),
    main('', '〒123-4567'), main('住所又は事務所（本社）所在地'), main('', '住所記入値'),
    boundary(),
    main('', '〒987-6543'), main('事業所所在地'), main('', '事業所住所値'),
    boundary(),
    main(), main('事故発生日時', '平成5年6月7日8時9分頃（24時間制）'), main(),
    boundary(),
    main(), main('事故発生場所', '事故場所の値'), main(),
    boundary(),
    main(), main('事故の状況', '別紙「事故状況報告書」のとおり'), main(),
    boundary(),
    ...contacts,
    boundary(),
  ];
}

test('reconstructs the accident notice fields and leaves the following report prose', () => {
  const suffix = '次ページの事故状況報告書本文';
  const result = convertJtd(fixture(String.fromCharCode(...syntheticAccidentNotice().flat(), ...Array.from(suffix, c => c.charCodeAt(0)))));
  assert.deepEqual(result.warnings, []);
  assert.ok(result.markdown.startsWith('| 項目 | 記載内容 |\n'));
  assert.match(result.markdown, /\| 帳票名 \| 事故届書 \|/);
  assert.match(result.markdown, /\| 種別 \| 一般・液石・冷凍 \|/);
  assert.match(result.markdown, /\| 整理番号 \| ×整理番号 \|/);
  assert.match(result.markdown, /\| 氏名又は名称.*申請者の値/s);
  assert.match(result.markdown, /\| 住所又は事務所（本社）所在地 \| 〒123-4567<br>住所記入値 \|/);
  assert.match(result.markdown, /\| 事故発生日時 \| 平成5年6月7日8時9分頃（24時間制） \|/);
  assert.match(result.markdown, /\| 連絡先（所属） \| 営業部 \|/);
  assert.match(result.markdown, /\| 連絡先（氏名） \| 担当者 \|/);
  assert.match(result.markdown, /\| 連絡先（電話） \| 03-1234-5678 \|/);
  assert.ok(result.markdown.endsWith(`${suffix}\n`));

  const fallback = convertJtd(fixture(String.fromCharCode(...syntheticAccidentNotice({ changedLabel: true }).flat())));
  assert.ok(fallback.markdown.includes('別の欄名'));
  assert.ok(fallback.markdown.includes('申請者の値'));
  assert.doesNotMatch(fallback.markdown, /^\| 項目 \| 記載内容 \|$/m);
});
