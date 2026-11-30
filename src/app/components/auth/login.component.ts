import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IconComponent } from '../icon/icon.component';
import { Router } from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { SecurityService } from '../../services/security.service';
import { ToastService } from '../../services/toast.service';
import { LoginCredentials } from '../../models/user.model';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [FormsModule, IconComponent],
  templateUrl: './login.component.html',
  styleUrl: './login.component.css'
})
export class LoginComponent {
  private authService = inject(AuthService);
  private security = inject(SecurityService);
  private toast = inject(ToastService);
  private router = inject(Router);

  protected email = signal('');
  protected password = signal('');
  protected rememberMe = signal(false);
  protected showPassword = signal(false);

  protected isSubmitting = signal(false);
  protected showValidationErrors = signal(false);
  protected serverError = signal<string | null>(null);
  protected shake = signal(false);
  protected capsLock = signal(false);

  protected get isValid(): boolean {
    return this.validationErrors.length === 0;
  }

  protected get validationErrors(): string[] {
    const errors: string[] = [];
    if (!this.email().trim()) errors.push('Email is required');
    else if (!this.security.isValidEmail(this.email().trim())) errors.push('Please enter a valid email address');
    if (!this.password()) errors.push('Password is required');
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

    const credentials: LoginCredentials = {
      email: this.email().trim(),
      password: this.password(),
      rememberMe: this.rememberMe()
    };
    const success = await this.authService.login(credentials);
    if (!success) {
      this.serverError.set(this.authService.error() ?? 'Invalid email or password.');
      this.password.set('');
      this.triggerShake();
    }
    this.isSubmitting.set(false);
  }

  onRegister(): void {
    this.router.navigate(['/register']);
  }

  onForgotPassword(): void {
    // Honest message: with no backend there is no email channel to verify ownership.
    this.toast.show('Accounts live only in this browser, so passwords cannot be reset by email. Create a new account or use the demo.', 'info', { duration: 7000 });
  }

  togglePasswordVisibility(): void {
    this.showPassword.update(show => !show);
  }

  onPasswordKey(event: KeyboardEvent): void {
    this.capsLock.set(event.getModifierState?.('CapsLock') ?? false);
  }

  async onDemoLogin(): Promise<void> {
    this.isSubmitting.set(true);
    try {
      await this.authService.startDemo();
    } finally {
      this.isSubmitting.set(false);
    }
  }

  private triggerShake(): void {
    this.shake.set(false);
    setTimeout(() => this.shake.set(true));
  }
}
