import { Injectable, NgZone, OnDestroy, inject, signal } from '@angular/core';
import { ApiError, ApiService } from './api.service';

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
  /** Called with each finished phrase. */
  onFinal: (text: string) => void;
}

export type VoicePhase = 'listening' | 'recording' | 'transcribing';

export const VOICE_LANGUAGES = [
  { code: 'en-IN', label: 'English (India)' },
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'ta-IN', label: 'தமிழ் (Tamil)' },
  { code: 'hi-IN', label: 'हिन्दी (Hindi)' },
  { code: 'te-IN', label: 'తెలుగు (Telugu)' },
  { code: 'ml-IN', label: 'മലയാളം (Malayalam)' },
  { code: 'kn-IN', label: 'ಕನ್ನಡ (Kannada)' }
];

const MAX_SESSION_MS = 60_000;          // live mode: hard stop
const MAX_RECORDING_MS = 4 * 60_000;    // whisper mode: stays under the 4 MB upload limit
const SILENCE_STOP_MS = 2000;           // whisper mode: stop after this much silence once speech was heard
const SPEECH_LEVEL = 0.06;              // RMS level counted as speech
const MAX_TRANSCRIPT_CHARS = 1000;

/**
 * Speech to text with two engines:
 *
 * - **whisper** (accurate, the default when the server has it): records with the browser's
 *   noise suppression and echo cancellation, then sends the clip once to /api/transcribe, which
 *   runs OpenAI's Whisper model via Groq. Like push-to-talk apps such as Handy, it transcribes the
 *   whole utterance at once, which is far more accurate than word-by-word recognition.
 * - **browser** (live): the Web Speech API. In Chrome and Edge the browser vendor's cloud does the
 *   recognition. Fixed here: Android Chrome repeats phrases in continuous mode, so on Android we
 *   recognise one phrase at a time and restart.
 *
 * The microphone opens only after a tap, for one field at a time, and is released immediately
 * when recording stops, the field disappears, or the dialog closes.
 */
@Injectable({ providedIn: 'root' })
export class SpeechService implements OnDestroy {
  private zone = inject(NgZone);
  private api = inject(ApiService);

  // ---- public state for the UI ----
  readonly activeId = signal<string | null>(null);
  readonly phase = signal<VoicePhase | null>(null);
  readonly interim = signal('');
  readonly level = signal(0);
  readonly elapsed = signal(0);
  readonly error = signal<string | null>(null);
  readonly lang = signal(this.defaultLang());
  readonly engine = signal<'whisper' | 'browser'>('whisper');
  /** Server answer to "is Whisper configured?"; null until checked. */
  readonly whisperAvailable = signal<boolean | null>(null);

  readonly browserSupported = typeof window !== 'undefined' &&
    !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  readonly recorderSupported = typeof window !== 'undefined' &&
    typeof (window as any).MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

  get supported(): boolean {
    return this.browserSupported || this.recorderSupported;
  }

  private handlers: DictationHandlers | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private tick: ReturnType<typeof setInterval> | null = null;
  private startedAt = 0;

  // live mode
  private recognition: SpeechRecognitionLike | null = null;
  private keepListening = false;
  private emitted = new Set<number>();
  private lastFinal = '';

  // whisper mode
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private audioCtx: AudioContext | null = null;
  private meterFrame = 0;
  private heardSpeech = false;
  private silentSince = 0;
  private discard = false;

  /** Apply the user's saved voice preferences. */
  configure(lang: string | undefined, engine: 'whisper' | 'browser' | undefined): void {
    if (lang && /^[a-z]{2,3}(-[A-Z]{2})?$/.test(lang)) this.lang.set(lang);
    if (engine) this.engine.set(engine);
  }

  async checkWhisper(): Promise<boolean> {
    if (this.whisperAvailable() !== null) return this.whisperAvailable()!;
    try {
      const { available } = await this.api.get<{ available: boolean }>('transcribe');
      this.whisperAvailable.set(available);
    } catch {
      this.whisperAvailable.set(false);
    }
    return this.whisperAvailable()!;
  }

  /** Which engine a tap will use right now. */
  effectiveEngine(): 'whisper' | 'browser' {
    const wantWhisper = this.engine() === 'whisper' && this.whisperAvailable() !== false && this.recorderSupported;
    return wantWhisper || !this.browserSupported ? 'whisper' : 'browser';
  }

