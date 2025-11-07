import { Injectable, signal, computed, effect, inject } from '@angular/core';
import { Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { User, LoginCredentials, RegisterData, AuthState, UserPreferences } from '../models/user.model';
import { UtilsService } from './utils.service';
import { TaskService } from './task.service';

@Injectable({
  providedIn: 'root'
})
export class AuthService {
  // Private state
  private authState = signal<AuthState>({
    user: null,
    isAuthenticated: false,
    isLoading: false,
    error: null
  });

  // Public computed values and observables
  private userSubject = new BehaviorSubject<User | null>(null);
  public readonly user$ = this.userSubject.asObservable();
  
  public readonly user = computed(() => this.authState().user);
  public readonly isAuthenticated = computed(() => this.authState().isAuthenticated);
  public readonly isLoading = computed(() => this.authState().isLoading);
  public readonly error = computed(() => this.authState().error);
  
  // For template usage
  get userValue(): User | null {
    return this.userSubject.value;
  }

  constructor(
    private router: Router,
    private utilsService: UtilsService,
    private taskService: TaskService
  ) {
    // Auto-save auth state to localStorage
    effect(() => {
      this.saveAuthStateToStorage(this.authState());
    });

    // Try to restore auth state from localStorage on startup
    this.restoreAuthStateFromStorage();
  }

  private getDefaultUserPreferences(): UserPreferences {
    return {
      theme: 'auto',
      notifications: {
        email: true,
        push: true,
        reminders: true
      },
      defaultView: 'all',
      defaultPriority: 'medium',
      dashboard: {
        layout: {
          columns: 12,
          rowHeight: 30,
          widgets: []
        },
        quickActions: ['newTask', 'newProject', 'quickNote'],
        recentItemsLimit: 5,
        showCompletedTasks: false
      }
    };
  }

  private getDefaultUserStats() {
    return {
      tasks: {
        total: 0,
        completed: 0,
        inProgress: 0,
        overdue: 0
      },
      streak: 0,
      productivityScore: 0
    };
  }

  // Login user
  async login(credentials: LoginCredentials): Promise<boolean> {
    this.authState.update(state => ({ ...state, isLoading: true, error: null }));
    this.setLoading(true);
    this.clearError();

    try {
      // Simulate API call delay
      await new Promise(resolve => setTimeout(resolve, 500));

      // In a real app, this would be an API call to verify credentials
      const users = this.getUsersFromStorage();
      const user = users.find(u => 
        u.email === credentials.email && 
        u.password === this.hashPassword(credentials.password)
      );

      if (!user) {
        throw new Error('Invalid email or password');
      }
      
      const { password, ...userWithoutPassword } = user;
      
      // Update auth state
      this.authState.update(state => ({
        ...state,
        user: userWithoutPassword,
        isAuthenticated: true,
        isLoading: false,
        error: null
      }));

      // Update user subject for components
      this.userSubject.next(userWithoutPassword);
      
      // Store the token if it exists
      if (user.token) {
        localStorage.setItem('auth_token', user.token);
      }
      
      // Save auth state to storage
      this.saveAuthStateToStorage({
        user: userWithoutPassword,
        isAuthenticated: true,
        isLoading: false,
        error: null
      });
      
      // Set the current user in TaskService and load their tasks
      console.log('Setting current user in TaskService:', userWithoutPassword.id);
      this.taskService.setCurrentUser(userWithoutPassword.id);
      
      // Load tasks with a small delay to ensure the user is fully set
      setTimeout(() => {
        console.log('Loading tasks for user:', userWithoutPassword.id);
        this.taskService.loadUserTasks(userWithoutPassword.id);
      }, 200);
      
      // Redirect to dashboard
      this.router.navigate(['/dashboard']);
      
      return true;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Login failed. Please try again.';
      this.authState.update(state => ({ ...state, error: errorMessage }));
      return false;
    } finally {
      this.setLoading(false);
      this.authState.update(state => ({ ...state, isLoading: false }));
    }
  }

  // Register method
  async register(data: RegisterData): Promise<boolean> {
    this.authState.update(state => ({ ...state, isLoading: true, error: null }));
    this.setLoading(true);
    this.clearError();

    try {
      // Validate passwords match
      if (data.password !== data.confirmPassword) {
        throw new Error('Passwords do not match');
      }

      // Validate password strength
      if (data.password.length < 6) {
        throw new Error('Password must be at least 6 characters long');
      }

      // Check if user already exists
      const users = this.getUsersFromStorage();
      if (users.some(u => u.email === data.email)) {
        throw new Error('User with this email already exists');
      }

      // Simulate API call delay
      await new Promise(resolve => setTimeout(resolve, 1000));

      const now = new Date();
      const defaultPreferences = this.getDefaultUserPreferences();
      const defaultStats = this.getDefaultUserStats();
      
      // Create user with hashed password
      const user: User = {
        id: this.utilsService.generateId(),
        email: data.email,
        username: data.username,
        firstName: data.firstName,
        lastName: data.lastName,
        password: this.hashPassword(data.password), // Store hashed password
        avatar: this.generateAvatar(data.email),
        createdAt: now,
        lastLoginAt: now,
        lastActiveAt: now,
        preferences: defaultPreferences,
        stats: defaultStats,
        activityHistory: [{
          type: 'login',
          timestamp: now,
          details: { action: 'registered' }
        }],
        recentProjects: [],
        favoriteViews: []
      };

      // Save user to localStorage
      users.push(user);
      localStorage.setItem('users', JSON.stringify(users));

      // Log the user in
      const { password, ...userWithoutPassword } = user;
      this.setUser(userWithoutPassword);
      this.setAuthenticated(true);
      this.userSubject.next(userWithoutPassword);
      
      // Set the current user in TaskService
      this.taskService.setCurrentUser(user.id);
      
      // Redirect to dashboard
      this.router.navigate(['/dashboard']);
      return true;
    } catch (error) {
      this.setError(error instanceof Error ? error.message : 'Registration failed');
      return false;
    } finally {
      this.setLoading(false);
    }
  }

  // Logout method
  logout(): void {
    // Clear auth state (but keep user data in localStorage)
    this.authState.update(state => ({
      ...state,
      user: null,
      isAuthenticated: false,
      isLoading: false,
      error: null
    }));

    // Clear user subject
    this.userSubject.next(null);

    // Clear current user in TaskService
    this.taskService.setCurrentUser(null);

    // Remove only authentication token
    localStorage.removeItem('auth_token');
    localStorage.setItem('isAuthenticated', 'false');
    // Do NOT remove 'authUser' so user data persists

    // Redirect to login
    this.router.navigate(['/login']);
  }

  // Update user profile
  async updateProfile(updates: Partial<User>): Promise<boolean> {
    this.setLoading(true);
    this.clearError();

    try {
      // Simulate API call delay
      await new Promise(resolve => setTimeout(resolve, 500));

      const currentUser = this.user();
      if (!currentUser) {
        throw new Error('No user logged in');
      }

      const updatedUser: User = {
        ...currentUser,
        ...updates,
        lastLoginAt: new Date()
      };

      this.setUser(updatedUser);
      return true;
    } catch (error) {
      this.setError(error instanceof Error ? error.message : 'Profile update failed');
      return false;
    } finally {
      this.setLoading(false);
    }
  }

  updateUser(updates: Partial<User>): void {
    const currentUser = this.user();
    if (currentUser) {
      const updatedUser = { ...currentUser, ...updates };
      this.setUser(updatedUser);
      this.userSubject.next(updatedUser);
    }
  }

  // Update user preferences
  async updatePreferences(preferences: Partial<UserPreferences>): Promise<boolean> {
    const currentUser = this.user();
    if (!currentUser) return false;

    const updatedPreferences: UserPreferences = {
      ...currentUser.preferences,
      ...preferences
    };

    return this.updateProfile({ preferences: updatedPreferences });
  }

  // Check if user is authenticated
  isLoggedIn(): boolean {
    return this.isAuthenticated();
  }

  // Get current user
  getCurrentUser(): User | null {
    return this.user();
  }

  // Private state setters
  private setUser(user: User | null): void {
    const updatedState = {
      user,
      isAuthenticated: !!user,
      isLoading: false,
      error: null
    };
    this.authState.update(() => updatedState);
    this.userSubject.next(user);
  }

  private setAuthenticated(isAuthenticated: boolean): void {
    this.authState.update(state => ({
      ...state,
      isAuthenticated,
      isLoading: false
    }));
  }

  private setLoading(isLoading: boolean): void {
    this.authState.update(state => ({
      ...state,
      isLoading,
      error: isLoading ? null : state.error // Clear error when loading starts
    }));
  }

  private setError(error: string | null): void {
    this.authState.update(state => ({
      ...state,
      error,
      isLoading: false
    }));
  }

  private clearError(): void {
    this.setError(null);
  }

  // Local storage methods
  private getUsersFromStorage(): User[] {
    const users = localStorage.getItem('users');
    return users ? JSON.parse(users) : [];
  }

  private hashPassword(password: string): string {
    // In a real app, use a proper hashing library like bcrypt
    return btoa(password);
  }

  private generateAvatar(email: string): string {
    // Generate a simple avatar based on email
    const colors = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899'];
    const color = colors[email.length % colors.length];
    const initials = email.substring(0, 2).toUpperCase();
    
    return `data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><rect width="40" height="40" fill="${color}"/><text x="20" y="25" font-family="Arial" font-size="16" fill="white" text-anchor="middle">${initials}</text></svg>`;
  }

  private saveAuthStateToStorage(authState: AuthState): void {
    if (authState.isAuthenticated && authState.user) {
      localStorage.setItem('authUser', JSON.stringify(authState.user));
      localStorage.setItem('isAuthenticated', 'true');
    } else {
      localStorage.removeItem('authUser');
      localStorage.removeItem('isAuthenticated');
    }
  }

  private restoreAuthStateFromStorage(): void {
    try {
      const token = localStorage.getItem('auth_token');
      if (!token) return;

      // In a real app, you would verify the token with your backend
      const users = this.getUsersFromStorage();
      const user = users.find(u => u.token === token);
      
      if (user) {
        const { password, ...userWithoutPassword } = user;
        this.authState.update(state => ({
          ...state,
          user: userWithoutPassword,
          isAuthenticated: true,
          isLoading: false,
          error: null
        }));
        this.userSubject.next(userWithoutPassword);
        // Restore the current user in TaskService
        this.taskService.setCurrentUser(user.id);
      }
    } catch (error) {
      console.error('Error restoring auth state:', error);
      this.logout();
    }
  }
}