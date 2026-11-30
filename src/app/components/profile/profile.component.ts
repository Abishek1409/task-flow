import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { SecurityService } from '../../services/security.service';
import { ToastService } from '../../services/toast.service';
import { ReminderService } from '../../services/reminder.service';
import { TaskService } from '../../services/task.service';
import { User, UserPreferences } from '../../models/user.model';
import { CountUpDirective } from '../../directives/count-up.directive';
import { IconComponent } from '../icon/icon.component';
import { SpeechService, VOICE_LANGUAGES } from '../../services/speech.service';

@Component({
  selector: 'app-profile',
  standalone: true,
  imports: [FormsModule, CountUpDirective, IconComponent],
  templateUrl: './profile.component.html',
  styleUrl: './profile.component.css'
})
export class ProfileComponent implements OnInit {
  private authService = inject(AuthService);
  private security = inject(SecurityService);
  private toast = inject(ToastService);
  private reminders = inject(ReminderService);
  private router = inject(Router);
  protected taskStats = inject(TaskService).taskStats;
  protected speech = inject(SpeechService);
  protected readonly voiceLanguages = VOICE_LANGUAGES;
  protected isDemo = inject(AuthService).isDemo;

  protected firstName = signal('');
  protected lastName = signal('');
  protected username = signal('');
  protected email = signal('');
  protected avatar = signal('');

  protected theme = signal<'light' | 'dark' | 'auto'>('dark');
  protected emailNotifications = signal(true);
  protected pushNotifications = signal(false);
  protected reminderNotifications = signal(true);
  protected defaultView = signal<'all' | 'today' | 'week' | 'overdue'>('all');
  protected defaultPriority = signal<'low' | 'medium' | 'high'>('medium');
  protected voiceLanguage = signal('en-IN');
  protected voiceEngine = signal<'whisper' | 'browser'>('whisper');

  protected isEditing = signal(false);
  protected isSaving = signal(false);
  protected showSuccessMessage = signal(false);
  protected profileError = signal<string | null>(null);

  // Change password
  protected currentPassword = signal('');
  protected newPassword = signal('');
  protected confirmNewPassword = signal('');
  protected passwordError = signal<string | null>(null);
  protected passwordStrength = computed(() => this.security.passwordStrength(this.newPassword()));
  protected litSegments = computed(() => (this.newPassword() ? Math.max(1, this.passwordStrength().score) : 0));
  protected readonly segments = [0, 1, 2, 3];

  // Delete account
  protected showDeleteDialog = signal(false);
  protected deletePassword = signal('');
  protected deleteConfirmText = signal('');
  protected deleteError = signal<string | null>(null);

  protected get currentUser(): User | null {
    return this.authService.getCurrentUser();
  }

  protected get fullName(): string {
    const user = this.currentUser;
    return user ? `${user.firstName} ${user.lastName}` : '';
  }

