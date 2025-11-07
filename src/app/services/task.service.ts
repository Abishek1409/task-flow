import { Injectable, signal, computed, effect } from '@angular/core';
import { Task, TaskFilter, TaskStats } from '../models/task.model';

@Injectable({
  providedIn: 'root'
})
export class TaskService {
  private tasks = signal<Record<string, Task[]>>({});
  private filter = signal<TaskFilter>({});
  private currentUserId: string | null = null;

  // Public computed values
  public readonly filteredTasks = computed(() => {
    if (!this.currentUserId || !this.tasks()[this.currentUserId]) return [];
    return this.applyFilters(this.tasks()[this.currentUserId], this.filter());
  });
  
  public readonly taskStats = computed(() => {
    if (!this.currentUserId || !this.tasks()[this.currentUserId]) return this.getEmptyStats();
    return this.calculateStats(this.tasks()[this.currentUserId]);
  });
  
  public readonly categories = computed(() => {
    if (!this.currentUserId || !this.tasks()[this.currentUserId]) return [];
    return this.getUniqueCategories(this.tasks()[this.currentUserId]);
  });

  constructor() {
    // Load all tasks from localStorage on startup
    this.loadTasksFromStorage();

    // Auto-save tasks to localStorage whenever they change
    effect(() => {
      if (this.currentUserId) {
        this.saveTasksToStorage();
      }
    });
  }

  // Set the current user ID
  setCurrentUser(userId: string | null): void {
    console.log('TaskService: Setting current user to:', userId);
    
    if (this.currentUserId !== userId) {
      this.currentUserId = userId;
      
      if (userId) {
        console.log('TaskService: Loading tasks for user:', userId);
        // Load tasks for the new user
        this.loadTasksFromStorage();
        this.clearFilter();
        
        // Log the current state after loading
        setTimeout(() => {
          console.log('TaskService: Current tasks after loading:', this.tasks());
          console.log('TaskService: Filtered tasks:', this.filteredTasks());
        }, 100);
      } else {
        console.log('TaskService: Clearing tasks (user logged out)');
        // If logging out, clear the tasks
        this.tasks.set({});
      }
    }
  }

  // Load tasks for a specific user
  loadUserTasks(userId: string | undefined): void {
    console.log('TaskService: loadUserTasks called with userId:', userId);
    
    if (!userId) {
      console.log('TaskService: No userId provided, skipping task loading');
      return;
    }
    
    // Set the current user ID if it's different
    if (this.currentUserId !== userId) {
      this.currentUserId = userId;
    }
    
    // Load all tasks from storage
    this.loadTasksFromStorage();
    
    // Clear any existing filters
    this.clearFilter();
    
    // Log the current state
    console.log(`TaskService: Loaded tasks for user ${userId}:`, this.tasks()[userId] || []);
    console.log('TaskService: Current tasks state:', this.tasks());
    
    // Force update the tasks signal to trigger any computed properties
    const currentTasks = this.tasks();
    this.tasks.set({...currentTasks});
  }

  // CRUD Operations
  addTask(task: Omit<Task, 'id' | 'createdAt' | 'updatedAt' | 'userId'>, userId: string): void {
    if (!userId) {
      console.error('Cannot add task: No user ID provided');
      return;
    }

    const newTask: Task = {
      ...task,
      id: this.generateId(),
      userId,
      createdAt: new Date(),
      updatedAt: new Date(),
      // Ensure all optional fields have default values
      dueDate: task.dueDate || null,
      reminderTime: task.reminderTime || null,
      completedAt: null,
      status: task.status || 'pending'
    };

    this.tasks.update(tasks => {
      const updatedTasks = {
        ...tasks,
        [userId]: [newTask, ...(tasks[userId] || [])]
      };
      return updatedTasks;
    });
    this.saveTasksToStorage();
  }

