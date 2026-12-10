import { Injectable, NgZone, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { AuthState, LoginCredentials, ProfileUpdate, RegisterData, StoredUser, User, UserPreferences } from '../models/user.model';
import { ApiError, ApiService } from './api.service';
import { SecurityService } from './security.service';
import { TaskService } from './task.service';
import { NotesService } from './notes.service';
import { ToastService } from './toast.service';

const IDLE_TIMEOUT_MS = 30 * 60 * 1000;     // non-remembered sessions sign out after 30 min idle
const REMEMBER_FLAG = 'tf_remember';         // only a flag; the session itself is an HttpOnly cookie
const SESSION_CHANNEL = 'tf_session_event';  // cross-tab logout signal
/** Keys from the old browser-only version. Read once for migration, then deleted. */
const LEGACY_USERS = 'users';
const LEGACY_KEYS = ['auth_token', 'authUser', 'isAuthenticated', 'tf_session', 'tf_login_guard', 'tf_reminded'];

interface ServerUser {
  id: string;
  email: string;
  username: string;
  firstName: string;
  lastName: string;
  avatar: string;
  createdAt: string;
  lastLoginAt: string;
  isDemo?: boolean;
  preferences: Partial<UserPreferences>;
}

/**
 * Accounts live on the server (Vercel Functions + Upstash Redis), so the same login works on
 * every device. The browser only holds an HttpOnly session cookie it cannot read.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private router = inject(Router);
  private api = inject(ApiService);
  private security = inject(SecurityService);
  private taskService = inject(TaskService);
  private notesService = inject(NotesService);
  private toast = inject(ToastService);
  private zone = inject(NgZone);

  private authState = signal<AuthState>({ user: null, isAuthenticated: false, isLoading: false, error: null });
  private userSubject = new BehaviorSubject<User | null>(null);
  private lastActivity = Date.now();

  public readonly user$ = this.userSubject.asObservable();
  public readonly user = computed(() => this.authState().user);
  public readonly isAuthenticated = computed(() => this.authState().isAuthenticated);
  public readonly isLoading = computed(() => this.authState().isLoading);
  public readonly error = computed(() => this.authState().error);
  public readonly isDemo = signal(false);

  /** Resolves once the session cookie has been checked with the server. Route guards await it. */
  public readonly ready: Promise<void>;

  get userValue(): User | null {
    return this.userSubject.value;
  }

  constructor() {
    this.ready = this.restoreSession();
    this.watchActivity();
    window.addEventListener('storage', e => {
      if (e.key === SESSION_CHANNEL && e.newValue?.startsWith('logout') && this.isAuthenticated()) {
        this.zone.run(() => this.clearLocalSession('You were signed out in another tab.'));
      }
    });
  }

  // ---------- Login / register ----------

  async login(credentials: LoginCredentials): Promise<boolean> {
    this.patchState({ isLoading: true, error: null });
    const email = credentials.email.trim().toLowerCase();
    try {
      let user: ServerUser;
      try {
        user = (await this.api.post<{ user: ServerUser }>('auth/login', { email, password: credentials.password, rememberMe: !!credentials.rememberMe })).user;
      } catch (e) {
        // An account created by the old browser-only version: move it to the server on first login.
        const migrated = e instanceof ApiError && e.status === 401 ? await this.migrateLegacyAccount(email, credentials) : null;
        if (!migrated) throw e;
        user = migrated;
      }
      await this.startSession(user, !!credentials.rememberMe);
      this.router.navigate(['/home']);
      return true;
    } catch (error) {
      this.patchState({ error: this.message(error, 'Login failed. Please try again.') });
      return false;
    } finally {
      this.patchState({ isLoading: false });
    }
  }

  async register(data: RegisterData): Promise<boolean> {
    this.patchState({ isLoading: true, error: null });
    try {
      if (data.password !== data.confirmPassword) throw new Error('Passwords do not match.');
      const { user } = await this.api.post<{ user: ServerUser }>('auth/register', {
        email: data.email.trim().toLowerCase(),
        username: data.username,
        firstName: data.firstName,
        lastName: data.lastName,
        password: data.password
      });
      await this.startSession(user, false);
      this.toast.success(`Welcome to TaskFlow, ${user.firstName}! You can sign in from any device now.`);
      this.router.navigate(['/home']);
      return true;
    } catch (error) {
      this.patchState({ error: this.message(error, 'Registration failed.') });
      return false;
    } finally {
      this.patchState({ isLoading: false });
    }
  }

  /** Throwaway demo account created on the server; it deletes itself after 24 hours. */
  async startDemo(): Promise<void> {
    this.patchState({ isLoading: true, error: null });
    try {
      const { user } = await this.api.post<{ user: ServerUser }>('auth/demo');
      await this.startSession(user, false);
      await this.taskService.seedDemoTasks();
      this.toast.show('Demo account ready. It deletes itself after 24 hours.', 'info');
      this.router.navigate(['/home']);
    } catch (error) {
      this.toast.error(this.message(error, 'Could not start the demo.'));
    } finally {
      this.patchState({ isLoading: false });
    }
  }

  async logout(): Promise<void> {
    await Promise.all([this.taskService.flush(), this.notesService.flush()]);
    try {
      await this.api.post('auth/logout');
    } catch {
      /* the cookie is cleared server-side when reachable; local state is cleared regardless */
    }
    localStorage.setItem(SESSION_CHANNEL, `logout:${Date.now()}`);
    this.clearLocalSession();
  }

  // ---------- Profile ----------

  async updateProfile(updates: ProfileUpdate): Promise<boolean> {
    this.patchState({ isLoading: true, error: null });
    try {
      const { user } = await this.api.patch<{ user: ServerUser }>('auth/me', updates);
      this.publish(user);
      return true;
    } catch (error) {
      this.patchState({ error: this.message(error, 'Profile update failed.') });
      return false;
    } finally {
      this.patchState({ isLoading: false });
    }
  }

  async updatePreferences(preferences: Partial<UserPreferences>): Promise<boolean> {
    const current = this.user();
    if (!current) return false;
    try {
      const { user } = await this.api.patch<{ user: ServerUser }>('auth/me', {
        preferences: { ...current.preferences, ...preferences }
      });
      this.publish(user);
      return true;
    } catch (error) {
      this.toast.error(this.message(error, 'Could not save preferences.'));
      return false;
    }
  }

  /** In-memory only (used for last-visit bookkeeping). */
  updateUser(updates: Partial<User>): void {
    const current = this.user();
    if (!current) return;
    const { lastActiveAt } = updates;
    const next = { ...current, ...(lastActiveAt ? { lastActiveAt } : {}) };
    this.authState.update(s => ({ ...s, user: next }));
    this.userSubject.next(next);
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    try {
      await this.api.post('auth/password', { currentPassword, newPassword });
    } catch (error) {
      throw new Error(this.message(error, 'Could not change password.'));
    }
  }

  async deleteAccount(password: string): Promise<void> {
    try {
      await this.api.post('auth/delete', { password });
    } catch (error) {
      throw new Error(this.message(error, 'Could not delete the account.'));
    }
    this.clearLocalSession('Your account and all its tasks were deleted.');
  }

  isLoggedIn(): boolean {
    return this.isAuthenticated();
  }

  getCurrentUser(): User | null {
    return this.user();
  }

  // ---------- Session ----------

  private async startSession(user: ServerUser, remember: boolean): Promise<void> {
    localStorage.setItem(REMEMBER_FLAG, remember ? '1' : '0');
    this.lastActivity = Date.now();
    this.publish(user);
    await Promise.all([this.taskService.setCurrentUser(user.id), this.notesService.setCurrentUser(user.id)]);
  }

  private async restoreSession(): Promise<void> {
    LEGACY_KEYS.forEach(k => {
      localStorage.removeItem(k);
      sessionStorage.removeItem(k);
    });
    try {
      const { user } = await this.api.get<{ user: ServerUser | null }>('auth/me');
      if (user) await this.startSession(user, localStorage.getItem(REMEMBER_FLAG) === '1');
    } catch {
      // Offline or API unavailable: stay signed out; the login page explains on submit.
    }
  }

  private clearLocalSession(message?: string): void {
    this.authState.set({ user: null, isAuthenticated: false, isLoading: false, error: null });
    this.userSubject.next(null);
    this.isDemo.set(false);
    this.taskService.setCurrentUser(null);
    void this.notesService.setCurrentUser(null);
    localStorage.removeItem(REMEMBER_FLAG);
    if (message) this.toast.show(message, 'info');
    this.router.navigate(['/login']);
  }

  private watchActivity(): void {
    const mark = () => (this.lastActivity = Date.now());
    this.zone.runOutsideAngular(() => {
      ['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach(evt => window.addEventListener(evt, mark, { passive: true }));
      setInterval(() => {
        const remembered = localStorage.getItem(REMEMBER_FLAG) === '1';
        if (this.isAuthenticated() && !remembered && Date.now() - this.lastActivity > IDLE_TIMEOUT_MS) {
          this.zone.run(() => this.logout().then(() => this.toast.show('Signed out after 30 minutes of inactivity.', 'info')));
        }
      }, 30_000);
    });
  }

  private publish(server: ServerUser): void {
    const user = this.toClientUser(server);
    this.isDemo.set(!!server.isDemo);
    this.authState.set({ user, isAuthenticated: true, isLoading: false, error: null });
    this.userSubject.next(user);
  }

  private toClientUser(u: ServerUser): User {
    const date = (v: string) => (isNaN(new Date(v).getTime()) ? new Date() : new Date(v));
    return {
      id: u.id,
      email: u.email,
      username: u.username,
      firstName: u.firstName,
      lastName: u.lastName,
      avatar: this.security.isSafeAvatar(u.avatar) ? u.avatar : this.security.buildAvatar(`${u.firstName[0] ?? ''}${u.lastName[0] ?? ''}`, '#0d7480'),
      createdAt: date(u.createdAt),
      lastLoginAt: date(u.lastLoginAt),
      lastActiveAt: new Date(),
      preferences: { ...this.defaultPreferences(), ...u.preferences } as UserPreferences,
      stats: { tasks: { total: 0, completed: 0, inProgress: 0, overdue: 0 }, streak: 0, productivityScore: 0 },
      activityHistory: [],
      recentProjects: [],
      favoriteViews: []
    };
  }

  private defaultPreferences(): UserPreferences {
    const lang = navigator.language || 'en-IN';
    return {
      theme: 'dark',
      notifications: { email: true, push: false, reminders: true },
      defaultView: 'all',
      defaultPriority: 'medium',
      voiceLanguage: /^en(-|$)/.test(lang) ? 'en-IN' : lang,
      voiceEngine: 'whisper'
    };
  }

  // ---------- Migration from the browser-only version ----------

  /**
   * If this browser still holds an old local account for this email and the password matches it,
   * create the same account on the server and upload its tasks, then delete the local copy.
   */
  private async migrateLegacyAccount(email: string, credentials: LoginCredentials): Promise<ServerUser | null> {
    let users: StoredUser[] = [];
    try {
      users = JSON.parse(localStorage.getItem(LEGACY_USERS) ?? '[]');
    } catch {
      return null;
    }
    const local = Array.isArray(users) ? users.find(u => u?.email?.toLowerCase() === email && !u.isDemo) : undefined;
    if (!local || !(await this.checkLegacyPassword(local, credentials.password))) return null;

    let user: ServerUser;
    try {
      ({ user } = await this.api.post<{ user: ServerUser }>('auth/register', {
        email,
        username: local.username,
        firstName: local.firstName,
        lastName: local.lastName,
        password: credentials.password,
        rememberMe: !!credentials.rememberMe
      }));
    } catch (e) {
      if (e instanceof ApiError && e.status === 400) {
        throw new Error(`Your account from this browser is being moved online, but its password is too weak for the new rules (${e.message.toLowerCase()}) Please create a new account.`);
      }
      throw e;
    }
    await Promise.all([this.taskService.setCurrentUser(user.id), this.notesService.setCurrentUser(user.id)]);
    await this.taskService.importLegacyTasks(local.id);
    localStorage.setItem(LEGACY_USERS, JSON.stringify(users.filter(u => u !== local)));
    this.toast.success('Your account was moved online. You can now sign in on your phone too.');
    return user;
  }

  private async checkLegacyPassword(user: StoredUser, password: string): Promise<boolean> {
    if (user.passwordHash && user.passwordSalt) {
      return this.security.verifyPassword(password, user.passwordHash, user.passwordSalt, user.passwordIterations ?? SecurityService.PBKDF2_ITERATIONS);
    }
    if (user.password) {
      try {
        return this.security.constantTimeEqual(btoa(password), user.password);
      } catch {
        return false;
      }
    }
    return false;
  }

  private message(error: unknown, fallback: string): string {
    return error instanceof Error && error.message ? error.message : fallback;
  }

  private patchState(patch: Partial<AuthState>): void {
    this.authState.update(s => ({ ...s, ...patch }));
  }
}
