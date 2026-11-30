import { Component, ElementRef, HostListener, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { TaskService } from '../../services/task.service';
import { AuthService } from '../../services/auth.service';
import { DashboardService } from '../../services/dashboard.service';
import { ToastService } from '../../services/toast.service';
import { UtilsService } from '../../services/utils.service';
import { Task, TaskFilter, TaskInput, TaskView } from '../../models/task.model';
import { parseVoiceTask } from '../../services/voice-task-parser';
import { VoiceInputComponent } from '../voice-input/voice-input.component';
import { SpeechService } from '../../services/speech.service';
import { TaskCardComponent } from '../task-card/task-card.component';
import { TaskFormComponent } from '../task-form/task-form.component';
import { TaskStatsComponent } from '../task-stats/task-stats.component';
import { TaskFiltersComponent } from '../task-filters/task-filters.component';

const MAX_IMPORT_FILE_BYTES = 2 * 1024 * 1024;

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [TaskCardComponent, TaskFormComponent, TaskStatsComponent, TaskFiltersComponent, VoiceInputComponent],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.css'
})
export class DashboardComponent implements OnInit {
  private taskService = inject(TaskService);
  private authService = inject(AuthService);
  private dashboardService = inject(DashboardService);
  private toast = inject(ToastService);
  private speech = inject(SpeechService);
  private utilsService = inject(UtilsService);

  @ViewChild('searchInput') searchInput?: ElementRef<HTMLInputElement>;
  @ViewChild('importInput') importInput?: ElementRef<HTMLInputElement>;
  @ViewChild(TaskFormComponent) taskForm?: TaskFormComponent;

  protected readonly showForm = signal(false);
  protected readonly editingTask = signal<Task | null>(null);
  protected readonly draft = signal<Partial<TaskInput> | null>(null);
  protected readonly showShortcuts = signal(false);
  protected readonly searchTerm = signal('');
  protected readonly selectedView = signal<TaskView>('all');
  protected readonly isLoading = signal(true);

  protected readonly currentUser = this.authService.user;
  protected readonly tasks = this.taskService.filteredTasks;
  protected readonly stats = this.taskService.taskStats;
  protected readonly categories = this.taskService.categories;
  protected readonly defaultPriority = computed(() => this.currentUser()?.preferences.defaultPriority ?? 'medium');

  protected readonly greeting = computed(() => {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  });

  protected readonly views: { id: TaskView; label: string }[] = [
    { id: 'all', label: '📊 All Tasks' },
    { id: 'today', label: '📅 Today' },
    { id: 'week', label: '📆 This Week' },
    { id: 'overdue', label: '⚠️ Overdue' }
  ];

  ngOnInit(): void {
    const view = this.currentUser()?.preferences.defaultView ?? 'all';
    this.onViewChange(view);
    this.dashboardService.trackDashboardVisit();
    // Short skeleton so the stagger animation has something to replace.
    setTimeout(() => this.isLoading.set(false), 250);
  }

  // ---------- Keyboard shortcuts ----------

  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable;

    if (event.key === 'Escape') {
      if (this.showForm()) this.closeForm();
      else if (this.showShortcuts()) this.showShortcuts.set(false);
      return;
    }
    if (typing || event.ctrlKey || event.metaKey || event.altKey) return;

