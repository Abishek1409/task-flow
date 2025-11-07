import { Injectable } from '@angular/core';
import { AuthService } from './auth.service';
import { 
  TaskStats, 
  DashboardWidget, 
  DashboardLayout, 
  UserActivity, 
  User,
  UserPreferences 
} from '../models/user.model';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

@Injectable({
  providedIn: 'root'
})
export class DashboardService {
  constructor(private authService: AuthService) {
    // Initialize dashboard for current user if not exists
    this.initializeUserDashboard();
  }
  
  private defaultLayout: DashboardLayout = {
    columns: 12,
    rowHeight: 30,
    widgets: [
      {
        id: 'taskStats',
        type: 'taskStats',
        position: { x: 0, y: 0, w: 6, h: 6 },
        visible: true
      },
      {
        id: 'recentTasks',
        type: 'recentTasks',
        position: { x: 6, y: 0, w: 6, h: 8 },
        visible: true
      },
      {
        id: 'recentActivity',
        type: 'recentActivity',
        position: { x: 0, y: 6, w: 12, h: 6 },
        visible: true
      }
    ]
  };


  /**
   * Initialize dashboard for the current user if it doesn't exist
   */
  /**
   * Initialize dashboard for the current user
   */
  private initializeUserDashboard(): void {
    this.authService.user$.subscribe((user: User | null) => {
      if (!user) return;
      
      // Initialize dashboard preferences if they don't exist
      if (!user.preferences.dashboard || !user.preferences.dashboard.layout?.widgets?.length) {
        this.resetDashboardLayout();
      }
    });
  }

  /**
   * Get the current user's dashboard layout
   */
  getDashboardLayout(): DashboardLayout {
    const user = this.authService.userValue;
    if (user?.preferences?.dashboard?.layout) {
      return user.preferences.dashboard.layout;
    }
    return { ...this.defaultLayout }; // Return a copy to prevent direct modification
  }

  updateDashboardLayout(layout: DashboardLayout): void {
    const user = this.authService.userValue;
    if (user) {
      const updatedUser = {
        ...user,
        preferences: {
          ...user.preferences,
          dashboard: {
            ...user.preferences.dashboard,
            layout
          }
        }
      };
      this.authService.updateUser(updatedUser);
    }
  }

  /**
   * Reset the dashboard layout to default for the current user
   */
  resetDashboardLayout(): void {
    const user = this.authService.userValue;
    if (!user) return;

    const updatedPrefs = {
      ...user.preferences,
      dashboard: {
        ...user.preferences.dashboard,
        layout: { ...this.defaultLayout }
      }
    };

    this.authService.updateUser({
      preferences: updatedPrefs
    });
  }

  getUserStats(): Observable<TaskStats> {
    return this.authService.user$.pipe(
      map((user: User | null) => {
        if (user?.stats?.tasks) {
          return user.stats.tasks;
        }
        return this.getDefaultStats();
      })
    );
  }

  getRecentActivities(limit = 10): Observable<UserActivity[]> {
    return this.authService.user$.pipe(
      map((user: User | null) => {
        const activities = user?.activityHistory || [];
        return activities
          .sort((a: UserActivity, b: UserActivity) => 
            b.timestamp.getTime() - a.timestamp.getTime()
          )
          .slice(0, limit);
      })
    );
  }

  addActivity(activity: Omit<UserActivity, 'timestamp'>): void {
    const user = this.authService.userValue;
    if (user) {
      const newActivity: UserActivity = {
        ...activity,
        timestamp: new Date()
      };
      
      const updatedUser = {
        ...user,
        activityHistory: [newActivity, ...(user.activityHistory || [])]
      };
      
      this.authService.updateUser(updatedUser);
    }
  }

  private getDefaultStats(): TaskStats {
    return {
      total: 0,
      completed: 0,
      inProgress: 0,
      overdue: 0
    };
  }

  updateTaskStats(updates: Partial<TaskStats>): void {
    const user = this.authService.userValue;
    if (user) {
      const updatedUser = {
        ...user,
        stats: {
          ...user.stats,
          tasks: {
            ...(user.stats?.tasks || this.getDefaultStats()),
            ...updates
          }
        }
      };
      this.authService.updateUser(updatedUser);
    }
  }

  trackDashboardVisit(): void {
    const user = this.authService.userValue;
    if (user) {
      const updatedUser = {
        ...user,
        lastActiveAt: new Date(),
        preferences: {
          ...user.preferences,
          lastDashboardVisit: new Date()
        }
      };
      this.authService.updateUser(updatedUser);
    }
  }
}
