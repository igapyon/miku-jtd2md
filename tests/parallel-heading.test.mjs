import assert from 'node:assert/strict';
import test from 'node:test';
import { parallelHeadingDividers } from '../dist/ruled-table.js';
import { renderMarkdown } from '../dist/markdown-renderer.js';

function paragraph(geometry) {
  const length = geometry.length + 16;
  return [28, 16, length, 0, 32, 4, 2, 0, 2, 0, ...geometry, 65535, 0, length, 0, 16, 31];
}

function cell(left, right, flag, text = '') {
  return [28, 48, 12, 0, left, right, flag, 0, 12, 0, 48, 31,
    ...Array.from(text, character => character.charCodeAt(0))];
}

function document(followingLeftEnd = 84) {
  const geometry = [143, 15, 176, 0, 1, 35, 0, 0, 82, 35, 0, 0, 86, 35, 0, 0, 0];
  const header = paragraph(geometry);
  const leftHeading = cell(4, 84, 1, '左');
  const rightHeading = cell(88, 172, 1, '右');
  const separator = [...header, ...cell(0, 0, 255), 14];
  const firstRow = [...header, ...cell(4, 12, 1, '１'), ...cell(16, 84, 255, '甲'),
    ...cell(88, 96, 1, '１'), ...cell(100, 172, 255, '乙'), 14];
  const object = [28, 0, 14, 0, 48, 65535, 1287, 18, 13, 0, 14, 0, 0, 31,
    28, 1, 7, 0, 0, 1, 29, 2, 30, 5, 0, 1, 31];
  const nextLeft = cell(4, followingLeftEnd, 255, '続き');
  const nextNumber = cell(88, 96, 1, '２');
  const prefix = [...header, ...leftHeading, ...rightHeading, 14, ...separator, ...firstRow];
  const nextRightOffset = prefix.length + object.length + header.length + nextLeft.length;
  return {
    words: [...prefix, ...object, ...header, ...nextLeft, ...nextNumber,
      ...cell(100, 172, 255, '次の事由'), 14],
    objectOffset: prefix.length,
    headingOffset: header.length + leftHeading.length,
    nextRightOffset,
    nextDescriptionOffset: nextRightOffset + nextNumber.length,
  };
}

test('continues separating parallel fields after an object with no rendered output', () => {
  const sample = document();
  const dividers = parallelHeadingDividers(sample.words, 0, () => false);
  assert.equal(dividers.get(sample.headingOffset), ' / ');
  assert.equal(dividers.get(sample.nextRightOffset), ' / ');
  assert.equal(dividers.get(sample.nextDescriptionOffset), ' ');
});

test('stops scanning at a rendered object or a cell crossing the column boundary', () => {
  const sample = document();
  const atObject = parallelHeadingDividers(sample.words, 0, offset => offset === sample.objectOffset);
  assert.equal(atObject.get(sample.headingOffset), ' / ');
  assert.equal(atObject.has(sample.nextRightOffset), false);
  const crossing = document(90);
  const atCrossing = parallelHeadingDividers(crossing.words, 0, () => false);
  assert.equal(atCrossing.has(crossing.nextRightOffset), false);
});

function independentLists({ closeLeft = true } = {}) {
  const line = (runs, cells) => [
    ...paragraph([143, 7 + 4 * runs.length, 176, 0, 1, ...runs.flat(), 35, 0, 0, 0]),
    ...cells.flat(),
    14,
  ];
  const vertical = width => [35, 0, 0, width];
  const horizontal = width => [39, 0, 36, width];
  const standard = [10, 70, 10, 74].map(vertical);
  const closed = [10, 70, 10, 74].map(horizontal);
  const leftOpen = [10, 10, 8, 48].map(vertical);
  const contact = [10, 70, 88].map(vertical);
  const description = (text, left = 38) => cell(left, 84, 255, text);

  return [
    ...line([82, 86].map(vertical), [cell(4, 84, 1, '左の理由'), cell(88, 172, 1, '右の理由')]),
    ...line(closed, [cell(0, 0, 255)]),
    ...line(standard, [
      cell(4, 12, 1, '１'), description('左の最初', 16),
      cell(88, 96, 1, '１'), cell(100, 172, 255, '右の最初'),
    ]),
    ...line(closed, [cell(0, 0, 255)]),
    ...line([...leftOpen, vertical(10), vertical(74)], [
      cell(16, 24, 255, '甲'), description('最初の選択肢'),
      cell(88, 96, 1, '２'), cell(100, 172, 255, '右の最後'),
    ]),
    ...line([...leftOpen, horizontal(10), horizontal(74)], [cell(0, 0, 255)]),
    ...line(contact, [
      cell(4, 12, 1, '２'), cell(16, 24, 255, '乙丙'),
      description('次の選択肢'), cell(88, 176, 255, '連絡先'),
    ]),
    ...line(contact, [cell(16, 24, 255, '　丁')]),
    ...line([closeLeft ? horizontal(10) : vertical(10), horizontal(70), vertical(88)],
      [cell(88, 176, 255, '電話番号')]),
    ...Array.from('次の節', character => character.charCodeAt(0)),
    14,
  ];
}

test('restores independent lists and reads vertical labels without collapsing empty slots', () => {
  const markdown = renderMarkdown(independentLists());
  assert.match(markdown, /\| １ 左の最初 \| １ 右の最初 \|/);
  assert.match(markdown, /\| ２ 甲乙丙丁<br>最初の選択肢<br>次の選択肢 \| ２ 右の最後 \|\n\n連絡先\n\n電話番号\n\n次の節/);
  assert.equal(markdown.match(/連絡先/g)?.length, 1);
});

test('keeps the source text when one side lacks a closing rule', () => {
  const markdown = renderMarkdown(independentLists({ closeLeft: false }));
  assert.doesNotMatch(markdown, /\| 左の理由 \| 右の理由 \|/);
  for (const text of ['左の最初', '右の最後', '次の選択肢', '連絡先', '電話番号', '次の節']) {
    assert.ok(markdown.includes(text), text);
  }
});

test('restores a right-inset field box with a shared label and leaves following text intact', () => {
  const inset = (runs, cells) => {
    const geometry = [143, 5 + runs.length, 176, 0, 80, ...runs, 19, 0];
    const length = geometry.length + 10;
    return [28, 16, length, 0, ...geometry, 65535, 0, length, 0, 16, 31,
      ...cell(0, 80, 255, '\n'), ...cells.flat(), 14];
  };
  const heading = inset([27, 0, 8, 92], [cell(82, 174, 1, '記入欄')]);
  const top = inset([19, 0, 0, 20, 19, 0, 0, 20, 19, 0, 0, 48], [
    cell(82, 102, 1, '\n'), cell(104, 124, 1, '名称'), cell(126, 174, 255, '東地区'),
  ]);
  const middle = inset([19, 0, 0, 20, 23, 0, 20, 20, 23, 0, 20, 48],
    [cell(82, 102, 1, '計画\n')]);
  const bottom = inset([27, 0, 8, 20, 27, 0, 8, 20, 27, 0, 8, 48], [
    cell(82, 102, 255), cell(104, 124, 1, '区分'), cell(126, 174, 255, '対象'),
  ]);
  const following = cell(0, 176, 255, '次の欄').slice(12);
  const markdown = renderMarkdown([...heading, ...top, ...middle, ...bottom, ...following, 14]);
  assert.match(markdown, /\| 記入欄 \| ←M← \| ←M← \|/);
  assert.match(markdown, /\| 計画 \| 名称 \| 東地区 \|\n\| ↑M↑ \| 区分 \| 対象 \|\n\n次の欄/);
});
