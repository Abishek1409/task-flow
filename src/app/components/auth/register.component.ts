import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { RegisterData } from '../../models/user.model';

@Component({
  selector: 'app-register',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './register.component.html',
  styleUrl: './register.component.css'
})
export class RegisterComponent {
  private authService = inject(AuthService);
  private router = inject(Router);

  // Form data
  protected email = signal('');
  protected username = signal('');
  protected firstName = signal('');
  protected lastName = signal('');
  protected password = signal('');
  protected confirmPassword = signal('');

  // Form state
  protected isSubmitting = signal(false);
  protected showValidationErrors = signal(false);
  protected showPassword = signal(false);
  protected serverError = signal<string | null>(null);
  protected showConfirmPassword = signal(false);

  // Email validation
  protected isValidEmail(email: string): boolean {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  }

  // Computed properties
  protected get isValid(): boolean {
    return this.email().trim().length > 0 && 
           this.username().trim().length > 0 && 
           this.firstName().trim().length > 0 && 
           this.lastName().trim().length > 0 && 
           this.password().length >= 6 && 
           this.password() === this.confirmPassword();
  }

  protected get validationErrors(): string[] {
    const errors: string[] = [];
    
    if (!this.email().trim()) {
      errors.push('Email is required');
    } else if (!this.isValidEmail(this.email())) {
      errors.push('Please enter a valid email address');
    }
    
    if (!this.username().trim()) {
      errors.push('Username is required');
    } else if (this.username().trim().length < 3) {
      errors.push('Username must be at least 3 characters long');
    }
    
    if (!this.firstName().trim()) {
      errors.push('First name is required');
    }
    
    if (!this.lastName().trim()) {
      errors.push('Last name is required');
    }
    
    if (!this.password()) {
      errors.push('Password is required');
    } else if (this.password().length < 6) {
      errors.push('Password must be at least 6 characters long');
    }
    
    if (!this.confirmPassword()) {
      errors.push('Please confirm your password');
    } else if (this.password() !== this.confirmPassword()) {
      errors.push('Passwords do not match');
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

    const registerData: RegisterData = {
      email: this.email().trim(),
      username: this.username().trim(),
      firstName: this.firstName().trim(),
      lastName: this.lastName().trim(),
      password: this.password(),
      confirmPassword: this.confirmPassword()
    };

    try {
      const success = await this.authService.register(registerData);
      if (success) {
        this.router.navigate(['/dashboard']);
      }
    } catch (error) {
      console.error('Registration error:', error);
    } finally {
      this.isSubmitting.set(false);
    }
  }

  // Navigation
  onLoginClick(): void {
    this.router.navigate(['/login']);
  }

  // Toggle password visibility
  togglePasswordVisibility(): void {
    this.showPassword.update(show => !show);
  }

  toggleConfirmPasswordVisibility(): void {
    this.showConfirmPassword.update(show => !show);
  }

  // Demo registration (for development)
  onDemoRegister(): void {
    this.email.set('demo@example.com');
    this.username.set('demo_user');
    this.firstName.set('Demo');
    this.lastName.set('User');
    this.password.set('password123');
    this.confirmPassword.set('password123');
    this.onSubmit();
  }
}
