declare module 'cfb' { const CFB: { read(data: Buffer, options: {type: string}): unknown; find(file: unknown, path: string): {content?: Uint8Array} | null }; export default CFB; }
