import { Component, EventEmitter, Input, Output, computed, inject, signal } from '@angular/core';
import { TaskFilter, TaskPriority, TaskSort, TaskStatus } from '../../models/task.model';
import { TaskService } from '../../services/task.service';

/** Reads the filter straight from TaskService so "Clear filters" anywhere keeps the selects in sync. */
@Component({
  selector: 'app-task-filters',
  standalone: true,
  templateUrl: './task-filters.component.html',
  styleUrl: './task-filters.component.css'
})
export class TaskFiltersComponent {
  private taskService = inject(TaskService);

  @Input() categories: string[] = [];
  @Output() filterChange = new EventEmitter<TaskFilter>();

  protected filter = this.taskService.currentFilter;
  /** Phones: the filters fold away behind one button. */
  protected open = signal(false);
  protected activeCount = computed(() => {
    const f = this.filter();
    return [f.priority, f.status, f.category].filter(Boolean).length;
  });
  protected hasActiveFilters = computed(() => {
    const f = this.filter();
    return !!(f.priority || f.status || f.category);
  });

  onPriorityChange(value: string): void {
    this.emit({ priority: (value || undefined) as TaskPriority | undefined });
  }

  onStatusChange(value: string): void {
    this.emit({ status: (value || undefined) as TaskStatus | undefined });
  }

  onCategoryChange(value: string): void {
    this.emit({ category: value || undefined });
  }

  onSortChange(value: string): void {
    this.emit({ sortBy: value as TaskSort });
  }

  clearFilters(): void {
    this.emit({ priority: undefined, status: undefined, category: undefined });
  }

  private emit(patch: TaskFilter): void {
    this.taskService.setFilter(patch);
    this.filterChange.emit(this.filter());
  }
}
