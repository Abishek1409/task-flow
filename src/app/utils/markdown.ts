import { Block, BlockType } from '../models/note.model';

/** Short random id, URL safe, valid for the server's id check. */
export function newId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function block(type: BlockType, text = '', extra: Partial<Block> = {}): Block {
  return { id: newId(), type, text, ...extra };
}

/** Turns Markdown from the AI (or a pasted document) into editor blocks. */
export function markdownToBlocks(md: string): Block[] {
  const out: Block[] = [];
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  let code: string[] | null = null;
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(block('p', cleanInline(para.join(' '))));
    para = [];
  };
  for (const raw of lines) {
    if (code) {
      if (/^\s*```/.test(raw)) {
        out.push(block('code', code.join('\n')));
        code = null;
      } else code.push(raw);
      continue;
    }
    const line = raw.replace(/\s+$/, '');
    const indent = Math.min(3, Math.floor((line.match(/^\s*/)?.[0].length ?? 0) / 2));
    const t = line.trim();
    let m: RegExpMatchArray | null;
    if (/^```/.test(t)) { flush(); code = []; continue; }
    if (!t) { flush(); continue; }
    if ((m = t.match(/^(#{1,3})\s+(.*)$/))) { flush(); out.push(block(('h' + m[1].length) as BlockType, cleanInline(m[2]))); continue; }
    if ((m = t.match(/^#{4,6}\s+(.*)$/))) { flush(); out.push(block('h3', cleanInline(m[1]))); continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { flush(); out.push(block('divider')); continue; }
    if ((m = t.match(/^[-*+]\s+\[( |x|X)\]\s+(.*)$/)) || (m = t.match(/^\[( |x|X)\]\s+(.*)$/))) {
      flush(); out.push(block('todo', cleanInline(m[2]), { checked: m[1].toLowerCase() === 'x', ...(indent ? { indent } : {}) })); continue;
    }
    if ((m = t.match(/^[-*+•]\s+(.*)$/))) { flush(); out.push(block('bullet', cleanInline(m[1]), indent ? { indent } : {})); continue; }
    if ((m = t.match(/^\d+[.)]\s+(.*)$/))) { flush(); out.push(block('number', cleanInline(m[1]), indent ? { indent } : {})); continue; }
    if ((m = t.match(/^>\s?(.*)$/))) { flush(); out.push(block('quote', cleanInline(m[1]))); continue; }
    para.push(t);
  }
  if (code) out.push(block('code', code.join('\n')));
  flush();
  return out.filter(b => b.type === 'divider' || b.type === 'code' || b.text.trim());
}

/** Editor blocks hold plain text, so drop inline Markdown markers. */
function cleanInline(s: string): string {
  return s
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/(^|\W)\*(\S.*?)\*(?=\W|$)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1 ($2)')
    .trim();
}

export function blocksToMarkdown(title: string, blocks: Block[]): string {
  const lines: string[] = title ? [`# ${title}`, ''] : [];
  let n = 0;
  for (const b of blocks) {
    const pad = '  '.repeat(b.indent ?? 0);
    n = b.type === 'number' ? n + 1 : 0;
    switch (b.type) {
      case 'h1': lines.push('', `# ${b.text}`, ''); break;
      case 'h2': lines.push('', `## ${b.text}`, ''); break;
      case 'h3': lines.push('', `### ${b.text}`, ''); break;
      case 'bullet': lines.push(`${pad}- ${b.text}`); break;
      case 'number': lines.push(`${pad}${n}. ${b.text}`); break;
      case 'todo': lines.push(`${pad}- [${b.checked ? 'x' : ' '}] ${b.text}`); break;
      case 'quote': lines.push(`> ${b.text}`, ''); break;
      case 'callout': lines.push(`> **Note:** ${b.text}`, ''); break;
      case 'code': lines.push('```', b.text, '```', ''); break;
      case 'divider': lines.push('', '---', ''); break;
      default: lines.push(b.text, '');
    }
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export function blocksToText(blocks: Block[]): string {
  return blocks.map(b => (b.type === 'todo' ? `[${b.checked ? 'x' : ' '}] ${b.text}` : b.text)).filter(Boolean).join('\n');
}

export function wordCount(text: string): number {
  return (text.match(/[\p{L}\p{N}]+/gu) ?? []).length;
}

/** Inline pieces for read only rendering (chat answers): bold runs and citation chips. */
export type Inline = { kind: 'text' | 'bold' | 'cite'; text: string; n?: number };

export function inlineParts(s: string): Inline[] {
  const parts: Inline[] = [];
  const re = /\*\*(.+?)\*\*|\[(\d{1,2})\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) parts.push({ kind: 'text', text: s.slice(last, m.index) });
    if (m[1] !== undefined) parts.push({ kind: 'bold', text: m[1] });
    else parts.push({ kind: 'cite', text: m[2], n: Number(m[2]) });
    last = re.lastIndex;
  }
  if (last < s.length) parts.push({ kind: 'text', text: s.slice(last) });
  return parts;
}

/** Markdown answer to display lines, keeping citation markers for the chips. */
export interface AnswerLine { type: BlockType; text: string; n?: number; indent?: number; checked?: boolean; }

export function answerLines(md: string): AnswerLine[] {
  const out: AnswerLine[] = [];
  let num = 0;
  for (const raw of md.replace(/\r\n?/g, '\n').split('\n')) {
    const t = raw.trim();
    const indent = Math.min(3, Math.floor((raw.match(/^\s*/)?.[0].length ?? 0) / 2));
    let m: RegExpMatchArray | null;
    if (!t) { num = 0; continue; }
    if ((m = t.match(/^(#{1,6})\s+(.*)$/))) out.push({ type: m[1].length === 1 ? 'h2' : 'h3', text: m[2] });
    else if ((m = t.match(/^(?:[-*+]\s+)?\[( |x|X)\]\s+(.*)$/))) out.push({ type: 'todo', text: m[2], checked: m[1] !== ' ', indent });
    else if ((m = t.match(/^[-*+•]\s+(.*)$/))) out.push({ type: 'bullet', text: m[1], indent });
    else if ((m = t.match(/^(\d+)[.)]\s+(.*)$/))) out.push({ type: 'number', text: m[2], n: ++num, indent });
    else if ((m = t.match(/^>\s?(.*)$/))) out.push({ type: 'quote', text: m[1] });
    else if (/^(-{3,}|\*{3,})$/.test(t)) out.push({ type: 'divider', text: '' });
    else out.push({ type: 'p', text: t });
  }
  return out;
}

/** Reads plain text out of an uploaded file the browser can parse on its own. */
export async function fileToText(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  const raw = await file.text();
  if (name.endsWith('.html') || name.endsWith('.htm') || file.type === 'text/html') return htmlToText(raw);
  if (name.endsWith('.json')) {
    try { return JSON.stringify(JSON.parse(raw), null, 2); } catch { return raw; }
  }
  return raw;
}

/**
 * Strips an HTML file down to readable text without parsing it into a DOM (the production
 * Trusted Types policy rightly blocks string to HTML parsing).
 */
export function htmlToText(html: string): string {
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return html
    .replace(/<(script|style|noscript|template|svg|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)\b[^>]*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
      }
      return entities[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
