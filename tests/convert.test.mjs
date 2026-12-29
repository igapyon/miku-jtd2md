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
