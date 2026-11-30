import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IconComponent } from '../icon/icon.component';
import { Router } from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { SecurityService } from '../../services/security.service';
import { RegisterData } from '../../models/user.model';

@Component({
  selector: 'app-register',
  standalone: true,
  imports: [FormsModule, IconComponent],
  templateUrl: './register.component.html',
  styleUrl: './login.component.css'
})
export class RegisterComponent {
  private authService = inject(AuthService);
  private security = inject(SecurityService);
  private router = inject(Router);

  protected email = signal('');
  protected username = signal('');
  protected firstName = signal('');
  protected lastName = signal('');
  protected password = signal('');
  protected confirmPassword = signal('');

  protected isSubmitting = signal(false);
  protected showValidationErrors = signal(false);
  protected showPassword = signal(false);
  protected showConfirmPassword = signal(false);
  protected serverError = signal<string | null>(null);
  protected shake = signal(false);

  /** Live password strength for the animated meter. */
  protected strength = computed(() => this.security.passwordStrength(this.password()));
  /** Number of meter segments lit (at least one once the user starts typing). */
  protected litSegments = computed(() => (this.password() ? Math.max(1, this.strength().score) : 0));
  protected readonly segments = [0, 1, 2, 3];

  protected isValidEmail(email: string): boolean {
    return this.security.isValidEmail(email.trim().toLowerCase());
  }

  protected get isValid(): boolean {
    return this.validationErrors.length === 0;
  }

  protected get validationErrors(): string[] {
    const errors: string[] = [];
    if (!this.email().trim()) errors.push('Email is required');
    else if (!this.isValidEmail(this.email())) errors.push('Please enter a valid email address');

    const username = this.username().trim();
    if (!username) errors.push('Username is required');
    else if (!/^[\p{L}\p{N}_.-]{3,30}$/u.test(username)) {
      errors.push('Username must be 3–30 letters, numbers, dots, dashes or underscores');
    }

    if (!this.firstName().trim()) errors.push('First name is required');
    if (!this.lastName().trim()) errors.push('Last name is required');

    if (!this.password()) errors.push('Password is required');
    else if (this.strength().score < 3) errors.push(`Password is too weak: ${this.strength().issues.join(', ').toLowerCase()}`);
    else if (this.password().length > 128) errors.push('Password must be at most 128 characters');

    if (!this.confirmPassword()) errors.push('Please confirm your password');
    else if (this.password() !== this.confirmPassword()) errors.push('Passwords do not match');
    return errors;
  }

  async onSubmit(): Promise<void> {
    if (!this.isValid) {
      this.showValidationErrors.set(true);
      this.triggerShake();
      return;
    }
    this.isSubmitting.set(true);
    this.showValidationErrors.set(false);
    this.serverError.set(null);

    const data: RegisterData = {
      email: this.email().trim(),
      username: this.username().trim(),
      firstName: this.firstName().trim(),
      lastName: this.lastName().trim(),
      password: this.password(),
      confirmPassword: this.confirmPassword()
    };
    const success = await this.authService.register(data);
    if (!success) {
      // Previously registration errors (e.g. duplicate email) were swallowed silently.
      this.serverError.set(this.authService.error() ?? 'Registration failed.');
      this.triggerShake();
    }
    this.isSubmitting.set(false);
  }

  onLoginClick(): void {
    this.router.navigate(['/login']);
  }

  togglePasswordVisibility(): void {
    this.showPassword.update(show => !show);
  }

  toggleConfirmPasswordVisibility(): void {
    this.showConfirmPassword.update(show => !show);
  }

  private triggerShake(): void {
    this.shake.set(false);
    setTimeout(() => this.shake.set(true));
  }
}
