import { Injectable, inject, signal } from '@angular/core';
import { ApiService } from './api.service';
import { Citation, ChatMessage, SourceMeta, StudioKind, WriteAction } from '../models/note.model';

export interface AiAnswer { text: string; citations: Citation[]; offline?: boolean; title?: string; }

/** Talks to /api/ai and /api/sources. All model calls happen on the server; the key never reaches the browser. */
@Injectable({ providedIn: 'root' })
export class AiService {
  private api = inject(ApiService);

  /** null until checked. */
  readonly available = signal<boolean | null>(null);

  async check(): Promise<void> {
    if (this.available() !== null) return;
    try {
      const r = await this.api.get<{ available: boolean }>('ai');
      this.available.set(r.available);
    } catch {
      this.available.set(false);
    }
  }

  ask(notebookId: string, question: string, history: ChatMessage[], sourceIds: string[]): Promise<AiAnswer> {
    return this.api.post<AiAnswer>('ai', {
      task: 'chat', notebookId, question, sourceIds,
      history: history.slice(-6).map(m => ({ role: m.role, text: m.text }))
    });
  }

  studio(notebookId: string, kind: StudioKind, sourceIds: string[], focus = ''): Promise<AiAnswer> {
    return this.api.post<AiAnswer>('ai', { task: 'studio', notebookId, kind, sourceIds, focus });
  }

  write(action: WriteAction, title: string, text: string, prompt = ''): Promise<{ text: string }> {
    return this.api.post<{ text: string }>('ai', { task: 'write', action, title, text, prompt });
  }

  async uploadSource(title: string, text: string, kind: 'text' | 'file'): Promise<SourceMeta> {
    const r = await this.api.post<{ source: SourceMeta }>('sources', { title, text, kind });
    return r.source;
  }

  async readSource(id: string): Promise<{ title: string; text: string }> {
    const r = await this.api.get<{ source: { title: string; text: string } }>(`sources?id=${encodeURIComponent(id)}`);
    return r.source;
  }
}