  protected get memberSince(): string {
    return this.currentUser?.createdAt.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) ?? '';
  }

  protected get lastLogin(): string {
    return this.currentUser?.lastLoginAt.toLocaleString('en-US', {
      year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit'
    }) ?? '';
  }

  ngOnInit(): void {
    this.loadUserData();
  }

  private loadUserData(): void {
    const user = this.currentUser;
    if (!user) {
      this.router.navigate(['/login']);
      return;
    }
    this.firstName.set(user.firstName);
    this.lastName.set(user.lastName);
    this.username.set(user.username);
    this.email.set(user.email);
    this.avatar.set(user.avatar || '');
    this.theme.set(user.preferences.theme);
    this.emailNotifications.set(user.preferences.notifications.email);
    this.pushNotifications.set(user.preferences.notifications.push);
    this.reminderNotifications.set(user.preferences.notifications.reminders);
    this.defaultView.set(user.preferences.defaultView);
    this.defaultPriority.set(user.preferences.defaultPriority);
    this.voiceLanguage.set(user.preferences.voiceLanguage ?? 'en-IN');
    this.voiceEngine.set(user.preferences.voiceEngine ?? 'whisper');
    void this.speech.checkWhisper();
  }

  toggleEdit(): void {
    this.isEditing.update(edit => !edit);
    this.profileError.set(null);
    if (!this.isEditing()) this.loadUserData();
  }

  async saveProfile(): Promise<void> {
    if (!this.isValid) return;
    this.isSaving.set(true);
    this.profileError.set(null);
    const success = await this.authService.updateProfile({
      firstName: this.firstName(),
      lastName: this.lastName(),
      username: this.username(),
      email: this.email(),
      avatar: this.avatar() || undefined
    });
    this.isSaving.set(false);
    if (success) {
      this.isEditing.set(false);
      this.flashSuccess();
    } else {
      this.profileError.set(this.authService.error() ?? 'Profile update failed.');
    }
  }

  async savePreferences(): Promise<void> {
    this.isSaving.set(true);
    const preferences: Partial<UserPreferences> = {
      theme: this.theme(),
      notifications: {
        email: this.emailNotifications(),
        push: this.pushNotifications(),
        reminders: this.reminderNotifications()
      },
      defaultView: this.defaultView(),
      defaultPriority: this.defaultPriority(),
      voiceLanguage: this.voiceLanguage(),
      voiceEngine: this.voiceEngine()
    };
    const success = await this.authService.updatePreferences(preferences);
    this.isSaving.set(false);
    if (success) this.flashSuccess();
  }

  /** Browser notifications need explicit permission, requested from this click. */
  async onPushToggle(enabled: boolean): Promise<void> {
    this.pushNotifications.set(enabled);
    if (!enabled) return;
    const permission = await this.reminders.requestPermission();
    if (permission !== 'granted') {
      this.pushNotifications.set(false);
      this.toast.show('Browser notifications are blocked. You will still get in-app reminders.', 'warning');
    }
  }

  async changePassword(): Promise<void> {
    this.passwordError.set(null);
    if (this.newPassword() !== this.confirmNewPassword()) {
      this.passwordError.set('New passwords do not match.');
      return;
    }
    this.isSaving.set(true);
    try {
      await this.authService.changePassword(this.currentPassword(), this.newPassword());
      this.currentPassword.set('');
      this.newPassword.set('');
      this.confirmNewPassword.set('');
      this.toast.success('Password changed. Your other devices were signed out.');
    } catch (e) {
      this.passwordError.set(e instanceof Error ? e.message : 'Could not change password.');
    } finally {
      this.isSaving.set(false);
    }
  }

  openDeleteDialog(): void {
    this.deletePassword.set('');
    this.deleteConfirmText.set('');
    this.deleteError.set(null);
    this.showDeleteDialog.set(true);
  }

  async confirmDelete(): Promise<void> {
    if (this.deleteConfirmText() !== 'DELETE') {
      this.deleteError.set('Type DELETE to confirm.');
      return;
    }
    this.isSaving.set(true);
    try {
      await this.authService.deleteAccount(this.deletePassword());
      this.showDeleteDialog.set(false);
    } catch (e) {
      this.deleteError.set(e instanceof Error ? e.message : 'Could not delete account.');
    } finally {
      this.isSaving.set(false);
    }
  }

  protected get isValid(): boolean {
    return !!(this.firstName().trim() && this.lastName().trim() && this.username().trim() && this.email().trim());
  }

  onBackToDashboard(): void {
    this.router.navigate(['/dashboard']);
  }

  onLogout(): void {
    this.authService.logout();
  }

  generateNewAvatar(): void {
    const colors = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899', '#ff6b00'];
    const color = colors[Math.floor(Math.random() * colors.length)];
    this.avatar.set(this.security.buildAvatar(`${this.firstName().charAt(0)}${this.lastName().charAt(0)}`, color));
  }

  private flashSuccess(): void {
    this.showSuccessMessage.set(true);
    setTimeout(() => this.showSuccessMessage.set(false), 3000);
  }
}
