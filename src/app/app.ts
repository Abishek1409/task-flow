import { Component, HostListener, effect, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { IconComponent } from './components/icon/icon.component';
import { SidebarComponent } from './components/sidebar/sidebar.component';
import { CommandPaletteComponent } from './components/command-palette/command-palette.component';
import { TrashComponent } from './components/trash/trash.component';
import { AuthService } from './services/auth.service';
import { ToastService } from './services/toast.service';
import { ReminderService } from './services/reminder.service';
import { SpeechService } from './services/speech.service';
import { UiService } from './services/ui.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, IconComponent, SidebarComponent, CommandPaletteComponent, TrashComponent],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  protected authService = inject(AuthService);
  protected toastService = inject(ToastService);
  protected ui = inject(UiService);
  // Injected so reminders start as soon as the app boots.
  private reminders = inject(ReminderService);
  private speech = inject(SpeechService);

  constructor() {
    // Apply the signed in user's voice language and engine.
    effect(() => {
      const prefs = this.authService.user()?.preferences;
      if (prefs) this.speech.configure(prefs.voiceLanguage, prefs.voiceEngine);
    });

    // Surface microphone or recognition problems from any voice field as a toast.
    effect(() => {
      const message = this.speech.error();
      if (message) {
        this.toastService.show(message, 'warning', { duration: 6000 });
        this.speech.error.set(null);
      }
    });
  }

  /** Global shortcuts: Ctrl or Cmd K opens search, Ctrl or Cmd backslash toggles the sidebar. */
  @HostListener('document:keydown', ['$event'])
  protected onKey(e: KeyboardEvent): void {
    if (!this.authService.isAuthenticated()) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      this.ui.paletteOpen.update(v => !v);
    } else if (mod && e.key === '\\') {
      e.preventDefault();
      this.ui.toggleSidebar();
    } else if (e.key === 'Escape' && this.ui.drawerOpen()) {
      this.ui.drawerOpen.set(false);
    }
  }
}
