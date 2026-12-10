import { cleanText, keys } from './auth';
import { store } from './store';

/**
 * Server side validation for the notes workspace. Mirrors src/app/models/note.model.ts.
 * The server never trusts the client: every page, block, notebook and message is rebuilt here.
 */
export const NOTE_LIMITS = {
  pageTitle: 200,
  blockText: 10_000,
  maxBlocks: 2_000,
  maxPages: 2_000,
  maxNotebooks: 100,
  notebookTitle: 120,
  notebookDescription: 400,
  maxSourcesPerNotebook: 50,
  sourceTitle: 160,
  sourceText: 300_000,
  maxSourcesPerUser: 300,
  maxMessages: 60,
  messageText: 12_000,
  maxCitations: 12,
  excerpt: 600,
  maxBody: 3_500_000
};

export const BLOCK_TYPES = ['p', 'h1', 'h2', 'h3', 'bullet', 'number', 'todo', 'quote', 'callout', 'code', 'divider'] as const;
export const PAGE_ICONS = [
  'page', 'book', 'bulb', 'target', 'calendar', 'folder', 'star', 'flag', 'code', 'chart', 'pen', 'heart', 'compass', 'rocket', 'coffee', 'music'
] as const;
const SOURCE_KINDS = ['text', 'file', 'page'];
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
export const validId = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v) && !RESERVED.has(v);

export interface StoredNotes {
  rev: number;
  pages: Record<string, unknown>[];
  notebooks: Record<string, unknown>[];
}

export const emptyNotes = (): StoredNotes => ({ rev: 0, pages: [], notebooks: [] });

function date(v: unknown, fallback: string | null = null): string | null {
  if (v === null || v === undefined || v === '') return fallback;
  const d = new Date(v as string);
  return isNaN(d.getTime()) || d.getFullYear() < 1970 || d.getFullYear() > 9999 ? fallback : d.toISOString();
}

/** Keeps line breaks inside a block (code, multi line paragraphs) but strips control characters. */
function blockText(v: unknown): string {
  if (typeof v !== 'string') return '';
  return v
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g, '')
    .slice(0, NOTE_LIMITS.blockText);
}

export function normalizeBlock(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  if (!validId(b['id'])) return null;
  const type = (BLOCK_TYPES as readonly string[]).includes(b['type'] as string) ? b['type'] : 'p';
  const indent = Math.max(0, Math.min(3, Math.round(Number(b['indent']) || 0)));
  const out: Record<string, unknown> = { id: b['id'], type, text: type === 'divider' ? '' : blockText(b['text']) };
  if (indent) out['indent'] = indent;
  if (type === 'todo') out['checked'] = b['checked'] === true;
  return out;
}

export function normalizePage(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (!validId(p['id'])) return null;
  const seen = new Set<string>();
  const blocks: Record<string, unknown>[] = [];
  if (Array.isArray(p['blocks'])) {
    for (const rb of p['blocks'].slice(0, NOTE_LIMITS.maxBlocks)) {
      const b = normalizeBlock(rb);
      if (b && !seen.has(b['id'] as string)) {
        seen.add(b['id'] as string);
        blocks.push(b);
      }
    }
  }
  const now = new Date().toISOString();
  return {
    id: p['id'],
    parentId: validId(p['parentId']) && p['parentId'] !== p['id'] ? p['parentId'] : null,
    title: cleanText(p['title'], NOTE_LIMITS.pageTitle),
    icon: (PAGE_ICONS as readonly string[]).includes(p['icon'] as string) ? p['icon'] : 'page',
    blocks,
    favorite: p['favorite'] === true,
    trashed: p['trashed'] === true,
    fullWidth: p['fullWidth'] === true,
    createdAt: date(p['createdAt'], now),
    updatedAt: date(p['updatedAt'], now)
  };
}

