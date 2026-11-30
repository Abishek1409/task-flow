import { Component, effect, inject } from '@angular/core';
import { RouterOutlet, RouterLink, RouterLinkActive } from '@angular/router';
import { AuthService } from './services/auth.service';
import { ToastService } from './services/toast.service';
import { ReminderService } from './services/reminder.service';
import { SpeechService } from './services/speech.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  protected authService = inject(AuthService);
  protected toastService = inject(ToastService);
  // Injected so reminders start as soon as the app boots.
  private reminders = inject(ReminderService);
  private speech = inject(SpeechService);

  constructor() {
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
    this.authService.logout();
  }
}
