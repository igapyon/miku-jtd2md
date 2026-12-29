export function u32(b: Buffer, p: number): number { if (p < 0 || p + 4 > b.length) throw new Error('Truncated JTD stream'); return b.readUInt32BE(p); }
