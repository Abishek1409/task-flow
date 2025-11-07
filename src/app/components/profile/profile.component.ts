import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { User, UserPreferences } from '../../models/user.model';

@Component({
  selector: 'app-profile',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './profile.component.html',
  styleUrl: './profile.component.css'
})
export class ProfileComponent {
  private authService = inject(AuthService);
  private router = inject(Router);

  // Form data
  protected firstName = signal('');
  protected lastName = signal('');
  protected username = signal('');
  protected email = signal('');
  protected avatar = signal('');

  // Preferences
  protected theme = signal<'light' | 'dark' | 'auto'>('auto');
  protected emailNotifications = signal(true);
  protected pushNotifications = signal(true);
  protected reminderNotifications = signal(true);
  protected defaultView = signal<'all' | 'today' | 'week' | 'overdue'>('all');
  protected defaultPriority = signal<'low' | 'medium' | 'high'>('medium');

  // Form state
  protected isEditing = signal(false);
  protected isSaving = signal(false);
  protected showSuccessMessage = signal(false);

  // Computed properties
  protected get currentUser(): User | null {
    return this.authService.getCurrentUser();
  }

  protected get fullName(): string {
    const user = this.currentUser;
    if (!user) return '';
    return `${user.firstName} ${user.lastName}`;
  }

  protected get memberSince(): string {
    const user = this.currentUser;
    if (!user) return '';
    return user.createdAt.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  }

  protected get lastLogin(): string {
    const user = this.currentUser;
    if (!user) return '';
    return user.lastLoginAt.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  // Lifecycle
  ngOnInit(): void {
    this.loadUserData();
  }

  // Load user data into form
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

    // Load preferences
    this.theme.set(user.preferences.theme);
    this.emailNotifications.set(user.preferences.notifications.email);
    this.pushNotifications.set(user.preferences.notifications.push);
    this.reminderNotifications.set(user.preferences.notifications.reminders);
    this.defaultView.set(user.preferences.defaultView);
    this.defaultPriority.set(user.preferences.defaultPriority);
  }

  // Toggle edit mode
  toggleEdit(): void {
    this.isEditing.update(edit => !edit);
    if (!this.isEditing()) {
      this.loadUserData(); // Reset form data
    }
  }

  // Save profile changes
  async saveProfile(): Promise<void> {
    if (!this.isValid) return;

    this.isSaving.set(true);

    try {
      const updates: Partial<User> = {
        firstName: this.firstName().trim(),
        lastName: this.lastName().trim(),
        username: this.username().trim(),
        email: this.email().trim(),
        avatar: this.avatar().trim() || undefined
      };

      const success = await this.authService.updateProfile(updates);
      
      if (success) {
        this.showSuccessMessage.set(true);
        this.isEditing.set(false);
        
        // Hide success message after 3 seconds
        setTimeout(() => {
          this.showSuccessMessage.set(false);
        }, 3000);
      }
    } catch (error) {
      console.error('Error saving profile:', error);
    } finally {
      this.isSaving.set(false);
    }
  }

  // Save preferences
  async savePreferences(): Promise<void> {
    this.isSaving.set(true);

    try {
      const preferences: Partial<UserPreferences> = {
        theme: this.theme(),
        notifications: {
          email: this.emailNotifications(),
          push: this.pushNotifications(),
          reminders: this.reminderNotifications()
        },
        defaultView: this.defaultView(),
        defaultPriority: this.defaultPriority()
      };

      const success = await this.authService.updatePreferences(preferences);
      
      if (success) {
        this.showSuccessMessage.set(true);
        
        // Hide success message after 3 seconds
        setTimeout(() => {
          this.showSuccessMessage.set(false);
        }, 3000);
      }
    } catch (error) {
      console.error('Error saving preferences:', error);
    } finally {
      this.isSaving.set(false);
    }
  }

  // Validation
  protected get isValid(): boolean {
    return this.firstName().trim().length > 0 && 
           this.lastName().trim().length > 0 && 
           this.username().trim().length > 0 && 
           this.email().trim().length > 0;
  }

  // Navigation
  onBackToDashboard(): void {
    this.router.navigate(['/dashboard']);
  }

  onLogout(): void {
    this.authService.logout();
  }

  // Avatar generation
  generateNewAvatar(): void {
    const user = this.currentUser;
    if (user) {
      const colors = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899'];
      const color = colors[Math.floor(Math.random() * colors.length)];
      const initials = `${this.firstName().charAt(0)}${this.lastName().charAt(0)}`.toUpperCase();
      
      const newAvatar = `data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><rect width="40" height="40" fill="${color}"/><text x="20" y="25" font-family="Arial" font-size="16" fill="white" text-anchor="middle">${initials}</text></svg>`;
      
      this.avatar.set(newAvatar);
    }
  }
}
