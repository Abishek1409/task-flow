import { Injectable, NgZone, computed, inject, signal } from '@angular/core';
import {
  Subtask, Task, TaskFilter, TaskInput, TaskStats, TaskStatus,
  TASK_LIMITS, TASK_PRIORITIES, TASK_STATUSES
} from '../models/task.model';
import { ApiError, ApiService } from './api.service';
import { SecurityService } from './security.service';

const EXPORT_FORMAT = 'taskflow-export';
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const SAVE_DELAY_MS = 600;
const LEGACY_TASKS_KEY = 'tasks';

export type SyncState = 'idle' | 'loading' | 'saving' | 'saved' | 'offline' | 'error';

/**
 * Tasks live on the server so they follow the account to every device. Edits apply instantly
 * in memory and are saved in the background (debounced). If another device saved first, the
 * server answers 409 and the two lists are merged by `updatedAt` instead of one overwriting the other.
 */
@Injectable({ providedIn: 'root' })
export class TaskService {
  private security = inject(SecurityService);
  private api = inject(ApiService);
  private zone = inject(NgZone);

  private tasks = signal<Task[]>([]);
  private filter = signal<TaskFilter>({});
  private currentUserId = signal<string | null>(null);
  private rev = 0;
  private dirty = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<void> | null = null;
  /** Ids deleted locally since the last successful save, so a merge does not resurrect them. */
  private pendingDeletes = new Set<string>();

  public readonly syncState = signal<SyncState>('idle');
  public readonly allTasks = this.tasks.asReadonly();
  public readonly currentFilter = this.filter.asReadonly();
  public readonly filteredTasks = computed(() => this.applyFilters(this.tasks(), this.filter()));
  public readonly taskStats = computed(() => this.calculateStats(this.tasks()));
  public readonly categories = computed(() =>
    Array.from(new Set(this.tasks().map(t => t.category).filter(Boolean))).sort()
  );

