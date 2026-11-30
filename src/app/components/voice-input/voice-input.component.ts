import { Component, EventEmitter, Input, OnDestroy, Output, computed, inject } from '@angular/core';
import { SpeechService } from '../../services/speech.service';

/**
 * Mic button that turns speech into text. Emits each finished phrase via `transcript`;
 * the parent decides how to insert it (append to a field, add a checklist item, …).
 */
@Component({
  selector: 'app-voice-input',
  standalone: true,
  template: `
    @if (speech.supported) {
      <button type="button" class="mic" [class.active]="active()" [class.busy]="transcribing()"
        (click)="toggle()" [disabled]="transcribing()"
        [attr.aria-pressed]="active()"
        [attr.aria-label]="active() ? 'Stop and insert ' + label : 'Dictate ' + label"
        [title]="active() ? 'Tap to finish' : 'Tap and speak'">
        @if (transcribing()) {
          <span class="spinner" aria-hidden="true"></span>
        } @else if (active()) {
          <span class="bars" aria-hidden="true">
            @for (b of bars; track b) {
              <i [style.transform]="'scaleY(' + barScale(b) + ')'"></i>
            }
          </span>
        } @else {
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path fill="currentColor" d="M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z"/>
          </svg>
        }
      </button>
      @if (active() || transcribing()) {
        <div class="bubble" role="status" aria-live="polite" animate.enter="tf-enter" animate.leave="tf-leave">
          @if (transcribing()) {
            Transcribing…
          } @else if (speech.phase() === 'recording') {
            <span class="dot"></span>{{ clock() }} · speak, then tap to finish
          } @else {
            <span class="dot"></span>{{ speech.interim() || 'Listening… speak now' }}
          }
        </div>
      }
    }
  `,
  styles: [`
    :host { position: relative; display: inline-flex; }
    .mic {
      width: 44px; height: 44px; padding: 0; border-radius: 50%;
      display: inline-flex; align-items: center; justify-content: center;
      background: var(--surface-2); color: var(--ink-2); border: 1px solid var(--line);
      transition: background var(--dur-fast) ease, color var(--dur-fast) ease, transform var(--dur-fast) ease;
    }
    .mic:hover:not(:disabled) { color: var(--accent); border-color: var(--accent); transform: translateY(-1px); }
    .mic:active:not(:disabled) { transform: scale(0.94); }
    .mic.active { background: var(--accent); color: var(--on-accent); border-color: var(--accent); animation: mic-pulse 1.4s ease-out infinite; }
    .mic.busy { background: var(--surface-2); color: var(--accent); cursor: progress; }
    @keyframes mic-pulse { 0% { box-shadow: 0 0 0 0 var(--accent-ring); } 100% { box-shadow: 0 0 0 12px transparent; } }
    .bars { display: inline-flex; gap: 3px; align-items: center; height: 18px; }
    .bars i { display: block; width: 3px; height: 100%; background: currentColor; border-radius: 2px; transition: transform 80ms linear; transform-origin: center; }
    .spinner { width: 18px; height: 18px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: tf-spin 0.8s linear infinite; }
    .bubble {
      position: absolute; right: 0; top: calc(100% + 6px); z-index: 30;
      width: max-content; max-width: min(280px, 80vw); padding: 8px 12px; border-radius: 10px;
      background: var(--ink); color: var(--bg); font-size: 0.82rem; line-height: 1.35;
      box-shadow: var(--shadow-lg);
    }
    .dot { display: inline-block; width: 7px; height: 7px; margin-right: 6px; border-radius: 50%; background: #ef4444; animation: blink 1s steps(2) infinite; }
    @keyframes blink { 50% { opacity: 0.2; } }
  `]
})
export class VoiceInputComponent implements OnDestroy {
  protected speech = inject(SpeechService);
  private static nextId = 0;
  private readonly id = `voice-${VoiceInputComponent.nextId++}`;
  protected readonly bars = [0, 1, 2, 3, 4];
  private readonly shape = [0.55, 0.85, 1, 0.8, 0.6];

  /** Human name of the target field, used in the accessible label. */
  @Input() label = 'text';
  @Output() transcript = new EventEmitter<string>();

  protected mine = computed(() => this.speech.activeId() === this.id);
  protected active = computed(() => this.mine() && this.speech.phase() !== 'transcribing');
  protected transcribing = computed(() => this.mine() && this.speech.phase() === 'transcribing');
  protected clock = computed(() => {
    const s = this.speech.elapsed();
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  });

  protected barScale(i: number): number {
    // Live mode has no level meter; show a gentle idle wave there.
    const level = this.speech.phase() === 'recording' ? this.speech.level() : 0.5;
    return Math.max(0.2, Math.min(1, level * this.shape[i] * 1.6));
  }

  toggle(): void {
    void this.speech.toggle(this.id, { onFinal: text => text && this.transcript.emit(text) });
  }

  ngOnDestroy(): void {
    // Closing the dialog mid-recording must also close the microphone.
    if (this.mine()) this.speech.cancel();
  }
}
