import { Component, inject, Output, signal, EventEmitter, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Task } from '../../models/task.model';
import { TaskService } from '../../services/task.service';
import { AuthService } from '../../services/auth.service';

@Component({
  selector: 'app-task-form',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './task-form.component.html',
  styleUrl: './task-form.component.css'
})
export class TaskFormComponent {
  private taskService = inject(TaskService);
  private authService = inject(AuthService);

  @Input() userId: string = '';
  @Output() taskAdded = new EventEmitter<void>();
  @Output() canceled = new EventEmitter<void>();

  // Form data
  protected title = signal('');
  protected description = signal('');
  protected priority = signal<'low' | 'medium' | 'high'>('medium');
  protected category = signal('');
  protected dueDate = signal<string>('');
  protected reminderTime = signal<string>('');
  protected estimatedTime = signal<number>(0);
  protected tags = signal<string>('');
  protected notes = signal('');

  // Form state
  protected isSubmitting = signal(false);
  protected showValidationErrors = signal(false);

  // Validation
  protected get isValid(): boolean {
    return this.title().trim().length > 0 && 
           this.category().trim().length > 0;
  }

  protected get validationErrors(): string[] {
    const errors: string[] = [];
    
    if (!this.title().trim()) {
      errors.push('Title is required');
    }
    
    if (!this.category().trim()) {
      errors.push('Category is required');
    }
    
    if (this.dueDate() && new Date(this.dueDate()) < new Date()) {
      errors.push('Due date cannot be in the past');
    }
    
    return errors;
  }

  protected onSubmit(): void {
    if (!this.isValid) {
      this.showValidationErrors.set(true);
      return;
    }

    this.isSubmitting.set(true);

    const newTask: Omit<Task, 'id' | 'createdAt' | 'updatedAt' | 'userId'> = {
      title: this.title().trim(),
      description: this.description().trim(),
      priority: this.priority(),
      status: 'pending',
      dueDate: this.dueDate() ? new Date(this.dueDate()) : null,
      reminderTime: this.reminderTime() ? new Date(this.reminderTime()) : null,
      category: this.category().trim(),
      tags: this.tags() ? this.tags().split(',').map(tag => tag.trim()) : [],
      completedAt: null,
      estimatedTime: this.estimatedTime() || undefined,
      notes: this.notes().trim()
    };

    const userId = this.userId || this.authService.userValue?.id;
    if (!userId) {
      console.error('No user ID available to create task');
      this.isSubmitting.set(false);
      return;
    }

    try {
      this.taskService.addTask(newTask, userId);
      this.taskAdded.emit();
      this.resetForm();
    } catch (error) {
      console.error('Error adding task:', error);
    } finally {
      this.isSubmitting.set(false);
    }
  }

  onCancel(): void {
    this.canceled.emit();
  }

  private resetForm(): void {
    this.title.set('');
    this.description.set('');
    this.priority.set('medium');
    this.category.set('');
    this.dueDate.set('');
    this.reminderTime.set('');
    this.estimatedTime.set(0);
    this.tags.set('');
    this.notes.set('');
    this.showValidationErrors.set(false);
  }

  // Helper methods for time input
  protected getTimeInputValue(date: string): string {
    if (!date) return '';
    return new Date(date).toTimeString().slice(0, 5);
  }

  protected onTimeChange(timeString: string): void {
    if (timeString && this.dueDate()) {
      const [hours, minutes] = timeString.split(':');
      const date = new Date(this.dueDate());
      date.setHours(parseInt(hours), parseInt(minutes));
      this.reminderTime.set(date.toISOString());
    } else {
      this.reminderTime.set('');
    }
  }

  protected getTodayDate(): string {
    return new Date().toISOString().split('T')[0];
  }
}
