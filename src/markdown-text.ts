export function escapeMarkdownText(text: string): string {
  return text.replace(/([\\`*_\[\]<>])/g, '\\$1');
}