  async toggle(id: string, handlers: DictationHandlers): Promise<void> {
    if (this.activeId() === id) {
      this.stop();
      return;
    }
    this.cancel();
    this.error.set(null);
    if (!this.supported) {
      this.error.set('Voice input is not supported in this browser.');
      return;
    }
    this.handlers = handlers;
    this.activeId.set(id);
    if (this.engine() === 'whisper' && this.whisperAvailable() === null) await this.checkWhisper();
    if (this.activeId() !== id) return; // cancelled while checking
    if (this.effectiveEngine() === 'whisper') await this.startRecording(id);
    else this.startLive();
  }

  /** Finish: live mode keeps what was heard; whisper mode uploads the clip. */
  stop(): void {
    if (this.recorder && this.recorder.state === 'recording') {
      this.recorder.stop();
    } else if (this.recognition) {
      this.keepListening = false;
      this.recognition.stop();
    }
  }

  /** Close the microphone now and drop anything not yet finished. */
  cancel(): void {
    this.discard = true;
    this.keepListening = false;
    const rec = this.recognition;
    this.recognition = null;
    rec?.abort();
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    this.releaseMic();
    this.reset();
  }

  ngOnDestroy(): void {
    this.cancel();
  }

  // ---------- Whisper mode ----------

  private async startRecording(id: string): Promise<void> {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
      });
    } catch (e: any) {
      this.fail(e?.name === 'NotAllowedError'
        ? 'Microphone access was blocked. Allow it in your browser settings to use voice input.'
        : 'No microphone was found.');
      return;
    }
    if (this.activeId() !== id) {
      this.releaseMic();
      return;
    }

    const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
      .find(t => (window as any).MediaRecorder.isTypeSupported?.(t)) ?? '';
    this.recorder = new MediaRecorder(this.stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 64_000 });
    this.chunks = [];
    this.discard = false;
    this.heardSpeech = false;
    this.silentSince = 0;
    this.recorder.ondataavailable = e => e.data.size && this.chunks.push(e.data);
    this.recorder.onstop = () => this.zone.run(() => this.onRecordingStopped());
    this.recorder.start(250);
    this.phase.set('recording');
    this.startClock(MAX_RECORDING_MS);
    this.startMeter();
  }

  private async onRecordingStopped(): Promise<void> {
    const type = (this.recorder?.mimeType || 'audio/webm').split(';')[0];
    const blob = new Blob(this.chunks, { type });
    const heard = this.heardSpeech;
    const handlers = this.handlers;
    this.recorder = null;
    this.chunks = [];
    this.releaseMic();
    if (this.discard) return;
    if (!heard || blob.size < 1000) {
      // Whisper invents words ("Thank you.") on silence, so silence is never sent.
      this.fail("Didn't hear anything. Tap the mic and speak a little closer.");
      return;
    }
    this.phase.set('transcribing');
    this.stopClock();
    try {
      const lang = this.lang().split('-')[0];
      const { text } = await this.api.request<{ text: string }>('POST', `transcribe?lang=${encodeURIComponent(lang)}`, blob);
      if (this.discard) return;
      const clean = (text ?? '').slice(0, MAX_TRANSCRIPT_CHARS).trim();
      if (clean) handlers?.onFinal(clean);
      else this.error.set("Couldn't make out any words. Try again.");
    } catch (e) {
      if (e instanceof ApiError && e.status === 503) {
        // Server has no key: remember and fall back to live mode next time.
        this.whisperAvailable.set(false);
        this.error.set('Accurate voice mode is not set up yet, so live mode will be used. Tap the mic again.');
      } else {
        this.error.set(e instanceof Error ? e.message : 'Could not transcribe the recording.');
      }
    } finally {
      if (!this.discard) this.reset();
    }
  }

  private startMeter(): void {
    if (!this.stream) return;
    try {
      this.audioCtx = new AudioContext();
      const source = this.audioCtx.createMediaStreamSource(this.stream);
      const analyser = this.audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      const data = new Float32Array(analyser.fftSize);
      this.zone.runOutsideAngular(() => {
        const loop = () => {
          analyser.getFloatTimeDomainData(data);
          let sum = 0;
          for (const v of data) sum += v * v;
          const rms = Math.sqrt(sum / data.length);
          const now = performance.now();
          if (rms > SPEECH_LEVEL) {
            this.heardSpeech = true;
            this.silentSince = 0;
          } else if (this.heardSpeech) {
            this.silentSince ||= now;
            if (now - this.silentSince > SILENCE_STOP_MS) {
              this.zone.run(() => this.stop());
              return;
            }
          }
          this.level.set(Math.min(1, rms * 6));
          this.meterFrame = requestAnimationFrame(loop);
        };
        this.meterFrame = requestAnimationFrame(loop);
      });
    } catch {
      // No Web Audio: record anyway and assume speech so the clip is still sent.
      this.heardSpeech = true;
    }
  }

  private releaseMic(): void {
    cancelAnimationFrame(this.meterFrame);
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null;
    void this.audioCtx?.close().catch(() => undefined);
    this.audioCtx = null;
    this.level.set(0);
  }

  // ---------- Live (browser) mode ----------

  private startLive(): void {
    const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    // Android Chrome duplicates text in continuous mode: there we take one phrase per session
    // and restart, which gives clean, non-repeating results.
    const android = /Android/i.test(navigator.userAgent);
    this.keepListening = true;
    this.discard = false;
    this.lastFinal = '';

    const begin = () => {
      const rec: SpeechRecognitionLike = new Ctor();
      rec.lang = this.lang();
      rec.continuous = !android;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      this.emitted = new Set();

      rec.onresult = (event: any) => this.zone.run(() => {
        if (this.recognition !== rec) return;
        let interim = '';
        for (let i = 0; i < event.results.length; i++) {
          const result = event.results[i];
          const text = String(result[0]?.transcript ?? '').trim();
          if (!result.isFinal) {
            if (i >= event.resultIndex) interim += ' ' + text;
            continue;
          }
          if (this.emitted.has(i)) continue;
          this.emitted.add(i);
          if (!text || text.toLowerCase() === this.lastFinal.toLowerCase()) continue; // repeated phrase
          this.lastFinal = text;
          this.handlers?.onFinal(text.slice(0, MAX_TRANSCRIPT_CHARS));
        }
        this.interim.set(interim.trim());
      });

      rec.onerror = (event: any) => this.zone.run(() => {
        if (this.recognition !== rec) return;
        if (event.error === 'no-speech' && this.keepListening && android) return; // onend restarts
        const messages: Record<string, string> = {
          'not-allowed': 'Microphone access was blocked. Allow it in your browser settings to use voice input.',
          'service-not-allowed': 'Speech recognition is turned off in this browser.',
          'no-speech': "Didn't hear anything. Tap the mic and try again.",
          'audio-capture': 'No microphone was found.',
          network: 'Live voice input needs an internet connection.',
          'language-not-supported': 'This language is not supported for live voice input. Pick another in Profile → Voice.'
        };
        if (event.error !== 'aborted') this.error.set(messages[event.error] ?? 'Voice input stopped unexpectedly.');
        this.keepListening = false;
      });

      rec.onend = () => this.zone.run(() => {
        if (this.recognition !== rec) return;
        if (this.keepListening && Date.now() - this.startedAt < MAX_SESSION_MS) {
          try {
            begin();
            return;
          } catch {
            /* fall through to reset */
          }
        }
        this.recognition = null;
        this.reset();
      });

      this.recognition = rec;
      rec.start();
    };

    try {
      this.startClock(MAX_SESSION_MS);
      this.phase.set('listening');
      begin();
    } catch {
      this.fail('Could not start voice input.');
    }
  }

  // ---------- Shared ----------

  private startClock(maxMs: number): void {
    this.startedAt = Date.now();
    this.elapsed.set(0);
    this.tick = setInterval(() => this.elapsed.set(Math.floor((Date.now() - this.startedAt) / 1000)), 500);
    this.timer = setTimeout(() => this.stop(), maxMs);
  }

  private stopClock(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.tick) clearInterval(this.tick);
    this.timer = this.tick = null;
  }

  private fail(message: string): void {
    this.error.set(message);
    this.releaseMic();
    this.reset();
  }

  private reset(): void {
    this.stopClock();
    this.handlers = null;
    this.activeId.set(null);
    this.phase.set(null);
    this.interim.set('');
    this.elapsed.set(0);
  }

  private defaultLang(): string {
    const nav = typeof navigator !== 'undefined' ? navigator.language || 'en-IN' : 'en-IN';
    return /^en(-|$)/.test(nav) ? 'en-IN' : nav;
  }
}
