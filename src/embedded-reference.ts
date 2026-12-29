export function isEmbeddedReference(words: number[], i: number): boolean {
  return words[i] === 0x1c && words[i+1] === 0 && words[i+2] === 14 &&
    words[i+4] === 0x30 && words[i+5] === 0xffff && words[i+6] === 0x507 &&
    words[i+7] === 0x12 && words[i+13] === 0x1f;
}

export function findOnlyEmbeddedReference(words: number[]): number | undefined {
  let offset: number | undefined;
  for (let index = 0; index < words.length; index++) {
    if (!isEmbeddedReference(words, index)) continue;
    if (offset !== undefined) return;
    offset = index;
  }
  return offset;
}
