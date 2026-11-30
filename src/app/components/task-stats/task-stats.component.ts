import { Component, Input } from '@angular/core';
import { TaskStats } from '../../models/task.model';
import { CountUpDirective } from '../../directives/count-up.directive';
import { IconComponent } from '../icon/icon.component';

@Component({
  selector: 'app-task-stats',
  standalone: true,
  imports: [CountUpDirective, IconComponent],
  templateUrl: './task-stats.component.html',
  styleUrl: './task-stats.component.css'
})
export class TaskStatsComponent {
  @Input({ required: true }) stats!: TaskStats;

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
