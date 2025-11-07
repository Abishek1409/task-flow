export interface Task {
  id: string;
  userId: string; // Add userId to associate tasks with users
  title: string;
  description: string;
  priority: 'low' | 'medium' | 'high';
  status: 'pending' | 'in-progress' | 'completed';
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
}

export interface TaskFilter {
  search?: string;
  priority?: 'low' | 'medium' | 'high';
  status?: 'pending' | 'in-progress' | 'completed';
  category?: string;
  view?: 'all' | 'today' | 'week' | 'overdue';
}

export interface TaskStats {
  total: number;
  pending: number;
  inProgress: number;
  completed: number;
  overdue: number;
  completionRate: number;
}
