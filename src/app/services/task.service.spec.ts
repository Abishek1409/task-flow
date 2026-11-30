import { TestBed } from '@angular/core/testing';
import { TaskService } from './task.service';

describe('TaskService', () => {
  let svc: TaskService;

  beforeEach(() => {
    localStorage.clear();
    svc = TestBed.inject(TaskService);
    svc.setCurrentUser('user-a');
  });

  it('only creates tasks for the signed-in user', () => {
    expect(svc.addTask({ title: 'Mine' }, 'user-b')).toBeNull();
    expect(svc.addTask({ title: 'Mine' })?.userId).toBe('user-a');
  });

  it('coerces invalid enums and strips oversized fields', () => {
    const t = svc.addTask({ title: 'x'.repeat(500), priority: 'evil' as any, status: '<script>' as any })!;
    expect(t.title.length).toBe(100);
    expect(t.priority).toBe('medium');
    expect(t.status).toBe('pending');
  });

  it('ignores prototype-pollution keys in stored data', () => {
    localStorage.setItem('tasks', '{"__proto__":[{"title":"evil"}],"user-a":[{"title":"ok"}]}');
    svc.setCurrentUser(null);
    svc.setCurrentUser('user-a');
    expect(svc.allTasks().map(t => t.title)).toEqual(['ok']);
    expect(({} as any).title).toBeUndefined();
  });

  it('round-trips export/import with new ids and rejects foreign files', () => {
    const original = svc.addTask({ title: 'Export me', tags: ['a'] })!;
    const json = svc.exportTasks();
    expect(json).not.toContain('user-a');
    expect(svc.importTasks(json)).toEqual({ imported: 1, skipped: 0 });
    const ids = svc.allTasks().map(t => t.id);
    expect(new Set(ids).size).toBe(2);
    expect(ids).toContain(original.id);
    expect(() => svc.importTasks('{"tasks":[]}')).toThrowError(/not a TaskFlow export/);
    expect(() => svc.importTasks('not json')).toThrowError(/not valid JSON/);
  });

  it('supports delete + undo', () => {
    const t = svc.addTask({ title: 'Temp' })!;
    const removed = svc.deleteTask(t.id)!;
    expect(svc.allTasks().length).toBe(0);
    svc.restoreTask(removed);
    expect(svc.allTasks().length).toBe(1);
  });

  it('cycles status and records completion time', () => {
    const t = svc.addTask({ title: 'Cycle' })!;
    svc.cycleStatus(t.id);
    expect(svc.allTasks()[0].status).toBe('in-progress');
    svc.cycleStatus(t.id);
    expect(svc.allTasks()[0].completedAt).toBeInstanceOf(Date);
  });
});
