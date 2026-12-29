export function readRuby(words: number[], offset: number): { base: string; reading: string; end: number } | undefined {
  if (words[offset + 1] !== 0 || words[offset + 2] !== 12 ||
      words[offset + 4] !== 5 || words[offset + 6] !== 0x205 || words[offset + 11] !== 0x1f) return;
  let cursor = offset + 12;
  const fields: string[] = [];
  for (const [kind, selector] of [[0, 3], [1, 0x82]]) {
    if (words[cursor] !== 0x1c || words[cursor+1] !== 1 || words[cursor+2] !== 7 ||
        words[cursor+4] !== kind || words[cursor+5] !== selector || words[cursor+6] !== 0x1d) return;
    let end = cursor + 7;
    let text = '';
    while (words[end] >= 0x20) text += String.fromCharCode(words[end++]);
    if (!text || words[end] !== 0x1e || words[end+1] !== 5 || words[end+4] !== 0x1f) return;
    fields.push(text);
    cursor = end + 5;
  }
  return { base: fields[0], reading: fields[1], end: cursor };
}

export function readParagraphAttributes(words: number[], offset: number, end: number): {
  style: number;
  listType: number;
  level: number;
} {
  let style = -1, listType = -1, level = 0;
  for (let p = offset + 4; p + 1 < end;) {
    const tag = words[p], count = words[p + 1];
    if (tag === 0xffff || p + 2 + count > end) break;
    if (tag === 0 && count === 1) style = words[p + 2];
    if (tag === 0x50 && count === 2) level = words[p + 2];
    if (tag === 0xa3 && count === 2) listType = words[p + 2];
    p += 2 + count;
  }
  return { style, listType, level };
}

const COMMENT_MARKER = [0x1c, 1, 7, 0, 0, 1, 0x1d, 0x203b, 0x1e, 5, 0, 1, 0x1f];

export function readCommentReference(words: number[], offset: number): { id: number; end: number } | undefined {
  if (words[offset + 1] !== 0 || words[offset + 2] !== 13 || words[offset + 4] !== 0x19 ||
      words[offset + 6] !== 0x107 || words[offset + 7] !== 0x51 || words[offset + 12] !== 0x1f) return;
  const marker = offset + 13;
  if (!COMMENT_MARKER.every((unit, index) => words[marker + index] === unit)) return;
  return { id: words[offset + 8], end: marker + COMMENT_MARKER.length };
}

export function readVisibilityChange(words: number[], offset: number): boolean | undefined {
  if (words[offset + 1] !== 1 || words[offset + 2] !== 7 || words[offset + 6] !== 0x1d) return;
  return words[offset + 4] === 1;
}

export function isTextFieldEnd(words: number[], offset: number): boolean {
  return words[offset] === 0x1e && words[offset + 1] === 5 && words[offset + 4] === 0x1f;
}
