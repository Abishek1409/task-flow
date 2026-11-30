import { Component, ElementRef, EventEmitter, Input, OnChanges, OnInit, Output, ViewChild, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subtask, Task, TaskInput, TaskPriority, TaskStatus, TASK_LIMITS } from '../../models/task.model';
import { TaskService } from '../../services/task.service';
import { SecurityService } from '../../services/security.service';
import { ToastService } from '../../services/toast.service';
import { VoiceInputComponent } from '../voice-input/voice-input.component';
import { SpeechService } from '../../services/speech.service';

@Component({
  selector: 'app-task-form',
  standalone: true,
  imports: [FormsModule, VoiceInputComponent],
  templateUrl: './task-form.component.html',
  styleUrl: './task-form.component.css'
})
export class TaskFormComponent implements OnInit, OnChanges {
  private taskService = inject(TaskService);
  private security = inject(SecurityService);
  private toast = inject(ToastService);
  private speech = inject(SpeechService);

  /** When set, the form edits this task instead of creating a new one. */
  @Input() task: Task | null = null;
  /** Pre-fill for a new task, e.g. from voice quick-add. Ignored when editing. */
  @Input() draft: Partial<TaskInput> | null = null;
  @Input() defaultPriority: TaskPriority = 'medium';
  @Input() userId = '';
  @Output() taskAdded = new EventEmitter<void>();
  @Output() taskSaved = new EventEmitter<Task>();
  @Output() canceled = new EventEmitter<void>();

  @ViewChild('titleInput', { static: true }) titleInput?: ElementRef<HTMLInputElement>;

  protected readonly limits = TASK_LIMITS;
  protected readonly taskCategories = this.taskService.categories;

  protected title = signal('');
  protected description = signal('');
  protected priority = signal<TaskPriority>('medium');
  protected status = signal<TaskStatus>('pending');
  protected category = signal('');
  protected dueDate = signal('');
  protected reminderTime = signal('');
  protected estimatedTime = signal<number | null>(null);
  protected tags = signal('');
  protected notes = signal('');
  protected subtasks = signal<Subtask[]>([]);
  protected newSubtask = signal('');
  protected pinned = signal(false);

  protected isSubmitting = signal(false);
  protected showValidationErrors = signal(false);
  protected shake = signal(false);

  private originalDueDate = '';

  get isEdit(): boolean {
    return !!this.task;
  }

  ngOnInit(): void {
    this.fill();
  }

  ngOnChanges(): void {
    this.fill();
  }

  focus(): void {
    setTimeout(() => this.titleInput?.nativeElement.focus(), 50);
  }

  protected get isValid(): boolean {
    return this.validationErrors.length === 0;
  }

  protected get validationErrors(): string[] {
    const errors: string[] = [];
    if (!this.title().trim()) errors.push('Title is required');
    if (!this.category().trim()) errors.push('Category is required');
    // Past dates are allowed when editing an existing (possibly overdue) task without changing it.
    if (this.dueDate() && this.dueDate() < this.todayString() && this.dueDate() !== this.originalDueDate) {
      errors.push('Due date cannot be in the past');
    }
    const est = this.estimatedTime();
    if (est !== null && (est < 0 || est > TASK_LIMITS.maxEstimatedMinutes)) {
      errors.push('Estimated time must be between 0 and 10080 minutes');
    }
    if (this.parsedTags().length > TASK_LIMITS.maxTags) errors.push(`At most ${TASK_LIMITS.maxTags} tags`);
    return errors;
  }

  protected onSubmit(): void {
    if (!this.isValid) {
      this.showValidationErrors.set(true);
      this.shake.set(false);
      setTimeout(() => this.shake.set(true));
      return;
    }
    this.isSubmitting.set(true);
    this.speech.cancel(); // saving closes the dialog, so release the microphone now

    const input: TaskInput = {
      title: this.title(),
      description: this.description(),
      priority: this.priority(),
      status: this.status(),
      dueDate: this.parseLocalDate(this.dueDate()),
      reminderTime: this.reminderTime() ? new Date(this.reminderTime()) : null,
      category: this.category(),
      tags: this.parsedTags(),
      estimatedTime: this.estimatedTime() || undefined,
      notes: this.notes(),
      subtasks: this.subtasks(),
      pinned: this.pinned()
    };

    try {
      if (this.task) {
        const saved = this.taskService.updateTask(this.task.id, input);
        if (saved) {
          this.toast.success('Task updated');
          this.taskSaved.emit(saved);
        }
      } else {
        const created = this.taskService.addTask(input, this.userId || undefined);
        if (created) {
          this.toast.success('Task created');
          this.taskAdded.emit();
          this.resetForm();
        }
      }
    } catch (error) {
      this.toast.error(error instanceof Error ? error.message : 'Could not save the task.');
    } finally {
      this.isSubmitting.set(false);
    }
  }

