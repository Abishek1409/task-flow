import { Injectable, NgZone, computed, inject, signal } from '@angular/core';
import { ApiError, ApiService } from './api.service';
import { SyncState } from './task.service';
import {
  Block, ChatMessage, NOTE_LIMITS, Notebook, Page, PageIcon, PAGE_ICONS, SourceMeta
} from '../models/note.model';
import { block, newId } from '../utils/markdown';
import { TEMPLATES, WELCOME_BLOCKS } from '../utils/templates';

const SAVE_DELAY_MS = 900;

interface StoredNotes { rev: number; pages: unknown[]; notebooks: unknown[]; }

/**
 * The notes workspace. Everything lives in memory as signals and is saved in the background,
 * debounced, with the same revision check as tasks: when another device saved first the server
 * answers 409 and both copies are merged per page and per notebook (newest edit wins).
 */
@Injectable({ providedIn: 'root' })
export class NotesService {
  private api = inject(ApiService);
  private zone = inject(NgZone);

  private readonly pagesSig = signal<Page[]>([]);
  private readonly notebooksSig = signal<Notebook[]>([]);
  private owner: string | null = null;
  private rev = 0;
  private dirty = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<void> | null = null;
  private readonly hardDeleted = new Set<string>();

  readonly syncState = signal<SyncState>('idle');
  readonly loaded = signal(false);

  readonly pages = this.pagesSig.asReadonly();
  readonly notebooks = computed(() => this.notebooksSig().filter(n => !n.trashed));
  readonly livePages = computed(() => this.pagesSig().filter(p => !p.trashed));
  readonly trash = computed(() => this.pagesSig().filter(p => p.trashed).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
  readonly favorites = computed(() => this.livePages().filter(p => p.favorite));
  readonly recent = computed(() => [...this.livePages()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 8));

  /** Children of each page, in creation order, for the sidebar tree. */
  readonly tree = computed(() => {
    const map = new Map<string | null, Page[]>();
    for (const p of this.livePages()) {
      const list = map.get(p.parentId) ?? [];
      list.push(p);
      map.set(p.parentId, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return map;
  });

  constructor() {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') void this.flush();
      });
      window.addEventListener('pagehide', () => void this.flush());
    }
  }

  // ---------- Session ----------

  async setCurrentUser(userId: string | null, seedIfEmpty = true): Promise<void> {
    if (userId === this.owner) return;
    this.cancelTimer();
    this.owner = userId;
    this.rev = 0;
    this.dirty = false;
    this.pagesSig.set([]);
    this.notebooksSig.set([]);
    this.loaded.set(false);
    if (!userId) {
      this.syncState.set('idle');
      return;
    }
    await this.load();
    if (seedIfEmpty && this.loaded() && this.rev === 0 && !this.pagesSig().length) this.seedWelcome();
  }

  async flush(): Promise<void> {
    if (!this.dirty || !this.owner) return;
    this.cancelTimer();
    await this.save();
  }

  // ---------- Pages ----------

  page(id: string | null | undefined): Page | undefined {
    return id ? this.pagesSig().find(p => p.id === id) : undefined;
  }

  children(id: string | null): Page[] {
    return this.tree().get(id) ?? [];
  }

  /** Path from the top level down to the page, for breadcrumbs. */
  ancestors(id: string): Page[] {
    const out: Page[] = [];
    let cur = this.page(id);
    const guard = new Set<string>();
    while (cur?.parentId && !guard.has(cur.parentId)) {
      guard.add(cur.parentId);
      cur = this.page(cur.parentId);
      if (cur) out.unshift(cur);
    }
    return out;
  }

  createPage(opts: { parentId?: string | null; title?: string; icon?: PageIcon; blocks?: Block[] } = {}): Page {
    if (this.pagesSig().length >= NOTE_LIMITS.maxPages) throw new Error(`You can keep at most ${NOTE_LIMITS.maxPages} pages.`);
    const now = new Date().toISOString();
    const page: Page = {
      id: newId(),
      parentId: opts.parentId ?? null,
      title: opts.title ?? '',
      icon: opts.icon ?? 'page',
      blocks: opts.blocks?.length ? opts.blocks : [block('p')],
      favorite: false,
      trashed: false,
      fullWidth: false,
      createdAt: now,
      updatedAt: now
    };
    this.mutatePages(list => [...list, page]);
    return page;
  }

  createFromTemplate(key: string, parentId: string | null = null): Page {
    const t = TEMPLATES.find(x => x.key === key) ?? TEMPLATES[0];
    return this.createPage({ parentId, title: t.title(), icon: t.icon, blocks: t.blocks() });
  }

