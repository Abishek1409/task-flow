import { Injectable, NgZone, inject } from '@angular/core';
import { AuthService } from './auth.service';
import { TaskService } from './task.service';
import { ToastService } from './toast.service';

const REMINDED_KEY = 'tf_reminded';

/**
 * Fires in-app (and, if the user allowed it, system) notifications when a task's reminder time
 * passes. Runs only while the app is open; there is no server to push reminders.
 */
@Injectable({ providedIn: 'root' })
export class ReminderService {
  private auth = inject(AuthService);
  private tasks = inject(TaskService);
  private toast = inject(ToastService);
  private zone = inject(NgZone);

  constructor() {
    this.zone.runOutsideAngular(() => setInterval(() => this.zone.run(() => this.check()), 30_000));
  }

  /** Ask for system notification permission (must be triggered by a user gesture). */
  async requestPermission(): Promise<NotificationPermission> {
    if (!('Notification' in window)) return 'denied';
    return Notification.requestPermission();
  }

  private check(): void {
    const user = this.auth.user();
    if (!user || !user.preferences.notifications.reminders) return;

    const now = Date.now();
    const reminded = this.readReminded();
    for (const task of this.tasks.allTasks()) {
      const at = task.reminderTime?.getTime();
      // Fire once per task+time, and skip reminders more than a day old (e.g. after a long absence).
      const key = `${task.id}@${at}`;
      if (!at || at > now || now - at > 86_400_000 || task.status === 'completed' || reminded.has(key)) continue;
      reminded.add(key);
      this.toast.show(`⏰ Reminder: ${task.title}`, 'warning', {
        duration: 10_000,
        actionLabel: 'Done',
        action: () => this.tasks.setStatus(task.id, 'completed')
      });
      if (user.preferences.notifications.push && 'Notification' in window && Notification.permission === 'granted') {
        // Title/body are rendered as plain text by the OS, never as HTML.
        new Notification('TaskFlow reminder', { body: task.title, tag: key });
      }
    }
    sessionStorage.setItem(REMINDED_KEY, JSON.stringify([...reminded].slice(-200)));
  }

  private readReminded(): Set<string> {
    try {
      const list = JSON.parse(sessionStorage.getItem(REMINDED_KEY) ?? '[]');
      return new Set(Array.isArray(list) ? list.filter(v => typeof v === 'string') : []);
    } catch {
      return new Set();
    }
  }
}
