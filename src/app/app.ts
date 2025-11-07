import { Component, signal, inject } from '@angular/core';
import { Router, RouterOutlet, RouterLink, RouterLinkActive } from '@angular/router';
import { CommonModule } from '@angular/common';
import { AuthService } from './services/auth.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    CommonModule,
    RouterOutlet, 
    RouterLink, 
    RouterLinkActive
  ],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  protected authService = inject(AuthService);
  private router = inject(Router);

  protected readonly title = signal('Task Management Tool');

  // Navigation methods
  protected onLoginClick(): void {
    this.router.navigate(['/login']);
  }

  protected onRegisterClick(): void {
    this.router.navigate(['/register']);
  }

  protected onProfileClick(): void {
    this.router.navigate(['/profile']);
  }

  protected onDashboardClick(): void {
    this.router.navigate(['/dashboard']);
  }

  protected onLogout(): void {
    this.authService.logout();
  }
}