  onCancel(): void {
    this.speech.cancel();
    this.canceled.emit();
    if (!this.task) this.resetForm();
  }

  // ---- Subtasks ----

  protected addSubtask(): void {
    const title = this.security.cleanText(this.newSubtask(), TASK_LIMITS.subtask);
    if (!title || this.subtasks().length >= TASK_LIMITS.maxSubtasks) return;
    this.subtasks.update(list => [...list, { id: this.security.generateId(), title, done: false }]);
    this.newSubtask.set('');
  }

  protected onSubtaskKey(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      this.addSubtask();
    }
  }

  protected removeSubtask(id: string): void {
    this.subtasks.update(list => list.filter(s => s.id !== id));
  }

  protected toggleSubtask(id: string): void {
    this.subtasks.update(list => list.map(s => (s.id === id ? { ...s, done: !s.done } : s)));
  }

  // ---- Voice dictation ----

  /** Appends a spoken phrase to a text field, respecting the field's length limit. */
  protected appendSpeech(field: 'title' | 'description' | 'notes', text: string): void {
    const max = { title: TASK_LIMITS.title, description: TASK_LIMITS.description, notes: TASK_LIMITS.notes }[field];
    const target = this[field];
    const spoken = this.security.cleanText(text, max);
    if (!spoken) return;
    const current = target().trim();
    const next = current ? `${current} ${spoken}` : spoken.charAt(0).toUpperCase() + spoken.slice(1);
    target.set(next.slice(0, max));
  }

  /** Each spoken phrase becomes a checklist item. */
  protected addSpokenSubtask(text: string): void {
    this.newSubtask.set(text);
    this.addSubtask();
  }

  // ---- Reminder time ----

  protected getTimeInputValue(iso: string): string {
    if (!iso) return '';
    const d = new Date(iso);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  protected onTimeChange(timeString: string): void {
    const date = this.parseLocalDate(this.dueDate());
    if (timeString && date && /^\d{2}:\d{2}$/.test(timeString)) {
      const [h, m] = timeString.split(':').map(Number);
      date.setHours(h, m, 0, 0);
      this.reminderTime.set(date.toISOString());
    } else {
      this.reminderTime.set('');
    }
  }

  protected onDueDateChange(value: string): void {
    this.dueDate.set(value);
    // Keep the reminder on the same clock time but move it to the new date.
    const time = this.getTimeInputValue(this.reminderTime());
    this.onTimeChange(value ? time : '');
  }

  protected getTodayDate(): string {
    return this.todayString();
  }

  // ---- Helpers ----

  private parsedTags(): string[] {
    return this.tags()
      .split(',')
      .map(t => t.trim().replace(/^#/, ''))
      .filter(Boolean);
  }

  /** Parses `YYYY-MM-DD` as a *local* date at end of day (the old code parsed it as UTC midnight). */
  private parseLocalDate(value: string): Date | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    return m ? new Date(+m[1], +m[2] - 1, +m[3], 23, 59, 0, 0) : null;
  }

  private toDateString(d: Date | null): string {
    if (!d) return '';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  private todayString(): string {
    return this.toDateString(new Date());
  }

  private fill(): void {
    const t = this.task;
    if (!t) {
      this.priority.set(this.defaultPriority);
      const d = this.draft;
      if (d) {
        if (d.title) this.title.set(d.title);
        if (d.priority) this.priority.set(d.priority);
        if (d.category) this.category.set(d.category);
        if (d.dueDate) this.dueDate.set(this.toDateString(d.dueDate));
        if (d.description) this.description.set(d.description);
      }
      return;
    }
    this.title.set(t.title);
    this.description.set(t.description);
    this.priority.set(t.priority);
    this.status.set(t.status);
    this.category.set(t.category);
    this.dueDate.set(this.toDateString(t.dueDate));
    this.originalDueDate = this.dueDate();
    this.reminderTime.set(t.reminderTime ? t.reminderTime.toISOString() : '');
    this.estimatedTime.set(t.estimatedTime ?? null);
    this.tags.set(t.tags.join(', '));
    this.notes.set(t.notes ?? '');
    this.subtasks.set(t.subtasks.map(s => ({ ...s })));
    this.pinned.set(t.pinned);
    this.showValidationErrors.set(false);
  }

  private resetForm(): void {
    this.title.set('');
    this.description.set('');
    this.priority.set(this.defaultPriority);
    this.status.set('pending');
    this.category.set('');
    this.dueDate.set('');
    this.originalDueDate = '';
    this.reminderTime.set('');
    this.estimatedTime.set(null);
    this.tags.set('');
    this.notes.set('');
    this.subtasks.set([]);
    this.newSubtask.set('');
    this.pinned.set(false);
    this.showValidationErrors.set(false);
  }
}
