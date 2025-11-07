import { Component, Input, Output, signal, EventEmitter } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TaskFilter } from '../../models/task.model';

@Component({
  selector: 'app-task-filters',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './task-filters.component.html',
  styleUrl: './task-filters.component.css'
})
export class TaskFiltersComponent {
  @Input() categories: string[] = [];
  
  @Output() filterChange = new EventEmitter<TaskFilter>();

  // Local filter state
  protected priorityFilter = signal<string>('');
  protected statusFilter = signal<string>('');
  protected categoryFilter = signal<string>('');

  onPriorityChange(priority: string): void {
    this.priorityFilter.set(priority);
    this.emitFilterChange();
  }

  onStatusChange(status: string): void {
    this.statusFilter.set(status);
    this.emitFilterChange();
  }

  onCategoryChange(category: string): void {
    this.categoryFilter.set(category);
    this.emitFilterChange();
  }

  clearFilters(): void {
    this.priorityFilter.set('');
    this.statusFilter.set('');
    this.categoryFilter.set('');
    this.emitFilterChange();
  }

  private emitFilterChange(): void {
    const filter: TaskFilter = {};
    
    if (this.priorityFilter()) {
      filter.priority = this.priorityFilter() as 'low' | 'medium' | 'high';
    }
    
    if (this.statusFilter()) {
      filter.status = this.statusFilter() as 'pending' | 'in-progress' | 'completed';
    }
    
    if (this.categoryFilter()) {
      filter.category = this.categoryFilter();
    }

    this.filterChange.emit(filter);
  }

  hasActiveFilters(): boolean {
    return !!(this.priorityFilter() || this.statusFilter() || this.categoryFilter());
  }
}
