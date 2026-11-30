import { Injectable, computed, inject, signal } from '@angular/core';
import {
  Subtask, Task, TaskFilter, TaskInput, TaskStats, TaskStatus,
  TASK_LIMITS, TASK_PRIORITIES, TASK_STATUSES
} from '../models/task.model';
import { SecurityService } from './security.service';

const STORAGE_KEY = 'tasks';
const EXPORT_FORMAT = 'taskflow-export';
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

type TaskStore = Record<string, Task[]>;

@Injectable({ providedIn: 'root' })
export class TaskService {
  private security = inject(SecurityService);

  private tasks = signal<TaskStore>(this.emptyStore());
  private filter = signal<TaskFilter>({});
  /** A signal (not a plain field) so the computed views below react to login/logout. */
  private currentUserId = signal<string | null>(null);

  private readonly userTasks = computed(() => {
    const id = this.currentUserId();
    return id ? this.tasks()[id] ?? [] : [];
  });

  public readonly allTasks = this.userTasks;
  public readonly currentFilter = this.filter.asReadonly();
  public readonly filteredTasks = computed(() => this.applyFilters(this.userTasks(), this.filter()));
  public readonly taskStats = computed(() => this.calculateStats(this.userTasks()));
  public readonly categories = computed(() =>
    Array.from(new Set(this.userTasks().map(t => t.category).filter(Boolean))).sort()
  );