  updatePage(id: string, patch: Partial<Omit<Page, 'id' | 'createdAt'>>): void {
    this.mutatePages(list =>
      list.map(p => (p.id === id ? { ...p, ...patch, updatedAt: new Date().toISOString() } : p))
    );
  }

  setBlocks(id: string, blocks: Block[]): void {
    this.updatePage(id, { blocks: blocks.slice(0, NOTE_LIMITS.maxBlocks) });
  }

  duplicatePage(id: string): Page | undefined {
    const src = this.page(id);
    if (!src) return undefined;
    return this.createPage({
      parentId: src.parentId,
      title: `${src.title || 'Untitled'} (copy)`,
      icon: src.icon,
      blocks: src.blocks.map(b => ({ ...b, id: newId() }))
    });
  }

  movePage(id: string, parentId: string | null): void {
    if (id === parentId) return;
    // Never move a page under its own descendant.
    if (parentId && (this.ancestors(parentId).some(a => a.id === id))) return;
    this.updatePage(id, { parentId });
  }

  /** Moves the page and everything under it to the trash. */
  trashPage(id: string): void {
    const ids = new Set([id, ...this.descendants(id)]);
    const now = new Date().toISOString();
    this.mutatePages(list => list.map(p => (ids.has(p.id) ? { ...p, trashed: true, favorite: false, updatedAt: now } : p)));
  }

  restorePage(id: string): void {
    const ids = new Set([id, ...this.descendants(id)]);
    const now = new Date().toISOString();
    this.mutatePages(list =>
      list.map(p => {
        if (!ids.has(p.id)) return p;
        const parentGone = p.id === id && p.parentId && this.page(p.parentId)?.trashed;
        return { ...p, trashed: false, parentId: parentGone ? null : p.parentId, updatedAt: now };
      })
    );
  }

  deleteForever(id: string): void {
    const ids = new Set([id, ...this.descendants(id)]);
    ids.forEach(x => this.hardDeleted.add(x));
    this.mutatePages(list => list.filter(p => !ids.has(p.id)));
    // A notebook source that pointed to a deleted page is removed too.
    this.mutateNotebooks(list =>
      list.map(n => n.sources.some(s => s.pageId && ids.has(s.pageId))
        ? { ...n, sources: n.sources.filter(s => !(s.pageId && ids.has(s.pageId))), updatedAt: new Date().toISOString() }
        : n)
    );
  }

  emptyTrash(): void {
    for (const p of this.trash()) if (this.page(p.id)) this.deleteForever(p.id);
  }

  private descendants(id: string): string[] {
    const out: string[] = [];
    const walk = (pid: string) => {
      for (const p of this.pagesSig()) {
        if (p.parentId === pid && !out.includes(p.id)) {
          out.push(p.id);
          walk(p.id);
        }
      }
    };
    walk(id);
    return out;
  }

  // ---------- Notebooks ----------

  notebook(id: string | null | undefined): Notebook | undefined {
    return id ? this.notebooksSig().find(n => n.id === id) : undefined;
  }

  createNotebook(title = ''): Notebook {
    if (this.notebooksSig().length >= NOTE_LIMITS.maxNotebooks) throw new Error(`You can keep at most ${NOTE_LIMITS.maxNotebooks} notebooks.`);
    const now = new Date().toISOString();
    const nb: Notebook = { id: newId(), title, description: '', sources: [], chat: [], trashed: false, createdAt: now, updatedAt: now };
    this.mutateNotebooks(list => [...list, nb]);
    return nb;
  }

  updateNotebook(id: string, patch: Partial<Omit<Notebook, 'id' | 'createdAt'>>): void {
    this.mutateNotebooks(list => list.map(n => (n.id === id ? { ...n, ...patch, updatedAt: new Date().toISOString() } : n)));
  }

  addSource(notebookId: string, source: SourceMeta): void {
    const nb = this.notebook(notebookId);
    if (!nb) return;
    if (nb.sources.length >= NOTE_LIMITS.maxSourcesPerNotebook) throw new Error(`A notebook can hold ${NOTE_LIMITS.maxSourcesPerNotebook} sources.`);
    this.updateNotebook(notebookId, { sources: [...nb.sources, source] });
  }

  addPageSource(notebookId: string, page: Page): void {
    const nb = this.notebook(notebookId);
    if (!nb || nb.sources.some(s => s.pageId === page.id)) return;
    this.addSource(notebookId, {
      id: newId(), title: page.title || 'Untitled', kind: 'page', pageId: page.id,
      words: page.blocks.reduce((n, b) => n + (b.text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0), 0),
      enabled: true, createdAt: new Date().toISOString()
    });
  }

