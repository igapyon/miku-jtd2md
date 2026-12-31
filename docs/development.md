# Development notes

2026-12-29: The local `miku-docx2md` checkout was used as a main-application shape reference. This project separates its converter API and CLI. Bundle generation is deferred until the JTD extraction contract is validated against real documents.

Format research: independently published EZPZ File JTD format specification, `docs/spec/JTD-FORMAT.md`, accessed 2026-12-29. The implementation is an independent TypeScript implementation. The format is not an official JustSystems specification. The `cfb` runtime dependency (Apache-2.0) provides CFB container parsing, which Node.js does not provide. npm installation includes that dependency and its transitive dependencies; bundles are not yet produced.

## 罫線表の開発

[復元方針](ruled-table-policy.md) · [PR #16 後の実施計画](ruled-table-plan.md)
