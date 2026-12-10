import { Component, ElementRef, OnDestroy, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { IconComponent } from '../icon/icon.component';
import { VoiceInputComponent } from '../voice-input/voice-input.component';
import { AnswerComponent } from '../answer/answer.component';
import { NotesService } from '../../services/notes.service';
import { AiService } from '../../services/ai.service';
import { ToastService } from '../../services/toast.service';
import { ApiError } from '../../services/api.service';
import { Citation, ChatMessage, NOTE_LIMITS, Page, STUDIO_ITEMS, StudioKind } from '../../models/note.model';
import { block, fileToText, markdownToBlocks, newId, wordCount } from '../../utils/markdown';

interface StudioOutput { id: string; kind: StudioKind; title: string; text: string; citations: Citation[]; at: string; offline?: boolean; }
interface Flashcard { q: string; a: string; }
interface ScriptLine { speaker: string; text: string; }

/** Studio results stay for the session so moving between pages does not throw them away. */
const studioCache = signal<Record<string, StudioOutput[]>>({});
const MAX_FILE_BYTES = 1_500_000;
const FILE_TYPES = '.txt,.md,.markdown,.csv,.json,.html,.htm,.xml,.log,.tsv,.yaml,.yml';

@Component({
  selector: 'app-notebook',
  standalone: true,
  imports: [RouterLink, IconComponent, VoiceInputComponent, AnswerComponent],
  templateUrl: './notebook.component.html'
})
export class NotebookComponent implements OnDestroy {
  readonly id = input.required<string>();

  protected notes = inject(NotesService);
  protected ai = inject(AiService);
  private toast = inject(ToastService);
  private router = inject(Router);
  private titleService = inject(Title);
  private thread = viewChild<ElementRef<HTMLElement>>('thread');
  private askBox = viewChild<ElementRef<HTMLTextAreaElement>>('askBox');

  protected readonly nb = computed(() => this.notes.notebook(this.id()));
  protected readonly enabled = computed(() => this.nb()?.sources.filter(s => s.enabled) ?? []);
  protected readonly allOn = computed(() => !!this.nb()?.sources.length && this.enabled().length === this.nb()!.sources.length);
  protected readonly studioItems = STUDIO_ITEMS;
  protected readonly fileTypes = FILE_TYPES;

  protected readonly tab = signal<'sources' | 'chat' | 'studio'>('chat');
  protected readonly question = signal('');
  protected readonly asking = signal(false);
  protected readonly pending = signal<string | null>(null);
  protected readonly popover = signal<{ c: Citation; top: number; left: number } | null>(null);
  protected readonly reader = signal<{ title: string; text: string; highlight: string } | null>(null);
  protected readonly readerLoading = signal(false);

  // Add sources dialog
  protected readonly addOpen = signal(false);
  protected readonly addTab = signal<'paste' | 'upload' | 'pages'>('paste');
  protected readonly pasteTitle = signal('');
  protected readonly pasteText = signal('');
  protected readonly uploading = signal<string[]>([]);
  protected readonly pagePick = signal<Set<string>>(new Set());
  protected readonly dragOver = signal(false);

  // Studio
  protected readonly studioBusy = signal<StudioKind | null>(null);
  protected readonly openOutput = signal<string | null>(null);
  protected readonly focus = signal('');
  protected readonly outputs = computed(() => studioCache()[this.id()] ?? []);
  protected readonly cardIndex = signal(0);
  protected readonly flipped = signal(false);
  protected readonly speaking = signal<{ outputId: string; line: number; paused: boolean } | null>(null);

  protected readonly availablePages = computed(() => {
    const used = new Set(this.nb()?.sources.map(s => s.pageId).filter(Boolean));
    return this.notes.livePages().filter(p => !used.has(p.id));
  });

  protected readonly suggestions = computed(() => {
    const srcs = this.enabled();
    if (!srcs.length) return [];
    const first = srcs[0].title;
    return [
      srcs.length > 1 ? 'What are the key ideas across these sources?' : `What are the key ideas in "${first}"?`,
      'Explain the most important concept like I am new to it',
      'What questions do these sources leave unanswered?'
    ];
  });

  constructor() {
    void this.ai.check();
    effect(() => {
      const nb = this.nb();
      this.titleService.setTitle(`${nb ? nb.title || 'Untitled notebook' : 'Notebook'} · TaskFlow`);
    });
    effect(() => {
      // New, empty notebooks open on the sources panel with the add dialog ready.
      this.id();
      this.popover.set(null);
      this.stopSpeech();
      setTimeout(() => {
        const nb = this.nb();
        if (nb && !nb.sources.length) {
          this.tab.set('sources');
          if (!nb.title) (document.querySelector('.nb-title') as HTMLInputElement | null)?.focus();
        } else this.tab.set('chat');
        this.scrollThread();
      }, 50);
    });
  }

  ngOnDestroy(): void {
    this.stopSpeech();
  }

  // ---------- Notebook ----------

  protected rename(title: string): void {
    this.notes.updateNotebook(this.id(), { title: title.slice(0, 120) });
  }

  protected describe(description: string): void {
    this.notes.updateNotebook(this.id(), { description: description.slice(0, 400) });
  }

  protected async remove(): Promise<void> {
    const nb = this.nb();
    if (!nb || !confirm(`Delete "${nb.title || 'Untitled notebook'}" with its sources and chat? Your pages stay.`)) return;
    await this.notes.deleteNotebook(nb.id);
    void this.router.navigate(['/home']);
  }

  // ---------- Sources ----------

  protected openAdd(tab: 'paste' | 'upload' | 'pages' = 'paste'): void {
    this.addTab.set(tab);
    this.addOpen.set(true);
    this.pagePick.set(new Set());
  }

  private roomFor(n: number): boolean {
    const used = this.nb()?.sources.length ?? 0;
    if (used + n > NOTE_LIMITS.maxSourcesPerNotebook) {
      this.toast.error(`A notebook can hold ${NOTE_LIMITS.maxSourcesPerNotebook} sources. Remove some first.`);
      return false;
    }
    return true;
  }

  protected async addPasted(): Promise<void> {
    const text = this.pasteText().trim();
    if (wordCount(text) < 3) {
      this.toast.error('Paste a few sentences of text first.');
      return;
    }
    if (!this.roomFor(1)) return;
    const title = this.pasteTitle().trim() || text.split('\n')[0].slice(0, 60) || 'Pasted text';
    this.uploading.set([title]);
    try {
      const meta = await this.ai.uploadSource(title, text.slice(0, NOTE_LIMITS.sourceText), 'text');
      this.notes.addSource(this.id(), meta);
      this.pasteText.set('');
      this.pasteTitle.set('');
      this.addOpen.set(false);
      this.toast.success(`Added "${meta.title}"`);
    } catch (e) {
      this.toast.error(e instanceof ApiError ? e.message : 'Could not add that source.');
    } finally {
      this.uploading.set([]);
    }
  }

  protected onFiles(list: FileList | null): void {
    if (list?.length) void this.addFiles(Array.from(list));
  }

  protected onDrop(e: DragEvent): void {
    e.preventDefault();
    this.dragOver.set(false);
    this.onFiles(e.dataTransfer?.files ?? null);
  }

  private async addFiles(files: File[]): Promise<void> {
    if (!this.roomFor(files.length)) return;
    this.uploading.set(files.map(f => f.name));
    let added = 0;
    for (const file of files) {
      try {
        if (/\.(pdf|docx?|pptx?|xlsx?)$/i.test(file.name)) throw new Error(`${file.name}: save it as text or Markdown first, or paste its text.`);
        if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is larger than 1.5 MB.`);
        const text = (await fileToText(file)).trim();
        if (wordCount(text) < 3) throw new Error(`${file.name} has no readable text.`);
        const meta = await this.ai.uploadSource(file.name.replace(/\.[^.]+$/, ''), text.slice(0, NOTE_LIMITS.sourceText), 'file');
        this.notes.addSource(this.id(), meta);
        added++;
      } catch (e) {
        this.toast.error(e instanceof Error ? e.message : `Could not add ${file.name}.`);
      } finally {
        this.uploading.update(l => l.filter(n => n !== file.name));
      }
    }
    if (added) {
      this.toast.success(`Added ${added} ${added === 1 ? 'source' : 'sources'}`);
      this.addOpen.set(false);
    }
  }

  protected togglePick(id: string): void {
    this.pagePick.update(set => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  protected addPages(): void {
    const ids = [...this.pagePick()];
    if (!ids.length || !this.roomFor(ids.length)) return;
    for (const id of ids) {
      const page = this.notes.page(id);
      if (page) this.notes.addPageSource(this.id(), page);
    }
    this.addOpen.set(false);
    this.toast.success(`Added ${ids.length} ${ids.length === 1 ? 'page' : 'pages'}`);
  }

  protected async removeSource(id: string, title: string): Promise<void> {
    if (!confirm(`Remove "${title}" from this notebook?`)) return;
    await this.notes.removeSource(this.id(), id);
  }

  protected async openSource(sourceId: string, highlight = ''): Promise<void> {
    const src = this.nb()?.sources.find(s => s.id === sourceId);
    if (!src) return;
    this.popover.set(null);
    if (src.kind === 'page' && src.pageId) {
      const page = this.notes.page(src.pageId);
      this.reader.set({ title: src.title, text: page ? page.blocks.map(b => b.text).filter(Boolean).join('\n\n') : 'This page was deleted.', highlight });
      return;
    }
    this.readerLoading.set(true);
    this.reader.set({ title: src.title, text: '', highlight });
    try {
      const s = await this.ai.readSource(sourceId);
      this.reader.set({ title: s.title, text: s.text, highlight });
      setTimeout(() => document.querySelector('.reader mark')?.scrollIntoView({ block: 'center' }), 30);
    } catch (e) {
      this.reader.set({ title: src.title, text: e instanceof ApiError ? e.message : 'Could not open this source.', highlight: '' });
    } finally {
      this.readerLoading.set(false);
    }
  }

  /** Splits the source text around the cited passage so the reader can highlight it. */
  protected readerParts(): { before: string; mark: string; after: string } {
    const r = this.reader();
    if (!r) return { before: '', mark: '', after: '' };
    const probe = r.highlight.slice(0, 120).trim();
    const i = probe ? r.text.indexOf(probe) : -1;
    if (i < 0) return { before: r.text, mark: '', after: '' };
    const len = Math.min(r.highlight.length, r.text.length - i);
    return { before: r.text.slice(0, i), mark: r.text.slice(i, i + len), after: r.text.slice(i + len) };
  }

  protected sourceIcon(kind: string): string {
    return kind === 'page' ? 'page' : kind === 'file' ? 'upload' : 'text';
  }

  // ---------- Chat ----------

  protected async send(text?: string): Promise<void> {
    const q = (text ?? this.question()).trim();
    const nb = this.nb();
    if (!q || !nb || this.asking()) return;
    if (!this.enabled().length) {
      this.toast.error(nb.sources.length ? 'Tick at least one source to ask about.' : 'Add a source first.');
      this.tab.set('sources');
      return;
    }
    const history = nb.chat;
    const userMsg: ChatMessage = { id: newId(), role: 'user', text: q.slice(0, 2000), citations: [], at: new Date().toISOString() };
    this.notes.pushMessage(nb.id, userMsg);
    this.question.set('');
    this.asking.set(true);
    this.pending.set(q);
    this.tab.set('chat');
    this.scrollThread();
    try {
      await this.notes.ensureSaved();
      const r = await this.ai.ask(nb.id, q, history, this.enabled().map(s => s.id));
      // Keep only the passages the answer actually cites (or all of them in offline mode).
      const used = new Set([...r.text.matchAll(/\[(\d{1,2})\]/g)].map(m => Number(m[1])));
      const citations = r.citations.filter(c => used.has(c.n)).slice(0, 12);
      this.notes.pushMessage(nb.id, { id: newId(), role: 'ai', text: r.text, citations, at: new Date().toISOString() });
    } catch (e) {
      this.toast.error(e instanceof ApiError ? e.message : 'The AI could not answer. Try again.');
      this.question.set(q);
    } finally {
      this.asking.set(false);
      this.pending.set(null);
      this.scrollThread();
    }
  }

  protected askKey(e: KeyboardEvent): void {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void this.send();
    }
  }

  protected dictated(text: string): void {
    this.question.update(q => (q ? `${q.replace(/\s+$/, '')} ${text}` : text));
    this.askBox()?.nativeElement.focus();
  }

  protected showCitation(ev: { citation: Citation; anchor: HTMLElement }): void {
    const r = ev.anchor.getBoundingClientRect();
    const left = Math.max(12, Math.min(r.left - 20, window.innerWidth - 392));
    const top = r.bottom + 8 + 260 > window.innerHeight ? Math.max(12, r.top - 268) : r.bottom + 8;
    this.popover.set({ c: ev.citation, top, left });
  }

  protected async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text.replace(/\s?\[\d{1,2}\]/g, ''));
      this.toast.success('Copied');
    } catch {
      this.toast.error('Could not copy.');
    }
  }

  protected saveToPage(title: string, text: string, citations: Citation[] = []): void {
    const nb = this.nb();
    const blocks = markdownToBlocks(text.replace(/\s?\[\d{1,2}\]/g, ''));
    const titles = [...new Set(citations.map(c => c.title))];
    if (titles.length) blocks.push(block('callout', `From notebook "${nb?.title || 'Untitled notebook'}". Sources: ${titles.join(', ')}`));
    const page = this.notes.createPage({ title, icon: 'bulb', blocks });
    this.toast.success('Saved as a page', { actionLabel: 'Open', action: () => this.router.navigate(['/p', page.id]) });
  }

  protected clearChat(): void {
    if (confirm('Clear this conversation? Your sources stay.')) this.notes.clearChat(this.id());
  }

  private scrollThread(): void {
    setTimeout(() => {
      const el = this.thread()?.nativeElement;
      if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }, 30);
  }

  protected time(iso: string): string {
    return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }

  // ---------- Studio ----------

  protected async generate(kind: StudioKind): Promise<void> {
    const nb = this.nb();
    if (!nb || this.studioBusy()) return;
    if (!this.enabled().length) {
      this.toast.error('Add or tick a source first.');
      return;
    }
    this.studioBusy.set(kind);
    try {
      await this.notes.ensureSaved();
      const r = await this.ai.studio(nb.id, kind, this.enabled().map(s => s.id), this.focus().trim());
      const out: StudioOutput = {
        id: newId(), kind, title: r.title ?? kind, text: r.text, citations: r.citations, at: new Date().toISOString(), offline: r.offline
      };
      studioCache.update(c => ({ ...c, [nb.id]: [out, ...(c[nb.id] ?? [])].slice(0, 20) }));
      this.openOutput.set(out.id);
      this.cardIndex.set(0);
      this.flipped.set(false);
    } catch (e) {
      this.toast.error(e instanceof ApiError ? e.message : 'Could not create that. Try again.');
    } finally {
      this.studioBusy.set(null);
    }
  }

  protected removeOutput(id: string): void {
    if (this.speaking()?.outputId === id) this.stopSpeech();
    studioCache.update(c => ({ ...c, [this.id()]: (c[this.id()] ?? []).filter(o => o.id !== id) }));
    if (this.openOutput() === id) this.openOutput.set(null);
  }

  protected toggleOutput(id: string): void {
    this.openOutput.set(this.openOutput() === id ? null : id);
    this.cardIndex.set(0);
    this.flipped.set(false);
  }

  protected studioIcon(kind: StudioKind): string {
    return STUDIO_ITEMS.find(i => i.kind === kind)?.icon ?? 'sparkle';
  }

  protected cards(text: string): Flashcard[] {
    const out: Flashcard[] = [];
    let q = '';
    for (const raw of text.split('\n')) {
      const line = raw.trim().replace(/^\*\*|\*\*$/g, '');
      const qm = line.match(/^(?:\d+[.)]\s*)?\**Q(?:uestion)?\**\s*[:.]\s*(.+)$/i);
      const am = line.match(/^\**A(?:nswer)?\**\s*[:.]\s*(.+)$/i);
      if (qm) q = qm[1];
      else if (am && q) { out.push({ q: q.replace(/\s*\[\d{1,2}\]/g, ''), a: am[1].replace(/\s*\[\d{1,2}\]/g, '') }); q = ''; }
    }
    return out;
  }

  protected nextCard(total: number, dir: 1 | -1): void {
    this.flipped.set(false);
    this.cardIndex.set((this.cardIndex() + dir + total) % total);
  }

  protected script(text: string): ScriptLine[] {
    return text.split('\n')
      .map(l => l.trim().replace(/^\*\*(.+?)\*\*/, '$1'))
      .map(l => l.match(/^([A-Z][a-z]+)\s*:\s*(.+)$/))
      .filter((m): m is RegExpMatchArray => !!m)
      .map(m => ({ speaker: m[1], text: m[2].replace(/\[\d{1,2}\]/g, '').trim() }));
  }

  // ---------- Audio overview (browser speech synthesis, two voices) ----------

  protected speechSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

  protected play(out: StudioOutput): void {
    const s = this.speaking();
    if (s && s.outputId === out.id) {
      if (s.paused) { speechSynthesis.resume(); this.speaking.set({ ...s, paused: false }); }
      else { speechSynthesis.pause(); this.speaking.set({ ...s, paused: true }); }
      return;
    }
    this.stopSpeech();
    const lines = this.script(out.text);
    if (!lines.length) return;
    const voices = speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang));
    const speakers = [...new Set(lines.map(l => l.speaker))];
    const pick = (i: number) => voices.length ? voices[(i * Math.max(1, Math.floor(voices.length / 2))) % voices.length] : null;
    const say = (i: number) => {
      if (i >= lines.length || this.speaking()?.outputId !== out.id) { this.speaking.set(null); return; }
      this.speaking.set({ outputId: out.id, line: i, paused: false });
      const u = new SpeechSynthesisUtterance(lines[i].text);
      const who = speakers.indexOf(lines[i].speaker);
      const v = pick(who);
      if (v) u.voice = v;
      u.pitch = who === 0 ? 1.08 : 0.9;
      u.rate = 1.02;
      u.onend = () => say(i + 1);
      u.onerror = () => this.speaking.set(null);
      speechSynthesis.speak(u);
    };
    this.speaking.set({ outputId: out.id, line: 0, paused: false });
    say(0);
  }

  protected stopSpeech(): void {
    if (this.speechSupported) speechSynthesis.cancel();
    this.speaking.set(null);
  }

  protected wordsIn(text: string): number {
    return wordCount(text);
  }

  protected pageTitle(p: Page): string {
    return p.title || 'Untitled';
  }
}
