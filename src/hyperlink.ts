export function isHyperlinkStart(words: number[], offset: number): boolean {
  return words[offset + 1] === 0 && words[offset + 2] === 12 &&
    words[offset + 4] === 0x48 && words[offset + 6] === 0x325;
}

export function readHyperlink(words: number[], start: number): { label: string; target: string; end: number } | undefined {
  if (words[start + 1] !== 1 || words[start + 2] !== 7 || words[start + 4] !== 0 || words[start + 5] !== 1) return;
  const fields: string[] = [];
  let cursor = start;
  for (const type of [0, 1, 2]) {
    if (words[cursor] !== 0x1c || words[cursor+1] !== 1 || words[cursor+2] !== 7 || words[cursor+4] !== type) break;
    const end = words.indexOf(0x1e, cursor+7);
    if (end < 0 || words[end+1] !== 5 || words[end+4] !== 0x1f) break;
    const values = words.slice(cursor+7, end);
    if (values.some(value => value < 0x20)) break;
    fields.push(values.map(value => String.fromCharCode(value)).join(''));
    cursor = end + 5;
  }
  if (fields.length === 3) return { label: fields[0], target: fields[1], end: cursor };
}
