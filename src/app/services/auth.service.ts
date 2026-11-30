import { Injectable, NgZone, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import {
  AuthState, LoginCredentials, ProfileUpdate, RegisterData, StoredUser, User, UserPreferences
} from '../models/user.model';
import { SecurityService } from './security.service';
import { TaskService } from './task.service';
import { ToastService } from './toast.service';

const USERS_KEY = 'users';
const SESSION_KEY = 'tf_session';
const LOGIN_GUARD_KEY = 'tf_login_guard';
const LEGACY_KEYS = ['auth_token', 'authUser', 'isAuthenticated'];

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;           // browser session: 12 h
const REMEMBER_TTL_MS = 7 * 24 * 60 * 60 * 1000;      // "remember me": 7 days
const IDLE_TIMEOUT_MS = 30 * 60 * 1000;               // sign out after 30 min idle
const MAX_FAILED_LOGINS = 5;
const BASE_LOCKOUT_MS = 30 * 1000;
const MAX_LOCKOUT_MS = 15 * 60 * 1000;

interface SessionRecord { userId: string; token: string; expiresAt: number; }
interface LoginGuardEntry { fails: number; lockedUntil: number; }

@Injectable({ providedIn: 'root' })
export class AuthService {
  private router = inject(Router);
  private security = inject(SecurityService);
  private taskService = inject(TaskService);
  private toast = inject(ToastService);
  private zone = inject(NgZone);

  private authState = signal<AuthState>({ user: null, isAuthenticated: false, isLoading: false, error: null });
  private userSubject = new BehaviorSubject<User | null>(null);
  private lastActivity = Date.now();
  private idleTimer: ReturnType<typeof setInterval> | null = null;

  public readonly user$ = this.userSubject.asObservable();
  public readonly user = computed(() => this.authState().user);
  public readonly isAuthenticated = computed(() => this.authState().isAuthenticated);
  public readonly isLoading = computed(() => this.authState().isLoading);
  public readonly error = computed(() => this.authState().error);

  /** Resolves once the stored session (if any) has been checked. The route guard awaits it. */
  public readonly ready: Promise<void>;

  get userValue(): User | null {
    return this.userSubject.value;
  }

  constructor() {
    LEGACY_KEYS.forEach(k => localStorage.removeItem(k)); // old versions kept the full user here
    this.ready = this.restoreSession();
    this.watchActivity();
    // Sign out in every tab when one tab signs out.
    window.addEventListener('storage', e => {
      if (e.key === SESSION_KEY && !e.newValue && this.isAuthenticated()) {
        this.zone.run(() => this.endSession('You were signed out in another tab.'));
      }
    });
  }

  // ---------- Login / register ----------

  async login(credentials: LoginCredentials): Promise<boolean> {
    this.patchState({ isLoading: true, error: null });
    const email = credentials.email.trim().toLowerCase();
    try {
      const lockMs = this.lockoutRemaining(email);
      if (lockMs > 0) {
        throw new Error(`Too many failed attempts. Try again in ${Math.ceil(lockMs / 1000)} seconds.`);
      }

      const users = this.readUsers();
      const user = users.find(u => u.email.toLowerCase() === email);
      const ok = await this.checkPassword(user, credentials.password);

      if (!user || !ok) {
        this.recordFailure(email);
        // Same message for unknown email and wrong password: no account enumeration.
        throw new Error('Invalid email or password.');
      }

      this.clearFailures(email);
      await this.upgradeLegacyHash(user, credentials.password);
      user.lastLoginAt = new Date();
      user.lastActiveAt = new Date();
      await this.startSession(user, !!credentials.rememberMe);
      this.router.navigate(['/dashboard']);
      return true;
    } catch (error) {
      this.patchState({ error: error instanceof Error ? error.message : 'Login failed. Please try again.' });
      return false;
    } finally {
      this.patchState({ isLoading: false });
    }
  }

  async register(data: RegisterData): Promise<boolean> {
    this.patchState({ isLoading: true, error: null });
    try {
      const email = data.email.trim().toLowerCase();
      const clean = (v: string, n: number) => this.security.cleanText(v, n);
      const firstName = clean(data.firstName, 50);
      const lastName = clean(data.lastName, 50);
      const username = clean(data.username, 30);

      if (!this.security.isValidEmail(email)) throw new Error('Please enter a valid email address.');
      if (!firstName || !lastName) throw new Error('First and last name are required.');
      if (!/^[\p{L}\p{N}_.-]{3,30}$/u.test(username)) {
        throw new Error('Username must be 3–30 letters, numbers, dots, dashes or underscores.');
      }
      if (data.password !== data.confirmPassword) throw new Error('Passwords do not match.');
      const strength = this.security.passwordStrength(data.password);
      if (strength.score < 3) throw new Error(`Password is too weak: ${strength.issues.join(', ').toLowerCase()}.`);
      if (data.password.length > 128) throw new Error('Password must be at most 128 characters.');

      const users = this.readUsers();
      if (users.some(u => u.email.toLowerCase() === email)) {
        throw new Error('An account with this email already exists.');
      }

      const { hash, salt, iterations } = await this.security.hashPassword(data.password);
      const now = new Date();
      const user: StoredUser = {
        id: this.security.generateId(),
        email,
        username,
        firstName,
        lastName,
        passwordHash: hash,
        passwordSalt: salt,
        passwordIterations: iterations,
        avatar: this.makeAvatar(firstName, lastName),
        createdAt: now,
        lastLoginAt: now,
        lastActiveAt: now,
        preferences: this.defaultPreferences(),
        stats: { tasks: { total: 0, completed: 0, inProgress: 0, overdue: 0 }, streak: 0, productivityScore: 0 },
        activityHistory: [{ type: 'login', timestamp: now, details: { action: 'registered' } }],
        recentProjects: [],
        favoriteViews: []
      };
      users.push(user);
      this.writeUsers(users);
      await this.startSession(user, false);
      this.toast.success(`Welcome to TaskFlow, ${firstName}!`);
      this.router.navigate(['/dashboard']);
      return true;
    } catch (error) {
      this.patchState({ error: error instanceof Error ? error.message : 'Registration failed.' });
      return false;
    } finally {
      this.patchState({ isLoading: false });
    }
  }

  /**
   * Creates a throwaway demo account with a random password and sample tasks. Replaces the old
   * hard-coded demo credentials (which never worked and would have been a shared password).
   */
  async startDemo(): Promise<void> {
    this.patchState({ isLoading: true, error: null });
    try {
      const users = this.readUsers();
      users.filter(u => u.isDemo).forEach(u => this.taskService.deleteUserData(u.id));
      const remaining = users.filter(u => !u.isDemo);

      const { hash, salt, iterations } = await this.security.hashPassword(this.security.randomToken());
      const now = new Date();
      const demo: StoredUser = {
        id: this.security.generateId(),
        email: 'demo@taskflow.local',
        username: 'demo',
        firstName: 'Demo',
        lastName: 'User',
        passwordHash: hash,
        passwordSalt: salt,
        passwordIterations: iterations,
        isDemo: true,
        avatar: this.makeAvatar('Demo', 'User'),
        createdAt: now,
        lastLoginAt: now,
        lastActiveAt: now,
        preferences: this.defaultPreferences(),
        stats: { tasks: { total: 0, completed: 0, inProgress: 0, overdue: 0 }, streak: 0, productivityScore: 0 },
        activityHistory: [],
        recentProjects: [],
        favoriteViews: []
      };
      this.writeUsers([...remaining, demo]);
      await this.startSession(demo, false);
      this.seedDemoTasks();
      this.toast.show('Demo account ready. Data stays in this browser only.', 'info');
      this.router.navigate(['/dashboard']);
    } finally {
      this.patchState({ isLoading: false });
    }
  }

  logout(): void {
    this.endSession();
  }

  // ---------- Profile ----------

  /** Only whitelisted, validated fields can be changed (no mass assignment of id/credentials). */
  async updateProfile(updates: ProfileUpdate): Promise<boolean> {
    this.patchState({ isLoading: true, error: null });
    try {
      const current = this.user();
      if (!current) throw new Error('No user logged in.');
      const users = this.readUsers();
      const stored = users.find(u => u.id === current.id);
      if (!stored) throw new Error('Account not found.');

      if (updates.firstName !== undefined) stored.firstName = this.security.cleanText(updates.firstName, 50) || stored.firstName;
      if (updates.lastName !== undefined) stored.lastName = this.security.cleanText(updates.lastName, 50) || stored.lastName;
      if (updates.username !== undefined) {
        const username = this.security.cleanText(updates.username, 30);
        if (!/^[\p{L}\p{N}_.-]{3,30}$/u.test(username)) {
          throw new Error('Username must be 3–30 letters, numbers, dots, dashes or underscores.');
        }
        stored.username = username;
      }
      if (updates.email !== undefined) {
        const email = updates.email.trim().toLowerCase();
        if (!this.security.isValidEmail(email)) throw new Error('Please enter a valid email address.');
        if (users.some(u => u.id !== stored.id && u.email.toLowerCase() === email)) {
          throw new Error('That email is already used by another account.');
        }
        stored.email = email;
      }
      if (updates.avatar !== undefined) {
        // Only our generated SVG data URIs; never arbitrary URLs (tracking pixels, javascript:, etc.).
        stored.avatar = this.security.isSafeAvatar(updates.avatar) ? updates.avatar : this.makeAvatar(stored.firstName, stored.lastName);
      }

      this.writeUsers(users);
      this.publishUser(stored);
      return true;
    } catch (error) {
      this.patchState({ error: error instanceof Error ? error.message : 'Profile update failed.' });
      return false;
    } finally {
      this.patchState({ isLoading: false });
    }
  }

  async updatePreferences(preferences: Partial<UserPreferences>): Promise<boolean> {
    const current = this.user();
    if (!current) return false;
    const merged: UserPreferences = { ...current.preferences, ...preferences };
    // Validate enum preferences; tampered values fall back to defaults.
    const d = this.defaultPreferences();
    if (!['light', 'dark', 'auto'].includes(merged.theme)) merged.theme = d.theme;
    if (!['all', 'today', 'week', 'overdue'].includes(merged.defaultView)) merged.defaultView = d.defaultView;
    if (!['low', 'medium', 'high'].includes(merged.defaultPriority)) merged.defaultPriority = d.defaultPriority;
    this.persistUserFields(current.id, { preferences: merged });
    return true;
  }

  /** Used by DashboardService for preferences/stats/activity. Credentials can never be set here. */
  updateUser(updates: Partial<User>): void {
    const current = this.user();
    if (!current) return;
    const { preferences, stats, activityHistory, lastActiveAt, recentProjects, favoriteViews } = updates;
    const safe: Partial<User> = { preferences, stats, lastActiveAt, recentProjects, favoriteViews };
    if (activityHistory) safe.activityHistory = activityHistory.slice(0, 50);
    Object.keys(safe).forEach(k => (safe as any)[k] === undefined && delete (safe as any)[k]);
    this.persistUserFields(current.id, safe);
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    const current = this.user();
    if (!current) throw new Error('No user logged in.');
    const users = this.readUsers();
    const stored = users.find(u => u.id === current.id);
    if (!stored || !(await this.checkPassword(stored, currentPassword))) {
      throw new Error('Current password is incorrect.');
    }
    const strength = this.security.passwordStrength(newPassword);
    if (strength.score < 3) throw new Error(`New password is too weak: ${strength.issues.join(', ').toLowerCase()}.`);
    if (currentPassword === newPassword) throw new Error('New password must be different.');

    const { hash, salt, iterations } = await this.security.hashPassword(newPassword);
    Object.assign(stored, { passwordHash: hash, passwordSalt: salt, passwordIterations: iterations });
    delete stored.password;
    this.writeUsers(users);
    // Rotate the session token so any copied token stops working.
    await this.startSession(stored, this.sessionIsRemembered());
  }

  async deleteAccount(password: string): Promise<void> {
    const current = this.user();
    if (!current) throw new Error('No user logged in.');
    const users = this.readUsers();
    const stored = users.find(u => u.id === current.id);
    if (!stored || !(await this.checkPassword(stored, password))) throw new Error('Password is incorrect.');
    this.taskService.deleteUserData(stored.id);
    this.writeUsers(users.filter(u => u.id !== stored.id));
    this.endSession('Your account and all its tasks were deleted.');
  }

  isLoggedIn(): boolean {
    return this.isAuthenticated();
  }

  getCurrentUser(): User | null {
    return this.user();
  }

  // ---------- Sessions ----------

  private async startSession(user: StoredUser, remember: boolean): Promise<void> {
    const token = this.security.randomToken();
    const ttl = remember ? REMEMBER_TTL_MS : SESSION_TTL_MS;
    const users = this.readUsers();
    const stored = users.find(u => u.id === user.id) ?? user;
    Object.assign(stored, user, {
      sessionTokenHash: await this.security.sha256(token),
      sessionExpiresAt: new Date(Date.now() + ttl).toISOString()
    });
    if (!users.includes(stored)) users.push(stored);
    this.writeUsers(users);

    const record: SessionRecord = { userId: user.id, token, expiresAt: Date.now() + ttl };
    // "Remember me" survives browser restarts; otherwise the session dies with the tab.
    localStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(SESSION_KEY);
    (remember ? localStorage : sessionStorage).setItem(SESSION_KEY, JSON.stringify(record));

    this.lastActivity = Date.now();
    this.publishUser(stored);
    this.taskService.setCurrentUser(stored.id);
  }

  private async restoreSession(): Promise<void> {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY) ?? localStorage.getItem(SESSION_KEY);
      if (!raw) return;
      const record = JSON.parse(raw) as SessionRecord;
      const user = this.readUsers().find(u => u.id === record?.userId);
      const valid = !!user && typeof record.token === 'string' && record.expiresAt > Date.now() &&
        !!user.sessionTokenHash && !!user.sessionExpiresAt &&
        new Date(user.sessionExpiresAt).getTime() > Date.now() &&
        this.security.constantTimeEqual(await this.security.sha256(record.token), user.sessionTokenHash);
      if (!valid || !user) {
        this.clearSessionStorage();
        return;
      }
      this.publishUser(user);
      this.taskService.setCurrentUser(user.id);
    } catch {
      this.clearSessionStorage();
    }
  }

  private endSession(message?: string): void {
    const id = this.user()?.id;
    if (id) {
      const users = this.readUsers();
      const stored = users.find(u => u.id === id);
      if (stored) {
        delete stored.sessionTokenHash;
        delete stored.sessionExpiresAt;
        this.writeUsers(users);
      }
    }
    this.clearSessionStorage();
    this.authState.set({ user: null, isAuthenticated: false, isLoading: false, error: null });
    this.userSubject.next(null);
    this.taskService.setCurrentUser(null);
    if (message) this.toast.show(message, 'info');
    this.router.navigate(['/login']);
  }

  private clearSessionStorage(): void {
    localStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(SESSION_KEY);
  }

  private sessionIsRemembered(): boolean {
    return localStorage.getItem(SESSION_KEY) !== null;
  }

  private watchActivity(): void {
    const mark = () => (this.lastActivity = Date.now());
    this.zone.runOutsideAngular(() => {
      ['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach(evt =>
        window.addEventListener(evt, mark, { passive: true })
      );
      this.idleTimer = setInterval(() => {
        if (!this.isAuthenticated()) return;
        const raw = sessionStorage.getItem(SESSION_KEY) ?? localStorage.getItem(SESSION_KEY);
        const expired = !raw || (JSON.parse(raw) as SessionRecord).expiresAt < Date.now();
        const idle = Date.now() - this.lastActivity > IDLE_TIMEOUT_MS && !this.sessionIsRemembered();
        if (expired || idle) {
          this.zone.run(() => this.endSession(expired ? 'Your session expired. Please sign in again.' : 'Signed out after 30 minutes of inactivity.'));
        }
      }, 30_000);
    });
  }

  // ---------- Brute-force protection ----------

  private readGuard(): Record<string, LoginGuardEntry> {
    try {
      const parsed = JSON.parse(localStorage.getItem(LOGIN_GUARD_KEY) ?? '{}');
      return Object.assign(Object.create(null), parsed && typeof parsed === 'object' ? parsed : {});
    } catch {
      return Object.create(null);
    }
  }

  private lockoutRemaining(email: string): number {
    const entry = this.readGuard()[email];
    return entry ? Math.max(0, entry.lockedUntil - Date.now()) : 0;
  }

  private recordFailure(email: string): void {
    if (!this.security.isSafeKey(email.slice(0, 64))) return;
    const guard = this.readGuard();
    const entry = guard[email] ?? { fails: 0, lockedUntil: 0 };
    entry.fails++;
    if (entry.fails >= MAX_FAILED_LOGINS) {
      // Exponential back-off: 30 s, 60 s, 120 s … capped at 15 min.
      const exponent = entry.fails - MAX_FAILED_LOGINS;
      entry.lockedUntil = Date.now() + Math.min(BASE_LOCKOUT_MS * 2 ** exponent, MAX_LOCKOUT_MS);
    }
    guard[email] = entry;
    localStorage.setItem(LOGIN_GUARD_KEY, JSON.stringify(guard));
  }

  private clearFailures(email: string): void {
    const guard = this.readGuard();
    delete guard[email];
    localStorage.setItem(LOGIN_GUARD_KEY, JSON.stringify(guard));
  }

  // ---------- Password helpers ----------

  private async checkPassword(user: StoredUser | undefined, password: string): Promise<boolean> {
    if (user?.passwordHash && user.passwordSalt) {
      return this.security.verifyPassword(password, user.passwordHash, user.passwordSalt, user.passwordIterations ?? SecurityService.PBKDF2_ITERATIONS);
    }
    if (user?.password) {
      // Legacy base64 record from earlier versions.
      try {
        return this.security.constantTimeEqual(btoa(unescape(encodeURIComponent(password))), user.password) ||
          this.security.constantTimeEqual(btoa(password), user.password);
      } catch {
        return false;
      }
    }
    // Unknown user: still spend the same PBKDF2 time so response timing does not reveal it.
    await this.security.hashPassword(password);
    return false;
  }

  private async upgradeLegacyHash(user: StoredUser, password: string): Promise<void> {
    if (user.passwordHash) return;
    const { hash, salt, iterations } = await this.security.hashPassword(password);
    Object.assign(user, { passwordHash: hash, passwordSalt: salt, passwordIterations: iterations });
    delete user.password;
  }

  // ---------- Storage ----------

  private readUsers(): StoredUser[] {
    try {
      const parsed = JSON.parse(localStorage.getItem(USERS_KEY) ?? '[]');
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter(u => u && typeof u === 'object' && typeof u.id === 'string' && this.security.isSafeKey(u.id) && typeof u.email === 'string')
        .map(u => this.reviveUser(u));
    } catch {
      return [];
    }
  }

  private writeUsers(users: StoredUser[]): void {
    localStorage.setItem(USERS_KEY, JSON.stringify(users));
  }

  private reviveUser(u: any): StoredUser {
    const date = (v: unknown) => {
      const d = new Date(v as string);
      return isNaN(d.getTime()) ? new Date() : d;
    };
    const prefs = { ...this.defaultPreferences(), ...(u.preferences ?? {}) };
    return {
      ...u,
      createdAt: date(u.createdAt),
      lastLoginAt: date(u.lastLoginAt),
      lastActiveAt: date(u.lastActiveAt),
      avatar: this.security.isSafeAvatar(u.avatar) ? u.avatar : this.makeAvatar(u.firstName ?? '', u.lastName ?? ''),
      preferences: prefs,
      stats: u.stats ?? { tasks: { total: 0, completed: 0, inProgress: 0, overdue: 0 }, streak: 0, productivityScore: 0 },
      activityHistory: Array.isArray(u.activityHistory)
        ? u.activityHistory.map((a: any) => ({ ...a, timestamp: date(a?.timestamp) }))
        : [],
      recentProjects: Array.isArray(u.recentProjects) ? u.recentProjects : [],
      favoriteViews: Array.isArray(u.favoriteViews) ? u.favoriteViews : []
    };
  }

  private persistUserFields(id: string, fields: Partial<User>): void {
    const users = this.readUsers();
    const stored = users.find(u => u.id === id);
    if (!stored) return;
    Object.assign(stored, fields);
    this.writeUsers(users);
    this.publishUser(stored);
  }

  /** Strips credentials before the user object reaches components. */
  private publishUser(stored: StoredUser): void {
    const { passwordHash, passwordSalt, passwordIterations, password, sessionTokenHash, sessionExpiresAt, isDemo, ...user } = stored;
    this.authState.set({ user, isAuthenticated: true, isLoading: false, error: null });
    this.userSubject.next(user);
  }

  private patchState(patch: Partial<AuthState>): void {
    this.authState.update(s => ({ ...s, ...patch }));
  }

  private makeAvatar(firstName: string, lastName: string): string {
    const colors = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899', '#ff6b00'];
    const color = colors[Math.floor(Math.random() * colors.length)];
    return this.security.buildAvatar(`${firstName.charAt(0)}${lastName.charAt(0)}`, color);
  }

  private defaultPreferences(): UserPreferences {
    return {
      theme: 'dark',
      notifications: { email: true, push: false, reminders: true },
      defaultView: 'all',
      defaultPriority: 'medium',
      dashboard: {
        layout: { columns: 12, rowHeight: 30, widgets: [] },
        quickActions: ['newTask', 'newProject', 'quickNote'],
        recentItemsLimit: 5,
        showCompletedTasks: false
      }
    };
  }

  private seedDemoTasks(): void {
    const day = 86_400_000;
    const today = new Date();
    today.setHours(17, 0, 0, 0);
    const at = (offsetDays: number) => new Date(today.getTime() + offsetDays * day);
    const samples = [
      { title: 'Prepare sprint demo', priority: 'high', status: 'in-progress', category: 'Work', dueDate: at(0), tags: ['demo', 'sprint'], pinned: true,
        subtasks: [{ title: 'Record walkthrough', done: true }, { title: 'Write release notes', done: false }, { title: 'Book meeting room', done: false }] },
      { title: 'Pay electricity bill', priority: 'high', status: 'pending', category: 'Personal', dueDate: at(-2), tags: ['bills'] },
      { title: 'Review pull request #42', priority: 'medium', status: 'pending', category: 'Work', dueDate: at(1), tags: ['code-review'], estimatedTime: 45 },
      { title: 'Plan weekend trip', priority: 'low', status: 'pending', category: 'Personal', dueDate: at(4), tags: ['travel'],
        subtasks: [{ title: 'Pick destination', done: false }, { title: 'Book hotel', done: false }] },
      { title: 'Update CV', priority: 'medium', status: 'completed', category: 'Career', dueDate: at(-1), tags: ['career'] },
      { title: 'Read "Designing Data-Intensive Applications" ch. 3', priority: 'low', status: 'pending', category: 'Learning', dueDate: null, tags: ['reading'], estimatedTime: 60 }
    ];
    samples.reverse().forEach(s => this.taskService.addTask(s as any));
  }
}
