export interface User {
  id: string;
  email: string;
  username: string;
  firstName: string;
  lastName: string;
  avatar?: string;
  createdAt: Date;
  lastLoginAt: Date;
  lastActiveAt: Date;
  preferences: UserPreferences;
  stats: {
    tasks: TaskStats;
    streak: number;
    productivityScore: number;
  };
  activityHistory: UserActivity[];
  recentProjects: string[];
  favoriteViews: string[];
}

export interface TaskStats {
  total: number;
  completed: number;
  inProgress: number;
  overdue: number;
}

export interface DashboardWidget {
  id: string;
  type: 'recentTasks' | 'taskStats' | 'calendar' | 'recentActivity' | 'priorityTasks';
  position: { x: number; y: number; w: number; h: number };
  visible: boolean;
}

export interface DashboardLayout {
  widgets: DashboardWidget[];
  columns: number;
  rowHeight: number;
}

export interface UserActivity {
  type: 'taskCreated' | 'taskCompleted' | 'taskUpdated' | 'login' | 'logout';
  taskId?: string;
  taskTitle?: string;
  timestamp: Date;
  details?: Record<string, any>;
}

export interface UserPreferences {
  theme: 'light' | 'dark' | 'auto';
  /** BCP-47 language for voice input, e.g. en-IN, ta-IN. */
  voiceLanguage: string;
  /** whisper = record then transcribe on the server (accurate); browser = live built-in recognition. */
  voiceEngine: 'whisper' | 'browser';
  notifications: {
    email: boolean;
    push: boolean;
    reminders: boolean;
  };
  defaultView: 'all' | 'today' | 'week' | 'overdue';
  defaultPriority: 'low' | 'medium' | 'high';
  dashboard?: {
    layout: DashboardLayout;
    quickActions: string[];
    recentItemsLimit: number;
    showCompletedTasks: boolean;
  };
  lastDashboardVisit?: Date;
}

export interface LoginCredentials {
  email: string;
  password: string;
  rememberMe?: boolean;
}

export interface RegisterData {
  email: string;
  username: string;
  firstName: string;
  lastName: string;
  password: string;
  confirmPassword: string;
}

export interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
}


/**
 * Shape of a user record at rest in localStorage. Credentials and session data live only here,
 * never on the in-memory `User` exposed to components.
 */
export interface StoredUser extends User {
  passwordHash?: string;
  passwordSalt?: string;
  passwordIterations?: number;
  /** Legacy base64 "hash" from older versions; migrated to PBKDF2 on next successful login. */
  password?: string;
  sessionTokenHash?: string;
  sessionExpiresAt?: string;
  isDemo?: boolean;
}

export interface ProfileUpdate {
  firstName?: string;
  lastName?: string;
  username?: string;
  email?: string;
  avatar?: string;
}
