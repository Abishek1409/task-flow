import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { LoginCredentials } from '../../models/user.model';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './login.component.html',
  styleUrls: ['./login.component.css']
})
export class LoginComponent {
  private authService = inject(AuthService);
  private router = inject(Router);

  // Form data
  protected email = signal('');
  protected password = signal('');
  protected rememberMe = signal(false);
  protected showPassword = signal(false);

  // Form state
  protected isSubmitting = signal(false);
  protected showValidationErrors = signal(false);
  protected serverError = signal<string | null>(null);

  // Computed properties
  protected get isValid(): boolean {
    return this.email().trim().length > 0 && this.password().trim().length > 0;
  }

  protected get validationErrors(): string[] {
    const errors: string[] = [];
    
    if (!this.email().trim()) {
      errors.push('Email is required');
    } else if (!this.isValidEmail(this.email())) {
      errors.push('Please enter a valid email address');
    }
    
    if (!this.password().trim()) {
      errors.push('Password is required');
    }
    
    return errors;
  }

  // Form submission
  async onSubmit(): Promise<void> {
    if (!this.isValid) {
      this.showValidationErrors.set(true);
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

    try {
      const success = await this.authService.login(credentials);
      if (success) {
        console.log('Login successful, navigating to dashboard');
        this.router.navigate(['/dashboard']);
      } else {
        this.serverError.set('Invalid email or password. Please try again.');
        console.error('Login failed: Invalid credentials');
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'An error occurred during login';
      this.serverError.set(errorMessage);
      console.error('Login error:', error);
    } finally {
      this.isSubmitting.set(false);
    }
  }

  // Navigation
  onRegister(): void {
    this.router.navigate(['/register']);
  }

  onForgotPassword(): void {
    // In a real app, this would navigate to password reset
    alert('Password reset functionality would be implemented here');
  }

  // Toggle password visibility
  togglePasswordVisibility(): void {
    this.showPassword.update(show => !show);
  }

  // Validation helpers
  private isValidEmail(email: string): boolean {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  }

  // Demo login (for development)
  onDemoLogin(): void {
    this.email.set('demo@example.com');
    this.password.set('demo123');
    this.rememberMe.set(true);
    this.onSubmit();
  }
}
