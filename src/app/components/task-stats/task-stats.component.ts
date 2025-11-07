import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TaskStats } from '../../models/task.model';

@Component({
  selector: 'app-task-stats',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './task-stats.component.html',
  styleUrl: './task-stats.component.css'
})
export class TaskStatsComponent {
  @Input() stats!: TaskStats;

  getCompletionColor(rate: number): string {
    if (rate >= 80) return '#10b981';
    if (rate >= 60) return '#f59e0b';
    if (rate >= 40) return '#f97316';
    return '#ef4444';
  }

  getProgressWidth(rate: number): string {
    return `${Math.min(rate, 100)}%`;
  }
}