  constructor() {
    if (typeof window === 'undefined') return;
    window.addEventListener('online', () => this.dirty && this.scheduleSave(0));
    // Pick up changes made on another device when the user comes back to this tab or app.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.zone.run(() => this.refresh());
      else this.flushOnHide();
    });
  }

  // ---------- Session ----------

  async setCurrentUser(userId: string | null): Promise<void> {
    if (this.currentUserId() === userId) return;
    this.cancelTimer();
    this.currentUserId.set(userId);
    this.filter.set({});
    this.tasks.set([]);
    this.rev = 0;
    this.dirty = false;
    this.pendingDeletes.clear();
    if (userId) await this.load();
    else this.syncState.set('idle');
  }

  /** Reload from the server unless there are unsaved local edits. */
  async refresh(): Promise<void> {
    if (!this.currentUserId() || this.dirty || this.saving) return;
    await this.load(true);
  }

  /** Wait until every pending edit has been saved (used before logout). */
  async flush(): Promise<void> {
    this.cancelTimer();
    if (this.dirty) await this.save();
    else if (this.saving) await this.saving;
  }

  // ---------- CRUD ----------

  addTask(input: Partial<TaskInput>, userId?: string): Task | null {
    const owner = this.currentUserId();
    if (!owner || (userId && userId !== owner)) return null;
    if (this.tasks().length >= TASK_LIMITS.maxTasksPerUser) {
      throw new Error(`You can keep at most ${TASK_LIMITS.maxTasksPerUser} tasks.`);
    }
    const now = new Date();
    const task = this.normalizeTask({ ...input, id: this.security.generateId(), createdAt: now, updatedAt: now }, owner);
    if (!task) return null;
    if (task.status === 'completed') task.completedAt = now;
    this.mutate(list => [task, ...list]);
    return task;
  }

  updateTask(taskOrId: Task | string, changes?: Partial<TaskInput>): Task | null {
    const owner = this.currentUserId();
    if (!owner) return null;
    const id = typeof taskOrId === 'string' ? taskOrId : taskOrId.id;
    const patch: Partial<TaskInput> = typeof taskOrId === 'string' ? changes ?? {} : { ...taskOrId, ...changes };

    let updated: Task | null = null;
    this.mutate(list => list.map(existing => {
      if (existing.id !== id) return existing;
      const merged = this.normalizeTask({ ...existing, ...this.pickInput(patch), id, createdAt: existing.createdAt, updatedAt: new Date() }, owner);
      if (!merged) return existing;
      if (merged.status !== 'completed') merged.completedAt = null;
      else merged.completedAt = existing.status === 'completed' && existing.completedAt ? existing.completedAt : new Date();
      updated = merged;
      return merged;
    }));
    return updated;
  }

  deleteTask(taskId: string): Task | null {
    const removed = this.tasks().find(t => t.id === taskId) ?? null;
    if (removed) {
      this.pendingDeletes.add(taskId);
      this.mutate(list => list.filter(t => t.id !== taskId));
    }
    return removed;
  }

  restoreTask(task: Task): void {
    const owner = this.currentUserId();
    if (!owner || task.userId !== owner || this.tasks().some(t => t.id === task.id)) return;
    this.pendingDeletes.delete(task.id);
    this.mutate(list => [{ ...task, updatedAt: new Date() }, ...list]);
  }

  setStatus(taskId: string, status: TaskStatus): void {
    this.updateTask(taskId, { status });
  }

  cycleStatus(taskId: string): void {
    const task = this.tasks().find(t => t.id === taskId);
    if (!task) return;
    this.setStatus(taskId, TASK_STATUSES[(TASK_STATUSES.indexOf(task.status) + 1) % TASK_STATUSES.length]);
  }

  toggleTaskStatus(taskId: string): void {
    const task = this.tasks().find(t => t.id === taskId);
    if (task) this.setStatus(taskId, task.status === 'completed' ? 'pending' : 'completed');
  }

  togglePin(taskId: string): void {
    const task = this.tasks().find(t => t.id === taskId);
    if (task) this.updateTask(taskId, { pinned: !task.pinned });
  }

  toggleSubtask(taskId: string, subtaskId: string): void {
    const task = this.tasks().find(t => t.id === taskId);
    if (!task) return;
    this.updateTask(taskId, { subtasks: task.subtasks.map(s => (s.id === subtaskId ? { ...s, done: !s.done } : s)) });
  }

  duplicateTask(taskId: string): Task | null {
    const task = this.tasks().find(t => t.id === taskId);
    if (!task) return null;
    return this.addTask({
      ...task,
      title: `${task.title} (copy)`.slice(0, TASK_LIMITS.title),
      status: 'pending',
      subtasks: task.subtasks.map(s => ({ ...s, id: this.security.generateId(), done: false }))
    });
  }

  clearCompleted(): Task[] {
    const removed = this.tasks().filter(t => t.status === 'completed');
    if (removed.length) {
      removed.forEach(t => this.pendingDeletes.add(t.id));
      this.mutate(list => list.filter(t => t.status !== 'completed'));
    }
    return removed;
  }

  restoreTasks(tasks: Task[]): void {
    tasks.forEach(t => this.restoreTask(t));
  }

  // ---------- Import / export / migration ----------

  exportTasks(): string {
    return JSON.stringify({
      format: EXPORT_FORMAT,
      version: 1,
      exportedAt: new Date().toISOString(),
      tasks: this.tasks().map(({ userId, ...rest }) => rest)
    }, null, 2);
  }

  /** Untrusted file: size-limited, schema-checked, every field re-validated, ids regenerated. */
  importTasks(json: string): { imported: number; skipped: number } {
    const owner = this.currentUserId();
    if (!owner) throw new Error('You must be signed in to import tasks.');
    if (json.length > MAX_IMPORT_BYTES) throw new Error('File is too large (max 2 MB).');
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      throw new Error('This file is not valid JSON.');
    }
    const data = parsed as { format?: unknown; tasks?: unknown };
    if (!data || data.format !== EXPORT_FORMAT || !Array.isArray(data.tasks)) {
      throw new Error('This is not a TaskFlow export file.');
    }
    return this.addMany(data.tasks, true);
  }

  /** Moves tasks saved by the old browser-only version (for a migrated account) to the server. */
  async importLegacyTasks(localUserId: string): Promise<number> {
    try {
      const all = JSON.parse(localStorage.getItem(LEGACY_TASKS_KEY) ?? '{}');
      if (!all || typeof all !== 'object' || !this.security.isSafeKey(localUserId)) return 0;
      const list = Array.isArray(all[localUserId]) ? all[localUserId] : [];
      const { imported } = this.addMany(list, false);
      await this.flush();
      delete all[localUserId];
      localStorage.setItem(LEGACY_TASKS_KEY, JSON.stringify(all));
      return imported;
    } catch {
      return 0;
    }
  }

  async seedDemoTasks(): Promise<void> {
    const day = 86_400_000;
    const today = new Date();
    today.setHours(17, 0, 0, 0);
    const at = (offset: number) => new Date(today.getTime() + offset * day);
    const samples: Partial<TaskInput>[] = [
      { title: 'Read "Designing Data-Intensive Applications" ch. 3', priority: 'low', category: 'Learning', tags: ['reading'], estimatedTime: 60 },
      { title: 'Update CV', priority: 'medium', status: 'completed', category: 'Career', dueDate: at(-1), tags: ['career'] },
      { title: 'Plan weekend trip', priority: 'low', category: 'Personal', dueDate: at(4), tags: ['travel'],
        subtasks: [{ id: 'd1', title: 'Pick destination', done: false }, { id: 'd2', title: 'Book hotel', done: false }] },
      { title: 'Review pull request #42', priority: 'medium', category: 'Work', dueDate: at(1), tags: ['code-review'], estimatedTime: 45 },
      { title: 'Pay electricity bill', priority: 'high', category: 'Personal', dueDate: at(-2), tags: ['bills'] },
      { title: 'Prepare sprint demo', priority: 'high', status: 'in-progress', category: 'Work', dueDate: at(0), tags: ['demo', 'sprint'], pinned: true,
        subtasks: [{ id: 'd3', title: 'Record walkthrough', done: true }, { id: 'd4', title: 'Write release notes', done: false }, { id: 'd5', title: 'Book meeting room', done: false }] }
    ];
    samples.forEach(s => this.addTask({ ...s, subtasks: (s.subtasks ?? []).map(st => ({ ...st, id: this.security.generateId() })) }));
    await this.flush();
  }

  // ---------- Filtering ----------

  setFilter(filterUpdate: Partial<TaskFilter>): void {
    this.filter.update(current => ({ ...current, ...filterUpdate }));
  }

  clearFilter(): void {
    this.filter.update(current => ({ sortBy: current.sortBy }));
  }

  getCurrentFilter(): TaskFilter {
    return this.filter();
  }

  // ---------- Sync internals ----------

  private async load(quiet = false): Promise<void> {
    const owner = this.currentUserId();
    if (!owner) return;
    if (!quiet) this.syncState.set('loading');
    try {
      const data = await this.api.get<{ rev: number; tasks: unknown[] }>('tasks');
      if (this.currentUserId() !== owner || this.dirty) return; // user switched or edited meanwhile
      this.rev = data.rev;
      this.tasks.set(this.normalizeList(data.tasks, owner));
      this.syncState.set('saved');
    } catch (e) {
      this.syncState.set(e instanceof ApiError && e.status === 0 ? 'offline' : 'error');
    }
  }

  private mutate(fn: (list: Task[]) => Task[]): void {
    if (!this.currentUserId()) return;
    this.tasks.update(fn);
    this.dirty = true;
    this.scheduleSave(SAVE_DELAY_MS);
  }

  private scheduleSave(delay: number): void {
    this.cancelTimer();
    this.syncState.set('saving');
    this.saveTimer = setTimeout(() => void this.save(), delay);
  }

  private cancelTimer(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
  }

  private save(): Promise<void> {
    if (this.saving) {
      // Chain after the in-flight save so edits made meanwhile are not lost.
      return (this.saving = this.saving.then(() => (this.dirty ? this.saveNow() : undefined)));
    }
    return (this.saving = this.saveNow().finally(() => (this.saving = null)));
  }

  private async saveNow(attempt = 0): Promise<void> {
    const owner = this.currentUserId();
    if (!owner || !this.dirty) return;
    this.dirty = false;
    this.syncState.set('saving');
    try {
      const { rev } = await this.api.put<{ rev: number }>('tasks', { rev: this.rev, tasks: this.serialize(this.tasks()) });
      if (this.currentUserId() !== owner) return;
      this.rev = rev;
      this.pendingDeletes.clear();
      this.syncState.set(this.dirty ? 'saving' : 'saved');
    } catch (e) {
      this.dirty = true;
      if (e instanceof ApiError && e.status === 409 && attempt < 3) {
        const current = e.body['current'] as { rev: number; tasks: unknown[] } | undefined;
        if (current) {
          this.mergeRemote(current.rev, current.tasks, owner);
          return this.saveNow(attempt + 1);
        }
      }
      this.syncState.set(e instanceof ApiError && e.status === 0 ? 'offline' : 'error');
    }
  }

  /** Merge a newer server list with local edits: newest `updatedAt` wins, local deletes stick. */
  private mergeRemote(rev: number, remoteRaw: unknown[], owner: string): void {
    const byId = new Map<string, Task>();
    for (const t of this.normalizeList(remoteRaw, owner)) if (!this.pendingDeletes.has(t.id)) byId.set(t.id, t);
    for (const t of this.tasks()) {
      const other = byId.get(t.id);
      if (!other || t.updatedAt.getTime() >= other.updatedAt.getTime()) byId.set(t.id, t);
    }
    this.rev = rev;
    this.tasks.set([...byId.values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()));
  }

  /** Best effort save when the tab is hidden or the phone switches apps. */
  private flushOnHide(): void {
    if (!this.dirty || !this.currentUserId()) return;
    const body = JSON.stringify({ rev: this.rev, tasks: this.serialize(this.tasks()) });
    if (body.length > 60_000) {
      void this.flush();
      return;
    }
    this.cancelTimer();
    void this.api.request('PUT', 'tasks', JSON.parse(body), { keepalive: true })
      .then((r: any) => { this.rev = r.rev; this.dirty = false; this.pendingDeletes.clear(); this.syncState.set('saved'); })
      .catch(() => this.scheduleSave(0));
  }

  private serialize(tasks: Task[]): unknown[] {
    return tasks.map(({ userId, ...t }) => t);
  }

  private addMany(rawList: unknown[], newIds: boolean): { imported: number; skipped: number } {
    const owner = this.currentUserId()!;
    const room = TASK_LIMITS.maxTasksPerUser - this.tasks().length;
    const existing = new Set(this.tasks().map(t => t.id));
    const added: Task[] = [];
    let skipped = 0;
    for (const raw of rawList) {
      if (added.length >= room) { skipped++; continue; }
      const task = this.normalizeTask(newIds ? { ...(raw as object), id: this.security.generateId() } : raw, owner);
      if (task && !existing.has(task.id)) {
        existing.add(task.id);
        added.push(task);
      } else skipped++;
    }
    if (added.length) this.mutate(list => [...added, ...list]);
    return { imported: added.length, skipped };
  }

  private normalizeList(raw: unknown[], owner: string): Task[] {
    return (Array.isArray(raw) ? raw : [])
      .slice(0, TASK_LIMITS.maxTasksPerUser)
      .map(t => this.normalizeTask(t, owner))
      .filter((t): t is Task => t !== null);
  }

  private pickInput(p: Partial<TaskInput>): Partial<TaskInput> {
    const keys: (keyof TaskInput)[] = ['title', 'description', 'priority', 'status', 'dueDate', 'reminderTime',
      'category', 'tags', 'estimatedTime', 'notes', 'subtasks', 'pinned'];
    const out: Partial<TaskInput> = {};
    for (const k of keys) if (k in p) (out as any)[k] = (p as any)[k];
    return out;
  }

  /** Validates and coerces any task-like object. Returns null if it cannot be made valid. */
  private normalizeTask(raw: any, userId: string): Task | null {
    if (!raw || typeof raw !== 'object') return null;
    const s = this.security;
    const title = s.cleanText(raw.title, TASK_LIMITS.title);
    if (!title) return null;
    const id = typeof raw.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(raw.id) && s.isSafeKey(raw.id) ? raw.id : s.generateId();
    const tags = Array.isArray(raw.tags)
      ? Array.from(new Set(raw.tags.map((t: unknown) => s.cleanText(t, TASK_LIMITS.tag).replace(/^#/, '')).filter(Boolean)))
          .slice(0, TASK_LIMITS.maxTags) as string[]
      : [];
    const subtasks: Subtask[] = Array.isArray(raw.subtasks)
      ? raw.subtasks.slice(0, TASK_LIMITS.maxSubtasks)
          .map((st: any) => ({
            id: typeof st?.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(st.id) && s.isSafeKey(st.id) ? st.id : s.generateId(),
            title: s.cleanText(st?.title, TASK_LIMITS.subtask),
            done: st?.done === true
          }))
          .filter((st: Subtask) => st.title)
      : [];
    const est = Number(raw.estimatedTime);
    const actual = Number(raw.actualTime);
    return {
      id,
      userId,
      title,
      description: s.cleanText(raw.description, TASK_LIMITS.description),
      priority: TASK_PRIORITIES.includes(raw.priority) ? raw.priority : 'medium',
      status: TASK_STATUSES.includes(raw.status) ? raw.status : 'pending',
      category: s.cleanText(raw.category, TASK_LIMITS.category) || 'General',
      tags,
      dueDate: this.toDate(raw.dueDate),
      reminderTime: this.toDate(raw.reminderTime),
      createdAt: this.toDate(raw.createdAt) ?? new Date(),
      updatedAt: this.toDate(raw.updatedAt) ?? new Date(),
      completedAt: this.toDate(raw.completedAt),
      estimatedTime: Number.isFinite(est) && est > 0 ? Math.min(Math.round(est), TASK_LIMITS.maxEstimatedMinutes) : undefined,
      actualTime: Number.isFinite(actual) && actual > 0 ? Math.min(Math.round(actual), TASK_LIMITS.maxEstimatedMinutes) : undefined,
      notes: s.cleanText(raw.notes, TASK_LIMITS.notes),
      subtasks,
      pinned: raw.pinned === true
    };
  }

  private toDate(value: unknown): Date | null {
    if (value === null || value === undefined || value === '') return null;
    const d = value instanceof Date ? new Date(value.getTime()) : new Date(value as string);
    return isNaN(d.getTime()) || d.getFullYear() < 1970 || d.getFullYear() > 9999 ? null : d;
  }

  private applyFilters(tasks: Task[], filter: TaskFilter): Task[] {
    let result = [...tasks];
    if (filter.search) {
      const term = filter.search.toLowerCase().trim();
      if (term) {
        result = result.filter(t =>
          t.title.toLowerCase().includes(term) ||
          t.description.toLowerCase().includes(term) ||
          t.category.toLowerCase().includes(term) ||
          (t.notes ?? '').toLowerCase().includes(term) ||
          t.tags.some(tag => tag.toLowerCase().includes(term)) ||
          t.subtasks.some(st => st.title.toLowerCase().includes(term))
        );
      }
    }
    if (filter.priority) result = result.filter(t => t.priority === filter.priority);
    if (filter.status) result = result.filter(t => t.status === filter.status);
    if (filter.category) result = result.filter(t => t.category === filter.category);

    if (filter.view && filter.view !== 'all') {
      const startOfDay = this.startOfToday();
      const endOfDay = new Date(startOfDay.getTime() + 86_400_000);
      const startOfWeek = new Date(startOfDay.getTime() - startOfDay.getDay() * 86_400_000);
      const endOfWeek = new Date(startOfWeek.getTime() + 7 * 86_400_000);
      result = result.filter(t => {
        if (!t.dueDate) return false;
        switch (filter.view) {
          case 'today': return t.dueDate >= startOfDay && t.dueDate < endOfDay;
          case 'week': return t.dueDate >= startOfWeek && t.dueDate < endOfWeek;
          case 'overdue': return t.dueDate < startOfDay && t.status !== 'completed';
          default: return true;
        }
      });
    }

    const rank = { high: 3, medium: 2, low: 1 } as const;
    const byDue = (a: Task, b: Task) =>
      a.dueDate && b.dueDate ? a.dueDate.getTime() - b.dueDate.getTime() : a.dueDate ? -1 : b.dueDate ? 1 : 0;
    const comparators: Record<string, (a: Task, b: Task) => number> = {
      smart: (a, b) =>
        Number(a.status === 'completed') - Number(b.status === 'completed') ||
        rank[b.priority] - rank[a.priority] || byDue(a, b) || b.createdAt.getTime() - a.createdAt.getTime(),
      dueDate: (a, b) => byDue(a, b) || rank[b.priority] - rank[a.priority],
      priority: (a, b) => rank[b.priority] - rank[a.priority] || byDue(a, b),
      created: (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
      title: (a, b) => a.title.localeCompare(b.title)
    };
    const compare = comparators[filter.sortBy ?? 'smart'];
    return result.sort((a, b) => Number(b.pinned) - Number(a.pinned) || compare(a, b));
  }

  private calculateStats(tasks: Task[]): TaskStats {
    const startOfDay = this.startOfToday();
    const endOfDay = new Date(startOfDay.getTime() + 86_400_000);
    const total = tasks.length;
    const completed = tasks.filter(t => t.status === 'completed').length;
    return {
      total,
      pending: tasks.filter(t => t.status === 'pending').length,
      inProgress: tasks.filter(t => t.status === 'in-progress').length,
      completed,
      overdue: tasks.filter(t => t.dueDate && t.status !== 'completed' && t.dueDate < startOfDay).length,
      dueToday: tasks.filter(t => t.dueDate && t.status !== 'completed' && t.dueDate >= startOfDay && t.dueDate < endOfDay).length,
      completionRate: total > 0 ? Math.round((completed / total) * 100) : 0
    };
  }

  private startOfToday(): Date {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }
}
