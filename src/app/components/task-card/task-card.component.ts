import { Component, EventEmitter, HostListener, Input, Output, inject, signal } from '@angular/core';
import { Task } from '../../models/task.model';
import { TaskService } from '../../services/task.service';
import { ToastService } from '../../services/toast.service';
import { UtilsService } from '../../services/utils.service';
import { IconComponent } from '../icon/icon.component';

@Component({
  selector: 'app-task-card',
  standalone: true,
  imports: [IconComponent],
  templateUrl: './task-card.component.html',
  styleUrl: './task-card.component.css'
})
export class TaskCardComponent {
  protected utilsService = inject(UtilsService);
  private taskService = inject(TaskService);
  private toast = inject(ToastService);

  @Input({ required: true }) task!: Task;

  @Output() statusToggle = new EventEmitter<string>();
  /** Asks the parent to open the edit dialog for this task. */
  @Output() taskUpdate = new EventEmitter<Task>();
  @Output() taskDelete = new EventEmitter<string>();

  protected showActions = signal(false);
  protected showDetails = signal(false);
  /** Plays the completion burst once when a task is ticked off. */
  protected celebrate = signal(false);

  protected get isOverdue(): boolean {
    return this.utilsService.isOverdue(this.task.dueDate, this.task.status);
  }
  protected get priorityColor(): string {
    return this.utilsService.getPriorityColor(this.task.priority);
  }
  protected get statusColor(): string {
    return this.utilsService.getStatusColor(this.task.status);
  }
  protected get statusIcon(): string {
    return this.utilsService.getStatusIcon(this.task.status);
  }
  protected get formattedDueDate(): string {
    return this.utilsService.formatDate(this.task.dueDate);
  }
  protected get formattedReminderTime(): string {
    return this.utilsService.formatTime(this.task.reminderTime);
  }
  protected get relativeTime(): string {
    return this.utilsService.getRelativeTime(this.task.updatedAt);
  }
  protected get subtaskDone(): number {
    return this.task.subtasks.filter(s => s.done).length;
  }
  protected get subtaskPercent(): number {
    return this.task.subtasks.length ? Math.round((this.subtaskDone / this.task.subtasks.length) * 100) : 0;
  }

  onStatusToggle(): void {
    if (this.task.status !== 'completed') this.burst();
    this.statusToggle.emit(this.task.id);
  }

  /** Click on the status chip cycles pending → in progress → completed. */
  onCycleStatus(): void {
    if (this.task.status === 'in-progress') this.burst();
    this.taskService.cycleStatus(this.task.id);
  }

  onEdit(): void {
    this.showActions.set(false);
    this.taskUpdate.emit(this.task);
  }

  onDelete(): void {
    this.showActions.set(false);
    this.taskDelete.emit(this.task.id);
  }

  onTogglePin(): void {
    this.showActions.set(false);
    this.taskService.togglePin(this.task.id);
  }

  onDuplicate(): void {
    this.showActions.set(false);
    try {
      if (this.taskService.duplicateTask(this.task.id)) this.toast.success('Task duplicated');
    } catch (e) {
      this.toast.error(e instanceof Error ? e.message : 'Could not duplicate task');
    }
  }

  onSubtaskToggle(subtaskId: string): void {
    this.taskService.toggleSubtask(this.task.id, subtaskId);
  }

  toggleActions(event: Event): void {
    event.stopPropagation();
    this.showActions.update(show => !show);
  }

  toggleDetails(): void {
    this.showDetails.update(show => !show);
  }

  @HostListener('document:click')
  @HostListener('document:keydown.escape')
  closeMenu(): void {
    this.showActions.set(false);
  }

  protected getPriorityLabel(priority: string): string {
    return `${priority.charAt(0).toUpperCase()}${priority.slice(1)} priority`;
  }

  protected getStatusLabel(status: string): string {
    return status === 'in-progress' ? 'In progress' : status.charAt(0).toUpperCase() + status.slice(1);
  }

  protected formatTime(minutes: number | undefined): string {
    if (!minutes) return '';
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
  }

  private burst(): void {
    this.celebrate.set(false);
    setTimeout(() => this.celebrate.set(true));
    setTimeout(() => this.celebrate.set(false), 700);
  }
}