  toggleSource(notebookId: string, sourceId: string, enabled?: boolean): void {
    const nb = this.notebook(notebookId);
    if (!nb) return;
    this.updateNotebook(notebookId, {
      sources: nb.sources.map(s => (s.id === sourceId ? { ...s, enabled: enabled ?? !s.enabled } : s))
    });
  }

  setAllSources(notebookId: string, enabled: boolean): void {
    const nb = this.notebook(notebookId);
    if (nb) this.updateNotebook(notebookId, { sources: nb.sources.map(s => ({ ...s, enabled })) });
  }

  async removeSource(notebookId: string, sourceId: string): Promise<void> {
    const nb = this.notebook(notebookId);
    const src = nb?.sources.find(s => s.id === sourceId);
    if (!nb || !src) return;
    this.updateNotebook(notebookId, { sources: nb.sources.filter(s => s.id !== sourceId) });
    if (src.kind !== 'page') {
      try { await this.api.request('DELETE', `sources?id=${encodeURIComponent(sourceId)}`); } catch { /* already gone */ }
    }
  }

  pushMessage(notebookId: string, message: ChatMessage): void {
    const nb = this.notebook(notebookId);
    if (nb) this.updateNotebook(notebookId, { chat: [...nb.chat, message].slice(-NOTE_LIMITS.maxMessages) });
  }

  clearChat(notebookId: string): void {
    this.updateNotebook(notebookId, { chat: [] });
  }

  async deleteNotebook(id: string): Promise<void> {
    const nb = this.notebook(id);
    if (!nb) return;
    this.hardDeleted.add(id);
    this.mutateNotebooks(list => list.filter(n => n.id !== id));
    for (const s of nb.sources) {
      if (s.kind !== 'page') {
        try { await this.api.request('DELETE', `sources?id=${encodeURIComponent(s.id)}`); } catch { /* ignore */ }
      }
    }
  }

  /** Saves now (used before calling the AI so the server sees the latest notebook). */
  async ensureSaved(): Promise<void> {
    if (this.dirty) await this.flush();
    if (this.saving) await this.saving;
  }

  // ---------- Search ----------

  search(query: string, limit = 20): { page: Page; snippet: string }[] {
    const q = query.trim().toLowerCase();
    if (!q) return this.recent().map(page => ({ page, snippet: '' }));
    const hits: { page: Page; snippet: string; score: number }[] = [];
    for (const page of this.livePages()) {
      const title = (page.title || 'Untitled').toLowerCase();
      let score = title.includes(q) ? (title.startsWith(q) ? 3 : 2) : 0;
      let snippet = '';
      for (const b of page.blocks) {
        const i = b.text.toLowerCase().indexOf(q);
        if (i >= 0) {
          score += 1;
          if (!snippet) {
            const start = Math.max(0, i - 40);
            snippet = (start ? '...' : '') + b.text.slice(start, i + q.length + 60);
          }
        }
      }
      if (score) hits.push({ page, snippet, score });
    }
    return hits.sort((a, b) => b.score - a.score || b.page.updatedAt.localeCompare(a.page.updatedAt)).slice(0, limit);
  }

  // ---------- Sync internals ----------

  private seedWelcome(): void {
    const welcome = this.createPage({ title: 'Start here', icon: 'compass', blocks: WELCOME_BLOCKS() });
    const ideas = this.createFromTemplate('journal', welcome.id);
    void ideas;
    const nb = this.createNotebook('My first notebook');
    this.addPageSource(nb.id, welcome);
  }

  private async load(): Promise<void> {
    const owner = this.owner;
    if (!owner) return;
    this.syncState.set('loading');
    try {
      const data = await this.api.get<StoredNotes>('notes');
      if (this.owner !== owner || this.dirty) return;
      this.rev = data.rev;
      this.pagesSig.set(this.normalizePages(data.pages));
      this.notebooksSig.set(this.normalizeNotebooks(data.notebooks));
      this.loaded.set(true);
      this.syncState.set('saved');
    } catch (e) {
      this.syncState.set(e instanceof ApiError && e.status === 0 ? 'offline' : 'error');
    }
  }

  private mutatePages(fn: (list: Page[]) => Page[]): void {
    if (!this.owner) return;
    this.pagesSig.update(fn);
    this.markDirty();
  }

  private mutateNotebooks(fn: (list: Notebook[]) => Notebook[]): void {
    if (!this.owner) return;
    this.notebooksSig.update(fn);
    this.markDirty();
  }

