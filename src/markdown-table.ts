export function escapeTableCell(text: string): string {
  return text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/([\\|`*_\[\]~])/g, '\\$1').replace(/\n/g, '<br>');
}

export function renderMarkdownTable(rows: readonly (readonly (string | undefined)[])[], columnCount: number): string {
  const lines = rows.map(row => `| ${row.join(' | ')} |`);
  lines.splice(1, 0, `| ${Array<string>(columnCount).fill('---').join(' | ')} |`);
  return lines.join('\n');
}
