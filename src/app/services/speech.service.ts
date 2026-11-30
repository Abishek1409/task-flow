import { Injectable, NgZone, OnDestroy, inject, signal } from '@angular/core';

/** Minimal typings for the Web Speech API (not in lib.dom for all TS versions). */
interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  onend: (() => void) | null;
}

export interface DictationHandlers {
  /** Called with each finalised phrase. */
  onFinal: (text: string) => void;
  /** Called with the in-progress (not yet final) words, for live preview. */
  onInterim?: (text: string) => void;
}

const MAX_SESSION_MS = 60_000;     // hard stop so the mic is never left open
const MAX_TRANSCRIPT_CHARS = 1000;

/**
 * Speech-to-text using the browser's built-in Web Speech API.
 *
 * Privacy: in Chrome and Edge, recognition is done by the browser vendor's cloud service
 * (Google or Microsoft); audio never goes through TaskFlow's own servers (it has none).
 * The microphone opens only after a click, one field at a time, and closes after 60 s.
 */
@Injectable({ providedIn: 'root' })
export class SpeechService implements OnDestroy {
  private zone = inject(NgZone);
  private recognition: SpeechRecognitionLike | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private handlers: DictationHandlers | null = null;

  readonly supported = typeof window !== 'undefined' &&
    !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  /** Id of the field currently dictating, or null. Only one field can listen at a time. */
  readonly activeId = signal<string | null>(null);
  readonly interim = signal('');
  readonly error = signal<string | null>(null);
  readonly lang = signal(typeof navigator !== 'undefined' ? navigator.language || 'en-US' : 'en-US');

  start(id: string, handlers: DictationHandlers): void {
    if (!this.supported) {
      this.error.set('Voice input is not supported in this browser. Try Chrome or Edge.');
      return;
    }
    this.cancel(); // only one field listens at a time

    const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    const rec: SpeechRecognitionLike = new Ctor();
    rec.lang = this.lang();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = (event: any) => this.zone.run(() => {
      if (this.recognition !== rec) return;
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = String(result[0]?.transcript ?? '').slice(0, MAX_TRANSCRIPT_CHARS);
        if (result.isFinal) this.handlers?.onFinal(text.trim());
        else interim += text;
      }
      this.interim.set(interim);
      this.handlers?.onInterim?.(interim);
    });

    rec.onerror = (event: any) => this.zone.run(() => {
      if (this.recognition !== rec) return;
      const messages: Record<string, string> = {
        'not-allowed': 'Microphone access was blocked. Allow it in the address bar to use voice input.',
        'service-not-allowed': 'Speech recognition is disabled in this browser.',
        'no-speech': 'No speech heard. Tap the mic and try again.',
        'audio-capture': 'No microphone was found.',
        'network': 'Speech recognition needs an internet connection.'
      };
      if (event.error !== 'aborted') this.error.set(messages[event.error] ?? 'Voice input stopped unexpectedly.');
      this.cleanup();
    });

    rec.onend = () => this.zone.run(() => {
      if (this.recognition === rec) this.cleanup();
    });

    this.recognition = rec;
    this.handlers = handlers;
    this.error.set(null);
    this.interim.set('');
    this.activeId.set(id);
    try {
      rec.start();
    } catch {
      this.error.set('Could not start voice input.');
      this.cleanup();
      return;
    }
    this.timer = setTimeout(() => this.stop(), MAX_SESSION_MS);
  }

  stop(): void {
    // stop() lets the last phrase finalise; onend then cleans up.
    this.recognition?.stop();
  }

  /** Closes the microphone immediately and discards anything not yet finalised. */
  cancel(): void {
    const rec = this.recognition;
    this.cleanup();
    rec?.abort();
  }

  toggle(id: string, handlers: DictationHandlers): void {
    if (this.activeId() === id) this.stop();
    else this.start(id, handlers);
  }

  ngOnDestroy(): void {
    this.cancel();
  }

  private cleanup(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.recognition = null;
    this.handlers = null;
    this.activeId.set(null);
    this.interim.set('');
  }
}