  updateTask(updatedTask: Task): void {
    if (!this.currentUserId) {
      console.error('Cannot update task: No user is logged in');
      return;
    }
    
    if (updatedTask.userId !== this.currentUserId) {
      console.error('Cannot update task: Task does not belong to current user');
      return;
    }

    this.tasks.update(tasks => ({
      ...tasks,
      [this.currentUserId!]: (tasks[this.currentUserId!] || []).map(task =>
        task.id === updatedTask.id
          ? { 
              ...updatedTask, 
              updatedAt: new Date(),
              userId: this.currentUserId! // Ensure userId is preserved
            }
          : task
      )
    }));
    this.saveTasksToStorage();
  }

  deleteTask(taskId: string): void {
    if (!this.currentUserId) {
      console.error('Cannot delete task: No user is logged in');
      return;
    }

    this.tasks.update(tasks => {
      const userTasks = tasks[this.currentUserId!] || [];
      const taskToDelete = userTasks.find(task => task.id === taskId);
      
      if (taskToDelete && taskToDelete.userId !== this.currentUserId) {
        console.error('Cannot delete task: Task does not belong to current user');
        return tasks;
      }
      
      return {
        ...tasks,
        [this.currentUserId!]: userTasks.filter(task => task.id !== taskId)
      };
    });
    this.saveTasksToStorage();
  }


  toggleTaskStatus(taskId: string): void {
    if (!this.currentUserId) {
      console.error('Cannot toggle task status: No user is logged in');
      return;
    }

    this.tasks.update(tasks => {
      const userTasks = tasks[this.currentUserId!] || [];
      const taskToToggle = userTasks.find(task => task.id === taskId);
      
      if (!taskToToggle) {
        console.error('Task not found');
        return tasks;
      }
      
      if (taskToToggle.userId !== this.currentUserId) {
        console.error('Cannot toggle task status: Task does not belong to current user');
        return tasks;
      }
      
      const updatedTasks = userTasks.map(task => {
        if (task.id === taskId) {
          const newStatus: 'pending' | 'in-progress' | 'completed' = 
            task.status === 'completed' ? 'pending' : 'completed';
          return {
            ...task,
            status: newStatus,
            completedAt: newStatus === 'completed' ? new Date() : null,
            updatedAt: new Date(),
            userId: this.currentUserId! // Ensure userId is preserved
          } as Task;
        }
        return task;
      });

      return {
        ...tasks,
        [this.currentUserId!]: updatedTasks
      };
    });
  }

  // Filtering
  setFilter(filterUpdate: Partial<TaskFilter>): void {
    this.filter.update(currentFilter => ({
      ...currentFilter,
      ...filterUpdate
    }));
  }

  clearFilter(): void {
    this.filter.set({});
  }

  getCurrentFilter(): TaskFilter {
    return this.filter();
  }

  // Private methods
  private applyFilters(tasks: Task[], filter: TaskFilter): Task[] {
    if (!tasks) return [];
    let filteredTasks = [...tasks];

    // Apply search filter
    if (filter.search) {
      const searchTerm = filter.search.toLowerCase();
      filteredTasks = filteredTasks.filter(task =>
        task.title.toLowerCase().includes(searchTerm) ||
        task.description.toLowerCase().includes(searchTerm) ||
        task.category.toLowerCase().includes(searchTerm) ||
        task.tags.some(tag => tag.toLowerCase().includes(searchTerm))
      );
    }

    // Apply priority filter
    if (filter.priority) {
      filteredTasks = filteredTasks.filter(task => task.priority === filter.priority);
    }

    // Apply status filter
    if (filter.status) {
      filteredTasks = filteredTasks.filter(task => task.status === filter.status);
    }

    // Apply category filter
    if (filter.category) {
      filteredTasks = filteredTasks.filter(task => task.category === filter.category);
    }

    // Apply view filter
    if (filter.view) {
      const today = new Date();
      const startOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
      const endOfDay = new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);
      const startOfWeek = new Date(startOfDay.getTime() - today.getDay() * 24 * 60 * 60 * 1000);
      const endOfWeek = new Date(startOfWeek.getTime() + 7 * 24 * 60 * 60 * 1000);

      switch (filter.view) {
        case 'today':
          filteredTasks = filteredTasks.filter(task =>
            task.dueDate && task.dueDate >= startOfDay && task.dueDate < endOfDay
          );
          break;
        case 'week':
          filteredTasks = filteredTasks.filter(task =>
            task.dueDate && task.dueDate >= startOfWeek && task.dueDate < endOfWeek
          );
          break;
        case 'overdue':
          filteredTasks = filteredTasks.filter(task =>
            task.dueDate && task.dueDate < startOfDay && task.status !== 'completed'
          );
          break;
      }
    }