  private markDirty(): void {
    this.dirty = true;
    this.cancelTimer();
    this.syncState.set('saving');
    this.zone.runOutsideAngular(() => {
      this.saveTimer = setTimeout(() => this.zone.run(() => void this.save()), SAVE_DELAY_MS);
    });
  }

  private cancelTimer(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
  }

  private save(): Promise<void> {
    if (this.saving) return (this.saving = this.saving.then(() => (this.dirty ? this.saveNow() : undefined)));
    return (this.saving = this.saveNow().finally(() => (this.saving = null)));
  }

  private async saveNow(attempt = 0): Promise<void> {
    const owner = this.owner;
    if (!owner || !this.dirty) return;
    this.dirty = false;
    this.syncState.set('saving');
    try {
      const { rev } = await this.api.put<{ rev: number }>('notes', {
        rev: this.rev, pages: this.pagesSig(), notebooks: this.notebooksSig()
      });
      if (this.owner !== owner) return;
      this.rev = rev;
      this.hardDeleted.clear();
      this.syncState.set(this.dirty ? 'saving' : 'saved');
    } catch (e) {
      this.dirty = true;
      if (e instanceof ApiError && e.status === 409 && attempt < 3) {
        const current = e.body['current'] as StoredNotes | undefined;
        if (current) {
          this.merge(current);
          return this.saveNow(attempt + 1);
        }
      }
      this.syncState.set(e instanceof ApiError && e.status === 0 ? 'offline' : 'error');
      // Retry later so an offline edit is not lost.
      this.zone.runOutsideAngular(() => {
        this.saveTimer = setTimeout(() => this.zone.run(() => void this.save()), 8000);
      });
    }
  }

  private merge(remote: StoredNotes): void {
    const mergeById = <T extends { id: string; updatedAt: string }>(remoteList: T[], local: T[]): T[] => {
      const byId = new Map<string, T>();
      for (const r of remoteList) if (!this.hardDeleted.has(r.id)) byId.set(r.id, r);
      for (const l of local) {
        const other = byId.get(l.id);
        if (!other || l.updatedAt >= other.updatedAt) byId.set(l.id, l);
      }
      return [...byId.values()];
    };
    this.rev = remote.rev;
    this.pagesSig.set(mergeById(this.normalizePages(remote.pages), this.pagesSig()));
    this.notebooksSig.set(mergeById(this.normalizeNotebooks(remote.notebooks), this.notebooksSig()));
  }

  private normalizePages(raw: unknown[]): Page[] {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((p): p is Record<string, any> => !!p && typeof p === 'object' && typeof (p as any).id === 'string')
      .map(p => ({
        id: p['id'],
        parentId: typeof p['parentId'] === 'string' ? p['parentId'] : null,
        title: typeof p['title'] === 'string' ? p['title'] : '',
        icon: PAGE_ICONS.includes(p['icon']) ? p['icon'] : 'page',
        blocks: Array.isArray(p['blocks']) && p['blocks'].length
          ? p['blocks'].filter((b: any) => b && typeof b.id === 'string').map((b: any) => ({ ...b, text: typeof b.text === 'string' ? b.text : '' }))
          : [block('p')],
        favorite: p['favorite'] === true,
        trashed: p['trashed'] === true,
        fullWidth: p['fullWidth'] === true,
        createdAt: typeof p['createdAt'] === 'string' ? p['createdAt'] : new Date().toISOString(),
        updatedAt: typeof p['updatedAt'] === 'string' ? p['updatedAt'] : new Date().toISOString()
      }));
  }

  private normalizeNotebooks(raw: unknown[]): Notebook[] {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((n): n is Record<string, any> => !!n && typeof n === 'object' && typeof (n as any).id === 'string')
      .map(n => ({
        id: n['id'],
        title: typeof n['title'] === 'string' ? n['title'] : '',
        description: typeof n['description'] === 'string' ? n['description'] : '',
        sources: Array.isArray(n['sources']) ? n['sources'].map((s: any) => ({ ...s, enabled: s.enabled !== false })) : [],
        chat: Array.isArray(n['chat']) ? n['chat'].map((m: any) => ({ ...m, citations: Array.isArray(m.citations) ? m.citations : [] })) : [],
        trashed: n['trashed'] === true,
        createdAt: typeof n['createdAt'] === 'string' ? n['createdAt'] : new Date().toISOString(),
        updatedAt: typeof n['updatedAt'] === 'string' ? n['updatedAt'] : new Date().toISOString()
      }));
  }
}
