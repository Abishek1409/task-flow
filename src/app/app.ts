import { Component, effect, inject } from '@angular/core';
import { RouterOutlet, RouterLink, RouterLinkActive } from '@angular/router';
import { IconComponent } from './components/icon/icon.component';
import { TaskService } from './services/task.service';
import { AuthService } from './services/auth.service';
import { ToastService } from './services/toast.service';
import { ReminderService } from './services/reminder.service';
import { SpeechService } from './services/speech.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, IconComponent],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  protected authService = inject(AuthService);
  protected toastService = inject(ToastService);
  protected sync = inject(TaskService).syncState;
  // Injected so reminders start as soon as the app boots.
  private reminders = inject(ReminderService);
  private speech = inject(SpeechService);

  constructor() {
    // Apply the signed-in user's voice language and engine.
    effect(() => {
      const prefs = this.authService.user()?.preferences;
      if (prefs) this.speech.configure(prefs.voiceLanguage, prefs.voiceEngine);
    });

    // Surface microphone / recognition problems from any voice field as a toast.
    effect(() => {
      const message = this.speech.error();
      if (message) {
        this.toastService.show(message, 'warning', { duration: 6000 });
        this.speech.error.set(null);
      }
    });
  }

  protected onLogout(): void {
    void this.authService.logout();
  }

  protected syncLabel(): string {
    return { idle: '', loading: 'Loading…', saving: 'Saving…', saved: 'Saved', offline: 'Offline: will save when back online', error: 'Not saved: retrying' }[this.sync()];
  }
}