    // Sort by priority and due date
    filteredTasks.sort((a, b) => {
      const priorityOrder = { high: 3, medium: 2, low: 1 };
      const priorityDiff = priorityOrder[b.priority] - priorityOrder[a.priority];
      
      if (priorityDiff !== 0) return priorityDiff;
      
      if (a.dueDate && b.dueDate) {
        return a.dueDate.getTime() - b.dueDate.getTime();
      }
      
      if (a.dueDate) return -1;
      if (b.dueDate) return 1;
      
      return b.createdAt.getTime() - a.createdAt.getTime();
    });

    return filteredTasks;
  }

  private calculateStats(tasks: Task[]): TaskStats {
    const total = tasks.length;
    const pending = tasks.filter(task => task.status === 'pending').length;
    const inProgress = tasks.filter(task => task.status === 'in-progress').length;
    const completed = tasks.filter(task => task.status === 'completed').length;
    const overdue = tasks.filter(task => {
      if (!task.dueDate || task.status === 'completed') return false;
      const today = new Date();
      const startOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
      return task.dueDate < startOfDay;
    }).length;

    return {
      total,
      pending,
      inProgress,
      completed,
      overdue,
      completionRate: total > 0 ? Math.round((completed / total) * 100) : 0
    };
  }

  private getUniqueCategories(tasks: Task[]): string[] {
    const categories = new Set<string>();
    tasks.forEach(task => {
      if (task.category) {
        categories.add(task.category);
      }
    });
    return Array.from(categories).sort();
  }

  private generateId(): string {
    return Math.random().toString(36).substr(2, 9);
  }

  // Local Storage Operations
  private loadTasksFromStorage(): void {
    console.log('TaskService: Loading tasks from storage...');
    
    try {
      // Check if we can access localStorage
      if (typeof localStorage === 'undefined') {
        console.warn('localStorage is not available');
        this.tasks.set({});
        return;
      }
      
      const savedTasks = localStorage.getItem('tasks');
      if (!savedTasks) {
        console.log('TaskService: No tasks found in storage, initializing empty tasks');
        this.tasks.set({});
        return;
      }

      let tasksData: Record<string, any[]>;
      try {
        tasksData = JSON.parse(savedTasks);
        console.log('TaskService: Parsed tasks data from storage');
      } catch (parseError) {
        console.error('TaskService: Error parsing tasks from storage:', parseError);
        this.tasks.set({});
        return;
      }

      // Convert string dates back to Date objects for all users' tasks
      const processedTasks: Record<string, Task[]> = {};
      
      for (const userId in tasksData) {
        if (tasksData.hasOwnProperty(userId) && Array.isArray(tasksData[userId])) {
          console.log(`TaskService: Processing ${tasksData[userId].length} tasks for user ${userId}`);
          
          processedTasks[userId] = tasksData[userId]
            .map((task: any) => {
              try {
                return {
                  id: task.id || this.generateId(),
                  title: task.title || 'Untitled Task',
                  description: task.description || '',
                  status: task.status || 'pending',
                  priority: task.priority || 'medium',
                  category: task.category || 'general',
                  tags: Array.isArray(task.tags) ? task.tags : [],
                  dueDate: task.dueDate ? new Date(task.dueDate) : null,
                  reminderTime: task.reminderTime ? new Date(task.reminderTime) : null,
                  createdAt: task.createdAt ? new Date(task.createdAt) : new Date(),
                  updatedAt: task.updatedAt ? new Date(task.updatedAt) : new Date(),
                  completedAt: task.completedAt ? new Date(task.completedAt) : null,
                  userId: task.userId || userId, // Use the task's userId or the current userId
                  notes: task.notes || ''
                };
              } catch (taskError) {
                console.error('TaskService: Error processing task:', task, 'Error:', taskError);
                return null;
              }
            })
            .filter((task: Task | null): task is Task => task !== null) as Task[]; // Filter out any null tasks and cast to Task[]
        }
      }
      
      // Update the tasks signal with all users' tasks
      this.tasks.set(processedTasks);
      console.log('TaskService: Successfully loaded tasks for all users');
      
      // Log the current user's tasks if available
      if (this.currentUserId && processedTasks[this.currentUserId]) {
        console.log(`TaskService: Current user (${this.currentUserId}) has ${processedTasks[this.currentUserId].length} tasks`);
      } else if (this.currentUserId) {
        console.log(`TaskService: No tasks found for current user (${this.currentUserId})`);
      }
    } catch (error) {
      console.error('TaskService: Error loading tasks from localStorage:', error);
      this.tasks.set({});
    }
  }

  private saveTasksToStorage(): void {
    console.log('TaskService: Saving tasks to storage...');
    
    try {
      // Check if we can access localStorage
      if (typeof localStorage === 'undefined') {
        console.warn('localStorage is not available');
        return;
      }
      
      // Get the current state of all tasks
      const currentState = this.tasks();
      console.log('TaskService: Current tasks state before saving:', currentState);
      
      // If there's no current user, we'll still save all tasks
      if (!this.currentUserId) {
        console.log('TaskService: No current user ID, but will still save all tasks');
      }
      
      // Prepare tasks for storage by serializing dates
      const tasksToSave: Record<string, any[]> = {};
      
      for (const userId in currentState) {
        if (currentState.hasOwnProperty(userId) && Array.isArray(currentState[userId])) {
          console.log(`TaskService: Preparing ${currentState[userId].length} tasks for user ${userId} to save`);
          
          tasksToSave[userId] = currentState[userId].map(task => {
            try {
              return {
                ...task,
                // Convert Date objects to ISO strings for storage
                createdAt: task.createdAt.toISOString(),
                updatedAt: task.updatedAt.toISOString(),
                dueDate: task.dueDate ? task.dueDate.toISOString() : null,
                reminderTime: task.reminderTime ? task.reminderTime.toISOString() : null,
                completedAt: task.completedAt ? task.completedAt.toISOString() : null
              };
            } catch (error) {
              console.error('TaskService: Error serializing task:', task, 'Error:', error);
              return null;
            }
          }).filter((task): task is any => task !== null);
        }
      }
      
      // Save to localStorage
      try {
        const serializedTasks = JSON.stringify(tasksToSave);
        localStorage.setItem('tasks', serializedTasks);
        console.log('TaskService: Successfully saved tasks to storage');
        
        // Verify the save was successful
        const savedTasks = localStorage.getItem('tasks');
        if (savedTasks) {
          console.log('TaskService: Verified tasks were saved successfully');
        } else {
          console.error('TaskService: Failed to verify tasks were saved');
        }
      } catch (saveError) {
        console.error('TaskService: Error saving tasks to localStorage:', saveError);
      }
    } catch (error) {
      console.error('TaskService: Unexpected error in saveTasksToStorage:', error);
    }
  }

  private getEmptyStats(): TaskStats {
    return {
      total: 0,
      pending: 0,
      inProgress: 0,
      completed: 0,
      overdue: 0,
      completionRate: 0
    };
  }
}
