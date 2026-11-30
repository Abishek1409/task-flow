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
      <button type="button" class="mic" [class.listening]="listening()" (click)="toggle()"
        [attr.aria-pressed]="listening()"
        [attr.aria-label]="listening() ? 'Stop dictating ' + label : 'Dictate ' + label"
        [title]="listening() ? 'Stop recording' : 'Speak to type (' + speech.lang() + ')'">
        @if (listening()) {
          <span class="wave" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
        } @else {
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <path fill="currentColor" d="M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z"/>
          </svg>
        }
      </button>
      @if (listening()) {
        <div class="preview" role="status" aria-live="polite" animate.enter="tf-enter" animate.leave="tf-leave">
          <span class="dot"></span>
          {{ speech.interim() || 'Listening… speak now' }}
        </div>
      }
    }
  `,
  styles: [`
    :host { position: relative; display: inline-flex; }
    .mic {
      width: 34px; height: 34px; padding: 0; border-radius: 50%;
      display: inline-flex; align-items: center; justify-content: center;
      background: #f1f5f9; color: #475569; border: 1px solid #e2e8f0;
      transition: background var(--dur-fast) ease, color var(--dur-fast) ease, transform var(--dur-fast) ease;
    }
    .mic:hover { background: #ffedd5; color: #ff6b00; transform: scale(1.06); }
    .mic.listening { background: #ff6b00; color: #fff; border-color: #ff6b00; animation: mic-pulse 1.4s ease-out infinite; }
    @keyframes mic-pulse { 0% { box-shadow: 0 0 0 0 rgba(255, 107, 0, 0.55); } 100% { box-shadow: 0 0 0 12px rgba(255, 107, 0, 0); } }
    .wave { display: inline-flex; gap: 2px; align-items: center; height: 14px; }
    .wave i { display: block; width: 3px; height: 100%; background: currentColor; border-radius: 2px; animation: wave 0.9s ease-in-out infinite; }
    .wave i:nth-child(2) { animation-delay: 0.15s; }
    .wave i:nth-child(3) { animation-delay: 0.3s; }
    .wave i:nth-child(4) { animation-delay: 0.45s; }
    @keyframes wave { 0%, 100% { transform: scaleY(0.3); } 50% { transform: scaleY(1); } }
    .preview {
      position: absolute; right: 0; top: calc(100% + 6px); z-index: 20;
      width: max-content; max-width: 280px; padding: 6px 10px; border-radius: 8px;
      background: #1e293b; color: #fff; font-size: 0.8rem; line-height: 1.3; font-style: italic;
      box-shadow: 0 8px 20px rgba(0, 0, 0, 0.25);
    }
    .dot { display: inline-block; width: 7px; height: 7px; margin-right: 6px; border-radius: 50%; background: #ef4444; animation: blink 1s steps(2) infinite; }
    @keyframes blink { 50% { opacity: 0.2; } }
  `]
})
export class VoiceInputComponent implements OnDestroy {
  protected speech = inject(SpeechService);
  private static nextId = 0;
  private readonly id = `voice-${VoiceInputComponent.nextId++}`;

  /** Human name of the target field, used in the accessible label. */
  @Input() label = 'text';
  @Output() transcript = new EventEmitter<string>();

  protected listening = computed(() => this.speech.activeId() === this.id);

  toggle(): void {
    this.speech.toggle(this.id, { onFinal: text => text && this.transcript.emit(text) });
  }

  ngOnDestroy(): void {
    // Closing the dialog mid-recording must also close the microphone.
    if (this.listening()) this.speech.cancel();
  }
}