  constructor() {
    this.loadTasksFromStorage();
    // Keep tabs in sync: another tab changing tasks should not be overwritten by stale state here.
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', e => {
        if (e.key === STORAGE_KEY) this.loadTasksFromStorage();
      });
    }
  }

  // ---------- Session ----------

  setCurrentUser(userId: string | null): void {
    if (userId !== null && !this.security.isSafeKey(userId)) return;
    if (this.currentUserId() === userId) return;
    this.currentUserId.set(userId);
    this.filter.set({});
    if (userId) this.loadTasksFromStorage();
  }

  /** Kept for compatibility with existing callers. */
  loadUserTasks(userId: string | undefined): void {
    if (userId) this.setCurrentUser(userId);
  }

  // ---------- CRUD ----------

  addTask(input: Partial<TaskInput>, userId?: string): Task | null {
    const owner = this.currentUserId();
    // A task can only be created for the logged-in user, whatever id the caller passes.
    if (!owner || (userId && userId !== owner)) return null;
    if (this.userTasks().length >= TASK_LIMITS.maxTasksPerUser) {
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
      if (merged.status === 'completed' && existing.status !== 'completed') merged.completedAt = new Date();
      if (merged.status !== 'completed') merged.completedAt = null;
      if (merged.status === 'completed' && existing.completedAt) merged.completedAt = existing.completedAt;
      updated = merged;
      return merged;
    }));
    return updated;
  }

  /** Deletes a task and returns it so the caller can offer "Undo". */
  deleteTask(taskId: string): Task | null {
    const removed = this.userTasks().find(t => t.id === taskId) ?? null;
    if (removed) this.mutate(list => list.filter(t => t.id !== taskId));
    return removed;
  }

  restoreTask(task: Task): void {
    const owner = this.currentUserId();
    if (!owner || task.userId !== owner || this.userTasks().some(t => t.id === task.id)) return;
    this.mutate(list => [task, ...list]);
  }

  setStatus(taskId: string, status: TaskStatus): void {
    this.updateTask(taskId, { status });
  }

  /** pending → in-progress → completed → pending */
  cycleStatus(taskId: string): void {
    const task = this.userTasks().find(t => t.id === taskId);
    if (!task) return;
    const next = TASK_STATUSES[(TASK_STATUSES.indexOf(task.status) + 1) % TASK_STATUSES.length];
    this.setStatus(taskId, next);
  }

  toggleTaskStatus(taskId: string): void {
    const task = this.userTasks().find(t => t.id === taskId);
    if (task) this.setStatus(taskId, task.status === 'completed' ? 'pending' : 'completed');
  }

  togglePin(taskId: string): void {
    const task = this.userTasks().find(t => t.id === taskId);
    if (task) this.updateTask(taskId, { pinned: !task.pinned });
  }

  toggleSubtask(taskId: string, subtaskId: string): void {
    const task = this.userTasks().find(t => t.id === taskId);
    if (!task) return;
    const subtasks = task.subtasks.map(s => (s.id === subtaskId ? { ...s, done: !s.done } : s));
    this.updateTask(taskId, { subtasks });
  }

  duplicateTask(taskId: string): Task | null {
    const task = this.userTasks().find(t => t.id === taskId);
    if (!task) return null;
    return this.addTask({
      ...task,
      title: `${task.title} (copy)`.slice(0, TASK_LIMITS.title),
      status: 'pending',
      subtasks: task.subtasks.map(s => ({ ...s, id: this.security.generateId(), done: false }))
    });
  }

  /** Removes all completed tasks and returns them for undo. */
  clearCompleted(): Task[] {
    const removed = this.userTasks().filter(t => t.status === 'completed');
    if (removed.length) this.mutate(list => list.filter(t => t.status !== 'completed'));
    return removed;
  }

  restoreTasks(tasks: Task[]): void {
    tasks.forEach(t => this.restoreTask(t));
  }

  /** Removes every task for a user (account deletion). */
  deleteUserData(userId: string): void {
    if (!this.security.isSafeKey(userId)) return;
    this.tasks.update(store => {
      const next = this.cloneStore(store);
      delete next[userId];
      return next;
    });
    this.saveTasksToStorage();
  }

  // ---------- Import / export ----------

  exportTasks(): string {
    return JSON.stringify({
      format: EXPORT_FORMAT,
      version: 1,
      exportedAt: new Date().toISOString(),
      tasks: this.userTasks().map(({ userId, ...rest }) => rest)
    }, null, 2);
  }

  /**
   * Imports tasks from an export file. Untrusted input: size-limited, schema-checked,
   * every field re-validated, ids regenerated, and ownership forced to the current user.
   */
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

    const room = TASK_LIMITS.maxTasksPerUser - this.userTasks().length;
    const imported: Task[] = [];
    let skipped = 0;
    for (const raw of data.tasks) {
      if (imported.length >= room) { skipped++; continue; }
      const task = this.normalizeTask({ ...(raw as object), id: this.security.generateId() }, owner);
      if (task) imported.push(task); else skipped++;
    }
    if (imported.length) this.mutate(list => [...imported, ...list]);
    return { imported: imported.length, skipped };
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

  // ---------- Internals ----------

  private mutate(fn: (list: Task[]) => Task[]): void {
    const owner = this.currentUserId();
    if (!owner) return;
    this.tasks.update(store => {
      const next = this.cloneStore(store);
      next[owner] = fn(store[owner] ?? []);
      return next;
    });
    this.saveTasksToStorage();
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

    const id = typeof raw.id === 'string' && s.isSafeKey(raw.id) ? raw.id : s.generateId();
    const tags = Array.isArray(raw.tags)
      ? Array.from(new Set(raw.tags.map((t: unknown) => s.cleanText(t, TASK_LIMITS.tag).replace(/^#/, '')).filter(Boolean)))
          .slice(0, TASK_LIMITS.maxTags) as string[]
      : [];
    const subtasks: Subtask[] = Array.isArray(raw.subtasks)
      ? raw.subtasks.slice(0, TASK_LIMITS.maxSubtasks)
          .map((st: any) => ({
            id: typeof st?.id === 'string' && s.isSafeKey(st.id) ? st.id : s.generateId(),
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
    // Reject invalid dates and absurd years (tampered storage / crafted imports).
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
    // Pinned tasks always float to the top.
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

  private emptyStore(): TaskStore {
    return Object.create(null);
  }

  private cloneStore(store: TaskStore): TaskStore {
    return Object.assign(this.emptyStore(), store);
  }

  private loadTasksFromStorage(): void {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
      if (!raw) {
        this.tasks.set(this.emptyStore());
        return;
      }
      const data = JSON.parse(raw);
      const store = this.emptyStore();
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        for (const userId of Object.keys(data)) {
          // Prototype-pollution guard: never trust keys from storage.
          if (!this.security.isSafeKey(userId) || !Array.isArray(data[userId])) continue;
          store[userId] = data[userId]
            .slice(0, TASK_LIMITS.maxTasksPerUser)
            .map((t: unknown) => this.normalizeTask(t, userId))
            .filter((t: Task | null): t is Task => t !== null);
        }
      }
      this.tasks.set(store);
    } catch {
      // Corrupt storage: start clean rather than crash the app.
      this.tasks.set(this.emptyStore());
    }
  }

  private saveTasksToStorage(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.tasks()));
    } catch {
      // Quota exceeded or storage disabled; in-memory state stays valid for this session.
    }
  }
}
