import { Injectable, signal } from '@angular/core';

export type ToastKind = 'success' | 'error' | 'info' | 'warning';

export interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
  actionLabel?: string;
  action?: () => void;
  duration: number;
}

@Injectable({ providedIn: 'root' })
export class ToastService {
  private nextId = 1;
  private timers = new Map<number, ReturnType<typeof setTimeout>>();
  readonly toasts = signal<Toast[]>([]);

  show(message: string, kind: ToastKind = 'info', options: { actionLabel?: string; action?: () => void; duration?: number } = {}): number {
    const toast: Toast = { id: this.nextId++, kind, message, duration: options.duration ?? 4000, ...options };
    // Keep at most 4 toasts on screen.
    this.toasts.update(list => [...list.slice(-3), toast]);
    this.timers.set(toast.id, setTimeout(() => this.dismiss(toast.id), toast.duration));
    return toast.id;
  }

  success(message: string, options?: { actionLabel?: string; action?: () => void; duration?: number }): number {
    return this.show(message, 'success', options);
  }

  error(message: string): number {
    return this.show(message, 'error', { duration: 6000 });
  }

  runAction(toast: Toast): void {
    toast.action?.();
    this.dismiss(toast.id);
  }

  dismiss(id: number): void {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.toasts.update(list => list.filter(t => t.id !== id));
  }
}
