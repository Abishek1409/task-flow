import { ChangeDetectorRef, Component, ElementRef, HostListener, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { IconComponent } from '../icon/icon.component';
import { VoiceInputComponent } from '../voice-input/voice-input.component';
import { AnswerComponent } from '../answer/answer.component';
import { EDIT_MODE, EditableDirective } from './editable.directive';
import { caretOffset, caretOnEdgeLine, selectionCollapsed, setCaret } from './caret';
import { NotesService } from '../../services/notes.service';
import { AiService } from '../../services/ai.service';
import { ToastService } from '../../services/toast.service';
import { Block, BlockType, BLOCK_MENU, PAGE_ICONS, PageIcon, WriteAction } from '../../models/note.model';
import { block, blocksToMarkdown, blocksToText, markdownToBlocks, wordCount } from '../../utils/markdown';
import { ApiError } from '../../services/api.service';

interface SlashItem { kind: 'block' | 'ai'; type?: BlockType; action?: WriteAction; label: string; hint: string; icon: string; keys: string; }

const AI_SLASH: SlashItem[] = [
  { kind: 'ai', action: 'continue', label: 'Continue writing', hint: 'AI writes the next part', icon: 'wand', keys: 'ai continue write more' },
  { kind: 'ai', action: 'summarize', label: 'Summarise page', hint: 'AI summary of this page', icon: 'sparkle', keys: 'ai summary summarize tldr' },
  { kind: 'ai', action: 'actions', label: 'Find action items', hint: 'AI pulls out to dos', icon: 'check-square', keys: 'ai action items todo tasks' }
];
const LIST_TYPES: BlockType[] = ['bullet', 'number', 'todo'];
const AI_ACTIONS: { action: WriteAction; label: string; icon: string }[] = [
  { action: 'summarize', label: 'Summarise this page', icon: 'sparkle' },
  { action: 'continue', label: 'Continue writing', icon: 'wand' },
  { action: 'improve', label: 'Improve writing', icon: 'pen' },
  { action: 'actions', label: 'Find action items', icon: 'check-square' },
  { action: 'explain', label: 'Explain simply', icon: 'bulb' },
  { action: 'outline', label: 'Draft an outline', icon: 'list' }
];

@Component({
  selector: 'app-page-editor',
  standalone: true,
  imports: [RouterLink, IconComponent, VoiceInputComponent, EditableDirective, AnswerComponent],
  templateUrl: './page-editor.component.html'
})
export class PageEditorComponent {
  readonly id = input.required<string>();

  protected notes = inject(NotesService);
  private ai = inject(AiService);
  private toast = inject(ToastService);
  private router = inject(Router);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private titleService = inject(Title);
  private cdr = inject(ChangeDetectorRef);

  protected readonly page = computed(() => this.notes.page(this.id()));
  protected readonly blocks = computed(() => this.page()?.blocks ?? []);
  protected readonly crumbs = computed(() => (this.page() ? this.notes.ancestors(this.page()!.id) : []));
  protected readonly subpages = computed(() => (this.page() ? this.notes.children(this.page()!.id) : []));
  protected readonly words = computed(() => wordCount(blocksToText(this.blocks())) + wordCount(this.page()?.title ?? ''));
  protected readonly numbers = computed(() => {
    const map = new Map<string, number>();
    const counters: number[] = [0, 0, 0, 0];
    for (const b of this.blocks()) {
      const lvl = b.indent ?? 0;
      if (b.type === 'number') {
        counters[lvl] = (counters[lvl] ?? 0) + 1;
        for (let i = lvl + 1; i < 4; i++) counters[i] = 0;
        map.set(b.id, counters[lvl]);
      } else if (lvl === 0 || !LIST_TYPES.includes(b.type)) {
        counters.fill(0);
      }
    }
    return map;
  });

  protected readonly editMode = EDIT_MODE;
  protected readonly icons = PAGE_ICONS;
  protected readonly blockMenuItems = BLOCK_MENU;
  protected readonly aiActions = AI_ACTIONS;
  protected readonly focusedId = signal<string | null>(null);
  protected readonly slash = signal<{ blockId: string; query: string; index: number } | null>(null);
  protected readonly handleMenu = signal<string | null>(null);
  protected readonly iconPicker = signal(false);
  protected readonly pageMenu = signal(false);
  protected readonly notebookPicker = signal(false);
  protected readonly dragId = signal<string | null>(null);
  protected readonly dropAt = signal<{ id: string; after: boolean } | null>(null);

  // AI panel
  protected readonly aiOpen = signal(false);
  protected readonly aiBusy = signal<WriteAction | null>(null);
  protected readonly aiResult = signal<{ action: WriteAction; text: string; targetId: string | null } | null>(null);
  protected readonly aiPrompt = signal('');

  protected readonly slashItems = computed<SlashItem[]>(() => {
    const s = this.slash();
    if (!s) return [];
    const q = s.query.toLowerCase().trim();
    const all: SlashItem[] = [...BLOCK_MENU.map(b => ({ kind: 'block' as const, ...b })), ...AI_SLASH];
    return q ? all.filter(i => i.label.toLowerCase().includes(q) || i.keys.includes(q)) : all;
  });

  constructor() {
    effect(() => {
      const p = this.page();
      this.titleService.setTitle(`${p ? p.title || 'Untitled' : 'Page'} · TaskFlow`);
    });
    // Reset transient UI when switching pages.
    effect(() => {
      this.id();
      this.aiOpen.set(false);
      this.aiResult.set(null);
      this.slash.set(null);
      this.pageMenu.set(false);
      this.iconPicker.set(false);
      // A fresh empty page starts with the cursor in its title.
      setTimeout(() => {
        const p = this.page();
        if (!p || p.trashed || p.blocks.length > 1 || p.blocks[0]?.text) return;
        if (!p.title) this.titleEl()?.focus();
        else if (p.blocks[0]) this.focusBlock(p.blocks[0].id);
      }, 60);
    });
  }

  @HostListener('document:click')
  protected closePopovers(): void {
    this.handleMenu.set(null);
    this.iconPicker.set(false);
    this.pageMenu.set(false);
    this.notebookPicker.set(false);
  }

  // ---------- Element helpers ----------

  private textEl(id: string): HTMLElement | null {
    return this.host.nativeElement.querySelector(`[data-block="${id}"] .blk-text`);
  }

  private titleEl(): HTMLElement | null {
    return this.host.nativeElement.querySelector('.page-title');
  }

  /**
   * Renders now and moves the caret in the same tick, so keys typed right after Enter or
   * Backspace land in the right block even when someone types very fast.
   */
  private focusBlock(id: string, at: number | 'end' = 0): void {
    this.cdr.detectChanges();
    const el = this.textEl(id);
    if (!el) return;
    setCaret(el, at === 'end' ? (el.textContent ?? '').length : at);
    this.focusedId.set(id);
  }

  private index(id: string): number {
    return this.blocks().findIndex(b => b.id === id);
  }

  private commit(next: Block[]): void {
    const p = this.page();
    if (p) this.notes.setBlocks(p.id, next.length ? next : [block('p')]);
  }

  private patch(id: string, change: Partial<Block>): void {
    this.commit(this.blocks().map(b => (b.id === id ? { ...b, ...change } : b)));
  }

  // ---------- Title ----------

  protected setTitle(title: string): void {
    const p = this.page();
    if (p) this.notes.updatePage(p.id, { title: title.replace(/\n/g, ' ').slice(0, 200) });
  }

  protected titleKey(e: KeyboardEvent): void {
    if (e.key === 'Enter' || (e.key === 'ArrowDown' && caretOnEdgeLine(e.target as HTMLElement, 'last'))) {
      e.preventDefault();
      const first = this.blocks()[0];
      if (first && first.type !== 'divider') this.focusBlock(first.id, 0);
    }
  }

  protected setIcon(icon: PageIcon): void {
    const p = this.page();
    if (p) this.notes.updatePage(p.id, { icon });
    this.iconPicker.set(false);
  }

  // ---------- Typing ----------

  /** The template's block object can be one render old while typing fast: always read the live one. */
  private live(b: Block): Block {
    return this.blocks().find(x => x.id === b.id) ?? b;
  }

  protected onText(stale: Block, text: string): void {
    const b = this.live(stale);
    // Markdown shortcuts turn a paragraph into another block type as you type.
    if (b.type === 'p') {
      const rules: [RegExp, BlockType, Partial<Block>?][] = [
        [/^###\s([\s\S]*)$/, 'h3'], [/^##\s([\s\S]*)$/, 'h2'], [/^#\s([\s\S]*)$/, 'h1'],
        [/^[-*]\s([\s\S]*)$/, 'bullet'], [/^1[.)]\s([\s\S]*)$/, 'number'],
        [/^\[\s?\]\s([\s\S]*)$/, 'todo', { checked: false }], [/^\[x\]\s([\s\S]*)$/i, 'todo', { checked: true }],
        [/^>\s([\s\S]*)$/, 'quote'], [/^```([\s\S]*)$/, 'code'], [/^!\s([\s\S]*)$/, 'callout']
      ];
      for (const [re, type, extra] of rules) {
        const m = text.match(re);
        if (m) {
          this.patch(b.id, { type, text: m[1], ...(extra ?? {}) });
          this.focusBlock(b.id, 0);
          return;
        }
      }
      if (text === '---') {
        const i = this.index(b.id);
        const next = block('p');
        const list = [...this.blocks()];
        list.splice(i, 1, { ...b, type: 'divider', text: '' }, next);
        this.commit(list);
        this.focusBlock(next.id);
        return;
      }
    }
    this.patch(b.id, { text });

    // Slash menu: typing "/" on an empty block opens it, the letters after filter it.
    const s = this.slash();
    if (s && s.blockId === b.id) {
      if (text.startsWith('/') && text.length <= 24 && !text.includes('\n')) this.slash.set({ ...s, query: text.slice(1), index: 0 });
      else this.slash.set(null);
    } else if (text === '/') {
      this.slash.set({ blockId: b.id, query: '', index: 0 });
    }
  }

  protected onFocus(b: Block): void {
    this.focusedId.set(b.id);
    if (this.slash() && this.slash()!.blockId !== b.id) this.slash.set(null);
  }

  protected onKey(e: KeyboardEvent, stale: Block): void {
    const b = this.live(stale);
    const el = e.target as HTMLElement;
    const s = this.slash();
    if (s && s.blockId === b.id) {
      const items = this.slashItems();
      if (e.key === 'ArrowDown') { e.preventDefault(); this.slash.set({ ...s, index: (s.index + 1) % Math.max(1, items.length) }); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); this.slash.set({ ...s, index: (s.index - 1 + items.length) % Math.max(1, items.length) }); return; }
      if ((e.key === 'Enter' || e.key === 'Tab') && items.length) { e.preventDefault(); this.chooseSlash(items[s.index]); return; }
      if (e.key === 'Escape') { e.preventDefault(); this.slash.set(null); return; }
    }

    const mod = e.ctrlKey || e.metaKey;
    const i = this.index(b.id);
    const list = this.blocks();

    if (mod && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      this.moveBy(b.id, e.key === 'ArrowUp' ? -1 : 1);
      return;
    }
    if (mod && e.key === 'Enter' && b.type === 'todo') {
      e.preventDefault();
      this.patch(b.id, { checked: !b.checked });
      return;
    }
    if (e.key === 'Enter' && !e.isComposing) {
      if (b.type === 'code' && !e.shiftKey) {
        e.preventDefault();
        document.execCommand('insertText', false, '\n');
        return;
      }
      if (e.shiftKey && b.type !== 'code') {
        e.preventDefault();
        document.execCommand('insertText', false, '\n');
        return;
      }
      e.preventDefault();
      this.splitBlock(b, el);
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      if (LIST_TYPES.includes(b.type) || b.type === 'p') {
        const indent = b.indent ?? 0;
        if (e.shiftKey) { if (indent > 0) this.patch(b.id, { indent: indent - 1 }); }
        else if (i > 0 && indent < 3) this.patch(b.id, { indent: indent + 1, type: b.type === 'p' ? 'bullet' : b.type });
        this.focusBlock(b.id, caretOffset(el));
      }
      return;
    }
    if (e.key === 'Backspace' && selectionCollapsed() && caretOffset(el) === 0) {
      e.preventDefault();
      if (b.indent) { this.patch(b.id, { indent: b.indent - 1 }); this.focusBlock(b.id, 0); return; }
      if (b.type !== 'p') { this.patch(b.id, { type: 'p', checked: undefined }); this.focusBlock(b.id, 0); return; }
      this.mergeIntoPrevious(b);
      return;
    }
    if (e.key === 'Delete' && selectionCollapsed() && caretOffset(el) >= b.text.length) {
      const next = list[i + 1];
      if (!next) return;
      e.preventDefault();
      if (next.type === 'divider') this.commit(list.filter(x => x.id !== next.id));
      else this.commit(list.filter(x => x.id !== next.id).map(x => (x.id === b.id ? { ...x, text: x.text + next.text } : x)));
      this.focusBlock(b.id, b.text.length);
      return;
    }
    if ((e.key === 'ArrowUp' && caretOnEdgeLine(el, 'first')) || (e.key === 'ArrowLeft' && selectionCollapsed() && caretOffset(el) === 0)) {
      const prev = this.neighbour(i, -1);
      e.preventDefault();
      if (prev) this.focusBlock(prev.id, 'end');
      else this.titleEl() && setCaret(this.titleEl()!, (this.titleEl()!.textContent ?? '').length);
      return;
    }
    if ((e.key === 'ArrowDown' && caretOnEdgeLine(el, 'last')) || (e.key === 'ArrowRight' && selectionCollapsed() && caretOffset(el) >= b.text.length)) {
      const next = this.neighbour(i, 1);
      if (next) { e.preventDefault(); this.focusBlock(next.id, e.key === 'ArrowRight' ? 0 : 0); }
      return;
    }
    if (e.key === 'Escape') {
      el.blur();
    }
  }

  private neighbour(i: number, dir: 1 | -1): Block | undefined {
    const list = this.blocks();
    for (let j = i + dir; j >= 0 && j < list.length; j += dir) if (list[j].type !== 'divider') return list[j];
    return undefined;
  }

  private splitBlock(b: Block, el: HTMLElement): void {
    const list = [...this.blocks()];
    const i = this.index(b.id);
    const isList = LIST_TYPES.includes(b.type);
    // Enter on an empty list item ends the list (or steps out one level).
    if (isList && !b.text.trim()) {
      if (b.indent) this.patch(b.id, { indent: b.indent - 1 });
      else this.patch(b.id, { type: 'p', checked: undefined });
      this.focusBlock(b.id, 0);
      return;
    }
    const offset = caretOffset(el);
    const before = b.text.slice(0, offset);
    const after = b.text.slice(offset);
    const nextType: BlockType = isList ? b.type : 'p';
    const extra: Partial<Block> = isList ? { indent: b.indent, ...(b.type === 'todo' ? { checked: false } : {}) } : {};
    if (offset === 0 && b.text) {
      // Caret at the very start: open a new line above and keep typing where you were.
      list.splice(i, 0, block(b.type === 'h1' || b.type === 'h2' || b.type === 'h3' ? 'p' : nextType, '', extra));
      this.commit(list);
      this.focusBlock(b.id, 0);
      return;
    }
    const fresh = block(nextType, after, extra);
    list.splice(i, 1, { ...b, text: before }, fresh);
    this.commit(list);
    this.focusBlock(fresh.id, 0);
  }

  private mergeIntoPrevious(b: Block): void {
    const list = this.blocks();
    const i = this.index(b.id);
    if (i <= 0) {
      if (!b.text && list.length > 1) { this.commit(list.slice(1)); this.titleEl()?.focus(); }
      return;
    }
    const prev = list[i - 1];
    if (prev.type === 'divider') {
      this.commit(list.filter(x => x.id !== prev.id));
      this.focusBlock(b.id, 0);
      return;
    }
    const at = prev.text.length;
    this.commit(list.filter(x => x.id !== b.id).map(x => (x.id === prev.id ? { ...x, text: x.text + b.text } : x)));
    this.focusBlock(prev.id, at);
  }

  protected onPaste(e: ClipboardEvent, stale: Block): void {
    const b = this.live(stale);
    const text = e.clipboardData?.getData('text/plain') ?? '';
    e.preventDefault();
    if (!text) return;
    if (!text.includes('\n') || b.type === 'code') {
      document.execCommand('insertText', false, text);
      return;
    }
    const parsed = markdownToBlocks(text);
    if (!parsed.length) return;
    const el = this.textEl(b.id)!;
    const offset = caretOffset(el);
    const before = b.text.slice(0, offset);
    const after = b.text.slice(offset);
    const list = [...this.blocks()];
    const i = this.index(b.id);
    const [first, ...rest] = parsed;
    const merged: Block = before || b.type !== 'p'
      ? { ...b, text: before + (first.type === 'p' || first.type === b.type ? first.text : '') }
      : { ...first, id: b.id };
    const tail = before && first.type !== 'p' && first.type !== b.type ? [first, ...rest] : rest;
    const inserted = [merged, ...tail];
    const last = inserted[inserted.length - 1];
    const lastLen = last.text.length;
    inserted[inserted.length - 1] = { ...last, text: last.text + after };
    list.splice(i, 1, ...inserted);
    this.commit(list);
    this.focusBlock(last.id, lastLen);
  }

  // ---------- Slash menu and block actions ----------

  protected chooseSlash(item: SlashItem): void {
    const s = this.slash();
    if (!s) return;
    this.slash.set(null);
    const b = this.blocks().find(x => x.id === s.blockId);
    if (!b) return;
    if (item.kind === 'ai' && item.action) {
      this.patch(b.id, { text: '' });
      void this.runAi(item.action);
      return;
    }
    this.turnInto(b.id, item.type!, true);
  }

  protected turnInto(id: string, type: BlockType, clear = false): void {
    const b = this.blocks().find(x => x.id === id);
    if (!b) return;
    this.handleMenu.set(null);
    if (type === 'divider') {
      const list = [...this.blocks()];
      const i = this.index(id);
      const next = block('p');
      list.splice(i, 1, { id: b.id, type: 'divider', text: '' }, ...(clear || !b.text ? [next] : [next]));
      if (!clear && b.text) next.text = b.text;
      this.commit(list);
      this.focusBlock(next.id, 'end');
      return;
    }
    this.patch(id, { type, text: clear ? '' : b.text, ...(type === 'todo' ? { checked: b.checked ?? false } : { checked: undefined }) });
    this.focusBlock(id, 'end');
  }

  protected addBelow(id: string | null, openSlash = true): void {
    const list = [...this.blocks()];
    const i = id ? this.index(id) : list.length - 1;
    const fresh = block('p');
    list.splice(i + 1, 0, fresh);
    this.commit(list);
    this.focusBlock(fresh.id);
    if (openSlash) setTimeout(() => {
      const el = this.textEl(fresh.id);
      if (el) { el.textContent = '/'; setCaret(el, 1); this.onText(fresh, '/'); }
    }, 10);
  }

  protected duplicateBlock(id: string): void {
    const list = [...this.blocks()];
    const i = this.index(id);
    const copy = { ...list[i], id: block('p').id };
    list.splice(i + 1, 0, copy);
    this.commit(list);
    this.handleMenu.set(null);
  }

  protected deleteBlock(id: string): void {
    const i = this.index(id);
    const prev = this.neighbour(i, -1);
    this.commit(this.blocks().filter(b => b.id !== id));
    this.handleMenu.set(null);
    if (prev) this.focusBlock(prev.id, 'end');
  }

  private moveBy(id: string, dir: -1 | 1): void {
    const list = [...this.blocks()];
    const i = this.index(id);
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    this.commit(list);
    this.focusBlock(id, caretOffset(this.textEl(id) ?? document.body));
  }

  protected toggleTodo(b: Block): void {
    this.patch(b.id, { checked: !b.checked });
  }

  protected toggleHandleMenu(id: string, e: Event): void {
    e.stopPropagation();
    this.handleMenu.set(this.handleMenu() === id ? null : id);
  }

  /** Clicking the empty space under the last block keeps writing there. */
  protected clickTail(): void {
    const list = this.blocks();
    const last = list[list.length - 1];
    if (last && last.type === 'p' && !last.text) this.focusBlock(last.id);
    else this.addBelow(last?.id ?? null, false);
  }

  // ---------- Drag to reorder ----------

  protected dragStart(e: DragEvent, b: Block): void {
    this.dragId.set(b.id);
    e.dataTransfer?.setData('text/plain', b.text);
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      const row = (e.target as HTMLElement).closest('.blk') as HTMLElement | null;
      if (row) e.dataTransfer.setDragImage(row, 20, 16);
    }
  }

  protected dragOver(e: DragEvent, b: Block): void {
    if (!this.dragId()) return;
    e.preventDefault();
    const row = e.currentTarget as HTMLElement;
    const r = row.getBoundingClientRect();
    this.dropAt.set({ id: b.id, after: e.clientY > r.top + r.height / 2 });
  }

  protected drop(e: DragEvent): void {
    e.preventDefault();
    const from = this.dragId();
    const at = this.dropAt();
    this.dragId.set(null);
    this.dropAt.set(null);
    if (!from || !at || from === at.id) return;
    const list = [...this.blocks()];
    const moving = list.splice(this.index(from), 1)[0];
    const target = list.findIndex(b => b.id === at.id);
    list.splice(at.after ? target + 1 : target, 0, moving);
    this.commit(list);
  }

  protected dragEnd(): void {
    this.dragId.set(null);
    this.dropAt.set(null);
  }

  // ---------- Voice ----------

  protected dictate(text: string): void {
    const t = text.trim();
    if (!t) return;
    const id = this.focusedId();
    const b = id ? this.blocks().find(x => x.id === id) : null;
    if (b && b.type !== 'divider') {
      const joined = b.text ? `${b.text.replace(/\s+$/, '')} ${t}` : t;
      this.patch(b.id, { text: joined });
      this.focusBlock(b.id, 'end');
    } else {
      const fresh = block('p', t);
      this.commit([...this.blocks().filter(x => x.text || x.type !== 'p' || this.blocks().length > 1), fresh]);
      this.focusBlock(fresh.id, 'end');
    }
  }

  // ---------- AI ----------

  protected async runAi(action: WriteAction, prompt = ''): Promise<void> {
    const p = this.page();
    if (!p || this.aiBusy()) return;
    this.aiOpen.set(true);
    this.aiBusy.set(action);
    this.aiResult.set(null);
    const focused = this.focusedId() ? this.blocks().find(b => b.id === this.focusedId()) : null;
    const useBlock = action === 'improve' && focused && focused.text.trim().length > 20;
    const text = useBlock ? focused!.text : blocksToMarkdown('', p.blocks);
    try {
      const r = await this.ai.write(action, p.title, text, prompt);
      this.aiResult.set({ action, text: r.text, targetId: useBlock ? focused!.id : null });
    } catch (e) {
      this.toast.error(e instanceof ApiError ? e.message : 'The AI could not answer. Try again.');
    } finally {
      this.aiBusy.set(null);
    }
  }

  protected askAi(): void {
    const q = this.aiPrompt().trim();
    if (!q) return;
    void this.runAi('ask', q);
    this.aiPrompt.set('');
  }

  protected insertAi(mode: 'below' | 'replace'): void {
    const r = this.aiResult();
    const p = this.page();
    if (!r || !p) return;
    const parsed = markdownToBlocks(r.text);
    if (!parsed.length) return;
    let list = [...this.blocks()];
    if (mode === 'replace' && r.targetId) {
      const i = list.findIndex(b => b.id === r.targetId);
      list.splice(i, 1, ...parsed);
    } else if (mode === 'replace') {
      list = parsed;
    } else {
      const anchor = this.focusedId() ?? list[list.length - 1]?.id;
      let i = anchor ? list.findIndex(b => b.id === anchor) : list.length - 1;
      // Drop a trailing empty paragraph so inserted text does not leave a gap.
      if (i >= 0 && list[i].type === 'p' && !list[i].text) list.splice(i--, 1);
      list.splice(i + 1, 0, ...parsed);
    }
    this.commit(list);
    this.aiResult.set(null);
    this.aiOpen.set(false);
    this.focusBlock(parsed[parsed.length - 1].id, 'end');
    this.toast.success(mode === 'replace' ? 'Replaced with the AI version' : 'Added to the page');
  }

  // ---------- Page actions ----------

  protected toggleFavorite(): void {
    const p = this.page();
    if (p) this.notes.updatePage(p.id, { favorite: !p.favorite });
  }

  protected toggleWidth(): void {
    const p = this.page();
    if (p) this.notes.updatePage(p.id, { fullWidth: !p.fullWidth });
    this.pageMenu.set(false);
  }

  protected duplicate(): void {
    const p = this.page();
    const copy = p && this.notes.duplicatePage(p.id);
    this.pageMenu.set(false);
    if (copy) void this.router.navigate(['/p', copy.id]);
  }

  protected exportMarkdown(): void {
    const p = this.page();
    if (!p) return;
    const md = blocksToMarkdown(p.title, p.blocks);
    const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(p.title || 'Untitled').replace(/[^\p{L}\p{N} _.-]+/gu, '').trim() || 'page'}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.pageMenu.set(false);
  }

  protected async copyMarkdown(): Promise<void> {
    const p = this.page();
    if (!p) return;
    try {
      await navigator.clipboard.writeText(blocksToMarkdown(p.title, p.blocks));
      this.toast.success('Copied as Markdown');
    } catch {
      this.toast.error('Could not copy. Your browser blocked clipboard access.');
    }
    this.pageMenu.set(false);
  }

  protected addToNotebook(notebookId: string | null): void {
    const p = this.page();
    if (!p) return;
    const nbId = notebookId ?? this.notes.createNotebook(p.title ? `${p.title} notebook` : '').id;
    this.notes.addPageSource(nbId, p);
    this.notebookPicker.set(false);
    this.pageMenu.set(false);
    this.toast.success('Added as a source', { actionLabel: 'Open notebook', action: () => this.router.navigate(['/nb', nbId]) });
  }

  protected newSubpage(): void {
    const p = this.page();
    if (!p) return;
    const child = this.notes.createPage({ parentId: p.id });
    void this.router.navigate(['/p', child.id]);
  }

  protected trash(): void {
    const p = this.page();
    if (!p) return;
    this.notes.trashPage(p.id);
    this.toast.show('Moved to trash', 'info', { actionLabel: 'Undo', action: () => this.notes.restorePage(p.id) });
    void this.router.navigate(p.parentId ? ['/p', p.parentId] : ['/home']);
  }

  protected restore(): void {
    const p = this.page();
    if (p) this.notes.restorePage(p.id);
  }

  protected deleteForever(): void {
    const p = this.page();
    if (!p || !confirm('Delete this page forever? This cannot be undone.')) return;
    this.notes.deleteForever(p.id);
    void this.router.navigate(['/home']);
  }

  protected edited(): string {
    const p = this.page();
    if (!p) return '';
    return new Date(p.updatedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  }

  protected placeholder(b: Block): string {
    switch (b.type) {
      case 'h1': return 'Heading 1';
      case 'h2': return 'Heading 2';
      case 'h3': return 'Heading 3';
      case 'todo': return 'To do';
      case 'bullet': case 'number': return 'List';
      case 'quote': return 'Quote';
      case 'callout': return 'Write a callout';
      case 'code': return 'Code';
      default: return this.blocks().length === 1 ? 'Start writing, or press / for blocks and AI' : 'Press / for commands';
    }
  }
}
