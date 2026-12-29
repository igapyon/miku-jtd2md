declare module 'cfb' {
  interface CompoundEntry {
    type: number;
    content?: Uint8Array;
  }
  interface CompoundFile {
    FullPaths: string[];
    FileIndex: CompoundEntry[];
  }
  const CFB: {
    read(data: Buffer, options: { type: string }): CompoundFile;
    find(file: CompoundFile, path: string): CompoundEntry | null;
  };
  export default CFB;
}
