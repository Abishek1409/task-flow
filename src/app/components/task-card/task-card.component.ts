import { Component, Input, Output, signal, inject, EventEmitter } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Task } from '../../models/task.model';
import { UtilsService } from '../../services/utils.service';

@Component({
  selector: 'app-task-card',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './task-card.component.html',
  styleUrl: './task-card.component.css'
})
export class TaskCardComponent {
  protected utilsService = inject(UtilsService);

  @Input() task!: Task;
  
  @Output() statusToggle = new EventEmitter<string>();
  @Output() taskUpdate = new EventEmitter<Task>();
  @Output() taskDelete = new EventEmitter<string>();

  // Component state
  protected showActions = signal(false);
  protected showDetails = signal(false);

  // Computed properties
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

  // Event handlers
  onStatusToggle(): void {
    this.statusToggle.emit(this.task.id);
  }

  onEdit(): void {
    this.taskUpdate.emit(this.task);
  }

  onDelete(): void {
    if (confirm('Are you sure you want to delete this task?')) {
      this.taskDelete.emit(this.task.id);
    }
  }

  toggleActions(): void {
    this.showActions.update(show => !show);
  }

  toggleDetails(): void {
    this.showDetails.update(show => !show);
  }

  // Helper methods
  protected getPriorityLabel(priority: string): string {
    return priority.charAt(0).toUpperCase() + priority.slice(1);
  }

  protected getStatusLabel(status: string): string {
    switch (status) {
      case 'in-progress': return 'In Progress';
      default: return status.charAt(0).toUpperCase() + status.slice(1);
    }
  }

  protected formatTime(minutes: number | undefined): string {
    if (!minutes) return '';
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    if (hours > 0) {
      return `${hours}h ${mins}m`;
    }
    return `${mins}m`;
  }
}