    switch (event.key) {
      case 'n':
        event.preventDefault();
        this.openCreate();
        break;
      case '/':
        event.preventDefault();
        this.searchInput?.nativeElement.focus();
        break;
      case '?':
        this.showShortcuts.update(v => !v);
        break;
      case '1': case '2': case '3': case '4':
        this.onViewChange(this.views[Number(event.key) - 1].id);
        break;
    }
  }

  // ---------- Search / filters ----------

  private debouncedSearch = this.utilsService.debounce((term: string) => {
    this.taskService.setFilter({ search: term.slice(0, 100) });
  }, 250);

  onSearchChange(term: string): void {
    this.searchTerm.set(term);
    this.debouncedSearch(term);
  }

  onViewChange(view: TaskView): void {
    this.selectedView.set(view);
    this.taskService.setFilter({ view });
  }

  onFilterChange(_filter: TaskFilter): void {
    // TaskFiltersComponent already applied the filter to TaskService.
  }

  onClearFilters(): void {
    this.taskService.clearFilter();
    this.searchTerm.set('');
    this.selectedView.set('all');
  }

  protected hasActiveFilters(): boolean {
    const f = this.taskService.currentFilter();
    return !!(f.priority || f.status || f.category || this.searchTerm());
  }

  // ---------- Create / edit ----------

  openCreate(): void {
    this.editingTask.set(null);
    this.draft.set(null);
    this.showForm.set(true);
    this.taskForm?.focus();
    setTimeout(() => this.taskForm?.focus());
  }

  toggleAddForm(): void {
    this.showForm() ? this.closeForm() : this.openCreate();
  }

  closeForm(): void {
    this.speech.cancel(); // Esc / backdrop click while dictating
    this.showForm.set(false);
    this.editingTask.set(null);
    this.draft.set(null);
  }

  /**
   * Voice quick-add: "buy milk tomorrow high priority" opens a pre-filled form.
   * Speech recognition can mishear, so nothing is saved until the user confirms.
   */
  onVoiceTask(text: string): void {
    this.speech.cancel(); // one sentence per quick-add; the form opens next
    const parsed = parseVoiceTask(text);
    if (!parsed.title) {
      this.toast.show(`Heard "${text}" but couldn't find a task in it. Try again.`, 'warning');
      return;
    }
    this.editingTask.set(null);
    this.draft.set({
      title: parsed.title,
      priority: parsed.priority,
      dueDate: parsed.dueDate ?? null,
      category: parsed.category ?? 'Inbox'
    });
    this.showForm.set(true);
    setTimeout(() => this.taskForm?.focus());
  }

  onTaskAdded(): void {
    this.closeForm();
  }

  onTaskSaved(): void {
    this.closeForm();
  }

  /** Task card "Edit" opens the form pre-filled (it used to silently do nothing). */
  onTaskUpdated(task: Task): void {
    this.editingTask.set(task);
    this.showForm.set(true);
    setTimeout(() => this.taskForm?.focus());
  }

  // ---------- Delete with undo ----------

  onTaskDeleted(taskId: string): void {
    const removed = this.taskService.deleteTask(taskId);
    if (removed) {
      this.toast.show(`Deleted "${removed.title}"`, 'info', {
        actionLabel: 'Undo',
        action: () => this.taskService.restoreTask(removed),
        duration: 6000
      });
    }
  }

  onTaskStatusToggle(taskId: string): void {
    this.taskService.toggleTaskStatus(taskId);
  }

  onClearCompleted(): void {
    const removed = this.taskService.clearCompleted();
    if (removed.length) {
      this.toast.show(`Cleared ${removed.length} completed task${removed.length === 1 ? '' : 's'}`, 'info', {
        actionLabel: 'Undo',
        action: () => this.taskService.restoreTasks(removed),
        duration: 6000
      });
    }
  }

  // ---------- Import / export ----------

  onExport(): void {
    const blob = new Blob([this.taskService.exportTasks()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `taskflow-tasks-${new Date().toISOString().slice(0, 10)}.json`;
    a.rel = 'noopener';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.toast.success('Tasks exported');
  }

  onImportClick(): void {
    this.importInput?.nativeElement.click();
  }

  async onImportFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      this.toast.error('File is too large (max 2 MB).');
      return;
    }
    if (!/\.json$/i.test(file.name) && file.type !== 'application/json') {
      this.toast.error('Please choose a .json export file.');
      return;
    }
    try {
      const { imported, skipped } = this.taskService.importTasks(await file.text());
      this.toast.success(`Imported ${imported} task${imported === 1 ? '' : 's'}${skipped ? `, skipped ${skipped} invalid` : ''}`);
    } catch (e) {
      this.toast.error(e instanceof Error ? e.message : 'Import failed.');
    }
  }

  protected emptyMessage(): string {
    switch (this.selectedView()) {
      case 'today': return 'No tasks scheduled for today.';
      case 'week': return 'No tasks scheduled for this week.';
      case 'overdue': return 'Great! You have no overdue tasks.';
      default: return this.hasActiveFilters() ? 'No tasks match your filters.' : 'Create your first task to get started!';
    }
  }

  protected sectionTitle(): string {
    return { all: 'All Tasks', today: "Today's Tasks", week: "This Week's Tasks", overdue: 'Overdue Tasks' }[this.selectedView()];
  }
}