export function normalizeSourceMeta(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  if (!validId(s['id'])) return null;
  const kind = SOURCE_KINDS.includes(s['kind'] as string) ? s['kind'] : 'text';
  const out: Record<string, unknown> = {
    id: s['id'],
    title: cleanText(s['title'], NOTE_LIMITS.sourceTitle) || 'Untitled source',
    kind,
    words: Math.max(0, Math.min(1_000_000, Math.round(Number(s['words']) || 0))),
    enabled: s['enabled'] !== false,
    createdAt: date(s['createdAt'], new Date().toISOString())
  };
  if (kind === 'page') {
    if (!validId(s['pageId'])) return null;
    out['pageId'] = s['pageId'];
  }
  return out;
}

function normalizeCitation(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  const n = Math.round(Number(c['n']));
  if (!Number.isFinite(n) || n < 1 || n > 99 || !validId(c['sourceId'])) return null;
  return {
    n,
    sourceId: c['sourceId'],
    title: cleanText(c['title'], NOTE_LIMITS.sourceTitle),
    excerpt: blockText(c['excerpt']).slice(0, NOTE_LIMITS.excerpt)
  };
}

function normalizeMessage(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (!validId(m['id']) || (m['role'] !== 'user' && m['role'] !== 'ai')) return null;
  const text = blockText(m['text']).slice(0, NOTE_LIMITS.messageText);
  if (!text) return null;
  const citations = Array.isArray(m['citations'])
    ? m['citations'].slice(0, NOTE_LIMITS.maxCitations).map(normalizeCitation).filter(Boolean)
    : [];
  return { id: m['id'], role: m['role'], text, citations, at: date(m['at'], new Date().toISOString()) };
}

export function normalizeNotebook(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const n = raw as Record<string, unknown>;
  if (!validId(n['id'])) return null;
  const sources: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  if (Array.isArray(n['sources'])) {
    for (const rs of n['sources'].slice(0, NOTE_LIMITS.maxSourcesPerNotebook)) {
      const s = normalizeSourceMeta(rs);
      if (s && !seen.has(s['id'] as string)) {
        seen.add(s['id'] as string);
        sources.push(s);
      }
    }
  }
  const chat = Array.isArray(n['chat'])
    ? n['chat'].slice(-NOTE_LIMITS.maxMessages).map(normalizeMessage).filter(Boolean)
    : [];
  const now = new Date().toISOString();
  return {
    id: n['id'],
    title: cleanText(n['title'], NOTE_LIMITS.notebookTitle),
    description: cleanText(n['description'], NOTE_LIMITS.notebookDescription),
    sources,
    chat,
    trashed: n['trashed'] === true,
    createdAt: date(n['createdAt'], now),
    updatedAt: date(n['updatedAt'], now)
  };
}

/** Flattens a page into readable text for retrieval and AI prompts. */
export function pageToText(page: Record<string, unknown>): string {
  const blocks = Array.isArray(page['blocks']) ? (page['blocks'] as Record<string, unknown>[]) : [];
  const lines = [String(page['title'] ?? '')];
  let n = 0;
  for (const b of blocks) {
    const text = String(b['text'] ?? '');
    const type = b['type'];
    n = type === 'number' ? n + 1 : 0;
    if (type === 'divider') lines.push('');
    else if (type === 'h1' || type === 'h2' || type === 'h3') lines.push('', text);
    else if (type === 'bullet') lines.push(`- ${text}`);
    else if (type === 'number') lines.push(`${n}. ${text}`);
    else if (type === 'todo') lines.push(`[${b['checked'] ? 'x' : ' '}] ${text}`);
    else lines.push(text);
  }
  return lines.join('\n').trim();
}

export async function loadNotes(userId: string): Promise<StoredNotes> {
  const raw = await store().get(keys.notes(userId));
  if (!raw) return emptyNotes();
  const data = JSON.parse(raw) as Partial<StoredNotes>;
  return { rev: data.rev ?? 0, pages: data.pages ?? [], notebooks: data.notebooks ?? [] };
}
