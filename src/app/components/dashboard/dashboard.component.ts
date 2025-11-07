import { Component, inject, signal, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { TaskService } from '../../services/task.service';
import { AuthService } from '../../services/auth.service';
import { DashboardService } from '../../services/dashboard.service';
import { UtilsService } from '../../services/utils.service';
import { Task, TaskFilter } from '../../models/task.model';
import { DashboardLayout, DashboardWidget } from '../../models/user.model';
import { TaskCardComponent } from '../task-card/task-card.component';
import { TaskFormComponent } from '../task-form/task-form.component';
import { TaskStatsComponent } from '../task-stats/task-stats.component';
import { TaskFiltersComponent } from '../task-filters/task-filters.component';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, TaskCardComponent, TaskFormComponent, TaskStatsComponent, TaskFiltersComponent],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.css'
})
export class DashboardComponent implements OnInit, OnDestroy {
  private taskService = inject(TaskService);
  private authService = inject(AuthService);
  private dashboardService = inject(DashboardService);
  private utilsService = inject(UtilsService);
  private router = inject(Router);
  private userSubscription: Subscription | null = null;

  // Component state
  protected readonly showAddForm = signal(false);
  protected readonly searchTerm = signal('');
  protected readonly selectedView = signal<'all' | 'today' | 'week' | 'overdue'>('all');
  protected readonly currentUser = signal<any>(null);
  protected readonly dashboardLayout = signal<DashboardLayout | null>(null);
  protected readonly isLoading = signal(true);

  // Service data
  protected readonly tasks = this.taskService.filteredTasks;
  protected stats = this.taskService.taskStats;
  protected readonly categories = this.taskService.categories;

  // Lifecycle hooks
  ngOnInit(): void {
    // Check if user is authenticated
    if (!this.authService.isAuthenticated()) {
      this.router.navigate(['/login']);
      return;
    }

    // Get current user
    this.currentUser.set(this.authService.userValue);
    
    // Load user's dashboard layout
    this.loadDashboardLayout();
    
    // Subscribe to user changes
    this.userSubscription = this.authService.user$.subscribe(user => {
      if (user) {
        this.currentUser.set(user);
        // Clear any existing tasks first
        this.taskService.setFilter({});
        // Load the new user's dashboard
        this.loadDashboardLayout();
      } else {
        this.router.navigate(['/login']);
      }
    });
  }

  ngOnDestroy(): void {
    if (this.userSubscription) {
      this.userSubscription.unsubscribe();
    }
  }

  // Load user's dashboard layout
  private loadDashboardLayout(): void {
    this.isLoading.set(true);
    try {
      const layout = this.dashboardService.getDashboardLayout();
      this.dashboardLayout.set(layout);
      
      // Load user-specific tasks and stats
      const userId = this.currentUser()?.id;
      if (userId) {
        this.taskService.loadUserTasks(userId);
        // Create a new reference to trigger change detection
        this.stats = this.taskService.taskStats;
      }
    } catch (error) {
      console.error('Error loading dashboard:', error);
    } finally {
      this.isLoading.set(false);
    }
  }

  // Loading state getter
  get isLoadingState(): boolean {
    return this.isLoading();
  }

  // Debounced search
  private debouncedSearch = this.utilsService.debounce((term: string) => {
    this.taskService.setFilter({ search: term });
  }, 300);

  // Search change handler
  onSearchChange(term: string): void {
    this.searchTerm.set(term);
    this.debouncedSearch(term);
  }

  // View change handler
  onViewChange(view: 'all' | 'today' | 'week' | 'overdue'): void {
    this.selectedView.set(view);
    this.taskService.setFilter({ view });
  }

  // Filter change handler
  onFilterChange(filter: TaskFilter): void {
    this.taskService.setFilter(filter);
  }

  // Clear all filters
  onClearFilters(): void {
    this.taskService.clearFilter();
    this.searchTerm.set('');
    this.selectedView.set('all');
  }

  // Check if there are active filters
  protected hasActiveFilters(): boolean {
    const currentFilter = this.taskService.getCurrentFilter();
    return !!(currentFilter.priority || currentFilter.status || currentFilter.category || this.searchTerm());
  }

  // Toggle add task form
  toggleAddForm(): void {
    this.showAddForm.update(show => !show);
  }

  // Task event handlers
  onTaskAdded(): void {
    this.showAddForm.set(false);
  }

  onTaskUpdated(task: Task): void {
    this.taskService.updateTask(task);
  }

  onTaskDeleted(taskId: string): void {
    this.taskService.deleteTask(taskId);
  }

  onTaskStatusToggle(taskId: string): void {
    this.taskService.toggleTaskStatus(taskId);
  }
}
