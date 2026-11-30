export type TaskPriority = 'low' | 'medium' | 'high';
export type TaskStatus = 'pending' | 'in-progress' | 'completed';
export type TaskView = 'all' | 'today' | 'week' | 'overdue';
export type TaskSort = 'smart' | 'dueDate' | 'priority' | 'created' | 'title';

export const TASK_PRIORITIES: readonly TaskPriority[] = ['low', 'medium', 'high'];
export const TASK_STATUSES: readonly TaskStatus[] = ['pending', 'in-progress', 'completed'];

/** Field limits enforced in the service layer, not only by `maxlength` in the templates. */
export const TASK_LIMITS = {
  title: 100,
  description: 500,
  category: 50,
  tag: 30,
  maxTags: 10,
  notes: 300,
  subtask: 120,
  maxSubtasks: 20,
  maxEstimatedMinutes: 60 * 24 * 7,
  maxTasksPerUser: 1000
} as const;

export interface Subtask {
  id: string;
  title: string;
  done: boolean;
}

export interface Task {
  id: string;
  userId: string;
  title: string;
  description: string;
  priority: TaskPriority;
  status: TaskStatus;
  dueDate: Date | null;
  reminderTime: Date | null;
  category: string;
  tags: string[];
  createdAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
  estimatedTime?: number; // in minutes
  actualTime?: number; // in minutes
  notes?: string;
  subtasks: Subtask[];
  pinned: boolean;
}

/** Fields a user can set when creating or editing a task. */
export type TaskInput = Pick<Task, 'title' | 'description' | 'priority' | 'status' | 'dueDate' |
  'reminderTime' | 'category' | 'tags' | 'estimatedTime' | 'notes' | 'subtasks' | 'pinned'>;

export interface TaskFilter {
  search?: string;
  priority?: TaskPriority;
  status?: TaskStatus;
  category?: string;
  view?: TaskView;
  sortBy?: TaskSort;
}

export interface TaskStats {
  total: number;
  pending: number;
  inProgress: number;
  completed: number;
  overdue: number;
  completionRate: number;
  dueToday: number;
}
