import { escapeMarkdownText } from './markdown-text.js';
import { isTextFieldEnd, readCommentReference, readParagraphAttributes, readRuby, readVisibilityChange } from './text-records.js';
import { isHyperlinkStart, readHyperlink } from './hyperlink.js';
import { isEmbeddedReference } from './embedded-reference.js';
import { readParallelReasonTable, parallelHeadingDividers, gridAfterLabelWrap, ruledHeadingEnd, isEmptyRuledBoundary, isRecoverableRuledCell, isRuledCell, isRuledParagraph, readRuledTable, readContentsTable, readFormsIndex, standaloneRuledLineCell } from './ruled-table.js';

function styleTags(flags: number): string[] {
  if (!(flags & 0x80000000)) return [];
  const tags: string[] = [];
  const bold = (flags >>> 26) & 3;
  const italic = (flags >>> 28) & 3;
  if (bold === 1 || bold === 2) tags.push('strong');
  if (italic === 1 || italic === 2) tags.push('em');
  if (flags & 0x10) tags.push('ins');
  if (flags & 0x40) tags.push('del');
  return tags;
}

function escapeRubyText(text: string): string {
  return text.replace(/[&<>`*_~]/g, char => `&#${char.charCodeAt(0)};`);
}

interface RenderOptions {
  escapeMarkdown?: boolean;
  warnings?: string[];
  styles?: readonly number[];
  figureLines?: ReadonlySet<number>;
  parcelUnits?: ReadonlyMap<number, string>;
  imagePaths?: ReadonlyMap<number, string>;
  linkedImageIds?: Set<number>;
  notes?: ReadonlyMap<number, string>;
  locatedBoxes?: Map<number, string>;
  table?: { offset: number; markdown: string };
}

export function renderMarkdown(words: number[], options: Omit<RenderOptions, 'escapeMarkdown'> = {}): string {
  return renderText(words, options);
}

export function renderPlainText(words: number[]): string {
  return renderText(words, { escapeMarkdown: false });
}

function renderText(words: number[], {
  escapeMarkdown = true, styles, imagePaths, linkedImageIds, figureLines, parcelUnits, notes, table, warnings, locatedBoxes,
}: RenderOptions): string {
  let out = '', hide = false;
  let prefix = '';
  let linkPending = false;
  let unrenderedRuledSpans = 0;
  let unrenderedSpansFollowedByText = 0;
  let recoveredRuledCell = false;
  let standaloneCell: number | undefined;
  let headingEnd = 0;
  let headingDividers: Map<number, string> | undefined;
  const usedNotes = new Map<number, string>();
  let openTags: string[] = [];
  function flushPrefix() {
    if (!prefix) return;
    out += '\u0001' + prefix + '\u0002';
    prefix = '';
  }
  function closeStyles() {
    for (const tag of openTags.reverse()) out += `\u0003</${tag}>\u0004`;
    openTags = [];
  }
  for (let i = 0; i < words.length; i++) {
    const c = words[i];
    if (c === 0x1c) {
      const cls = words[i + 1];
      const len = words[i + 2];
      const comment = notes?.size ? readCommentReference(words, i) : undefined;
      const noteText = comment && notes?.get(comment.id);
      if (comment && noteText !== undefined) {
        closeStyles();
        usedNotes.set(comment.id, noteText);
        out += `\u0005[^comment-${comment.id + 1}]\u0006`;
        i = comment.end - 1;
        continue;
      }
      let box = locatedBoxes?.get(i);
      if (!hide && box !== undefined) {
        const grid = gridAfterLabelWrap(words, i);
        if (grid !== undefined && !locatedBoxes?.has(grid)) {
          locatedBoxes?.delete(i);
          locatedBoxes?.set(grid, box);
          box = undefined;
        }
      }
      if (box !== undefined) {
        closeStyles();
        out += `\n\u0005${box.replaceAll('\n', '\u0007')}\u0006\n`;
        locatedBoxes?.delete(i);
      } else if (table?.offset === i) {
        closeStyles();
        out += `\n\u0005${table.markdown.trimEnd().replaceAll('\n', '\u0007')}\u0006\n`;
      } else if (escapeMarkdown && figureLines?.has(i)) {
        closeStyles();
        out += out.endsWith('───') ? '　───' : '───';
      } else if (escapeMarkdown && isEmbeddedReference(words, i)) {
        const id = words[i + 8] + words[i + 9] * 65536;
        const path = imagePaths?.get(id);
        if (path) {
          linkedImageIds?.add(id);
          closeStyles();
          out += `\u0005![](${path})\u0006`;
        }
      }
      if (escapeMarkdown && !hide) {
        const ruby = readRuby(words, i);
        if (ruby) {
          flushPrefix();
          closeStyles();
          out += `\u0005<ruby>${escapeRubyText(ruby.base)}<rt>${escapeRubyText(ruby.reading)}</rt></ruby>\u0006`;
          i = ruby.end - 1;
          continue;
        }
      }
      if (escapeMarkdown && isHyperlinkStart(words, i)) linkPending = true;
      if (escapeMarkdown && linkPending) {
        const link = readHyperlink(words, i);
        if (link) {
          const label = escapeMarkdownText(link.label);
          const target = link.target;
          flushPrefix();
          closeStyles();
          if (/^https?:\/\//i.test(target)) {
            const safe = encodeURI(target).replace(/[()]/g, c => c === '(' ? '%28' : '%29');
            out += `\u0005[${label}](${safe})\u0006`;
          } else {
            out += `\u0005${label}\u0006`;
          }
          i = link.end - 1;
          linkPending = false;
          continue;
        }
      }
      const hidden = readVisibilityChange(words, i);
      if (hidden !== undefined) {
        hide = hidden;
        i += len - 1;
        continue;
      }
      if (!len || i + len > words.length || words[i + len - 1] !== 0x1f) {
        if (!isRecoverableRuledCell(words, i)) throw new Error('Unsupported or malformed text record');
        recoveredRuledCell = true;
        unrenderedRuledSpans++;
        i += len - 1;
        continue;
      }
      const divider = headingDividers?.get(i);
      if (!hide && divider !== undefined) {
        closeStyles();
        out += divider;
      }
      const contents = escapeMarkdown && !hide ? readContentsTable(words, i) : undefined;
      if (escapeMarkdown && (contents || isRuledParagraph(words, i))) {
        headingEnd = ruledHeadingEnd(words, i) ?? headingEnd;
        const hasObjectOutput = (offset: number) =>
          !!(locatedBoxes?.has(offset) || table?.offset === offset || figureLines?.has(offset) ||
            imagePaths?.has(words[offset + 8] + words[offset + 9] * 65536));
        const ruledTable = contents ?? (hide ? undefined : readParallelReasonTable(words, i, hasObjectOutput)) ??
          readRuledTable(words, i, hide ? undefined : {
            locatedBoxes,
            hasObjectOutput,
            parcelUnits,
            renderCell: (begin, end) => renderMarkdown(words.slice(begin, end), {
              styles: styles?.slice(begin, end),
            }).trim().replaceAll('|', '&#124;'),
          });
        if (ruledTable) {
          closeStyles();
          if (ruledTable.recovered) recoveredRuledCell = true;
          out += `\n\u0005${ruledTable.markdown.replaceAll('\n', '\u0007')}\u0006\n`;
          if (ruledTable.noteOffset !== undefined) {
            const note = locatedBoxes?.get(ruledTable.noteOffset);
            if (note !== undefined) {
              out += `\n\u0005${note.replaceAll('\n', '\u0007')}\u0006\n`;
              locatedBoxes?.delete(ruledTable.noteOffset);
            }
          }
          i = ruledTable.end - 1;
          continue;
        }
        headingDividers = parallelHeadingDividers(words, i, hasObjectOutput) ?? headingDividers;
      }
      if (escapeMarkdown && i >= headingEnd && isRuledCell(words, i) && i !== standaloneCell && !isEmptyRuledBoundary(words, i)) {
        unrenderedRuledSpans++;
        if (!hide) {
          // Inspect only literal text immediately after the declaration.
          // Inline records and line breaks need separate ownership analysis.
          for (let next = i + len; words[next] >= 0x20; next++) {
            if (String.fromCharCode(words[next]).trim()) {
              unrenderedSpansFollowedByText++;
              break;
            }
          }
        }
      }
      if (escapeMarkdown && cls === 0x10) {
        standaloneCell = standaloneRuledLineCell(words, i);
        linkPending = false;
        const { style, listType, level } = readParagraphAttributes(words, i, i + len - 4);
        prefix = listType >= 0 && listType <= 2 && level > 0 && level <= 10
          ? '    '.repeat(level - 1) + (listType === 1 ? '1. ' : '- ')
          : style >= 1 && style <= 6 ? '#'.repeat(style) + ' ' : '';
      }
      i += len - 1;
      continue;
    }
    if (isTextFieldEnd(words, i)) {
      hide = false;
      i += 4;
      continue;
    }
    if(hide) continue;
    if (escapeMarkdown && c === 0x9801) {
      const index = readFormsIndex(words, i);
      if (index) {
        closeStyles();
        out += `\n\u0005${index.markdown.replaceAll('\n', '\u0007')}\u0006\n`;
        i = index.end - 1;
        continue;
      }
    }

    if (c === 10 || c === 14 || c === 12) {
      closeStyles();
      out += escapeMarkdown ? String.fromCharCode(c) : '\n';
      prefix = '';
    } else if (c === 9) {
      out += '\t';
    } else if (c >= 32) {
      flushPrefix();
      const nextTags = styles ? styleTags(styles[i] ?? 0) : [];
      if (nextTags.join() !== openTags.join()) {
        closeStyles();
        for (const tag of nextTags) out += `\u0003<${tag}>\u0004`;
        openTags = nextTags;
      }
      out += String.fromCharCode(c);
    }
  }
  closeStyles();
  if (!escapeMarkdown) return out.replace(/\r/g, '').replace(/\n*$/, '') + '\n';
  if (recoveredRuledCell) {
    warnings?.push('Recovered text after a ruled cell with a damaged closing marker; check against the source.');
  }
  if (unrenderedRuledSpans > 0) {
    // A source span can describe an empty boundary, so its presence does not
    // imply that cell text was emitted outside the table.
    warnings?.push(
      `Some ruled table cells or boundaries were not represented in Markdown tables (${unrenderedRuledSpans} source spans); ` +
      `${unrenderedSpansFollowedByText} immediately followed by visible plain text. Check table structure and reading order.`,
    );
  }
  return renderBlocks(out, usedNotes);
}

function renderBlockBody(body: string): string {
  // Row and page breaks stay within a Markdown block.
  return body.split(/[\f\u000e]/).map(segment => {
    const fragments = segment.split(/(\u0003<\/?(?:strong|em|ins|del)>\u0004|\u0005[^\u0006]*\u0006)/);
    const text = fragments.map(fragment => {
      if (/^[\u0003\u0005]/.test(fragment)) return fragment.slice(1, -1);
      return escapeMarkdownText(fragment);
    }).join('');
    return text.replace(/^(\s*)(#{1,6}\s|>\s|[-+*]\s|\d+[.)]\s)/, '$1\\$2');
  }).join('\n');
}

function renderBlocks(out: string, usedNotes: ReadonlyMap<number, string>): string {
  const lines = out.replace(/\r/g, '').split('\n');
  const result: string[] = [];
  let previousList = false;
  for (const line of lines) {
    const match = line.match(/^\u0001([^\u0002]*)\u0002/);
    const prefix = match?.[1] ?? '';
    const body = renderBlockBody(line.slice(match?.[0].length ?? 0));
    const list = prefix.endsWith('- ') || prefix.endsWith('1. ');
    if (body.trim()) {
      if (result.length && !(previousList && list)) result.push('');
      result.push(prefix + body.replaceAll('<strong>', '**').replaceAll('</strong>', '**')
        .replaceAll('<em>', '*').replaceAll('</em>', '*')
        .replaceAll('<del>', '~~').replaceAll('</del>', '~~'));
      previousList = list;
    }
  }
  if (usedNotes.size) {
    result.push('');
    for (const [id, noteText] of usedNotes) {
      const text = escapeMarkdownText(noteText).replace(/\n/g, '\n    ');
      result.push(`[^comment-${id + 1}]: ${text}`);
    }
  }
  return result.join('\n').replaceAll('\u0007', '\n') + '\n';
}
