import { TestBed } from '@angular/core/testing';
import { TaskService } from './task.service';
import { ApiError, ApiService } from './api.service';

/** In-memory stand-in for the /api/tasks endpoint, including the 409 conflict rule. */
class FakeApi {
  rev = 0;
  stored: any[] = [];
  puts = 0;
  async get<T>(): Promise<T> {
    return { rev: this.rev, tasks: this.stored } as T;
  }
  async put<T>(_path: string, body: { rev: number; tasks: any[] }): Promise<T> {
    if (body.rev !== this.rev) throw new ApiError(409, 'conflict', { current: { rev: this.rev, tasks: this.stored } });
    this.puts++;
    this.stored = JSON.parse(JSON.stringify(body.tasks));
    this.rev++;
    return { rev: this.rev } as T;
  }
  async request<T>(_m: string, path: string, body: any): Promise<T> {
    return this.put<T>(path, body);
  }
}

describe('TaskService', () => {
  let svc: TaskService;
  let api: FakeApi;

  beforeEach(async () => {
    api = new FakeApi();
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: api }] });
    svc = TestBed.inject(TaskService);
    await svc.setCurrentUser('user-a');
  });

  it('only creates tasks for the signed-in user', () => {
    expect(svc.addTask({ title: 'Mine' }, 'user-b')).toBeNull();
    expect(svc.addTask({ title: 'Mine' })?.userId).toBe('user-a');
  });

  it('coerces invalid enums and clamps oversized fields', () => {
    const t = svc.addTask({ title: 'x'.repeat(500), priority: 'evil' as any, status: '<script>' as any })!;
    expect(t.title.length).toBe(100);
    expect(t.priority).toBe('medium');
    expect(t.status).toBe('pending');
  });

  it('saves to the server and never sends userId', async () => {
    svc.addTask({ title: 'Sync me' });
    await svc.flush();
    expect(api.puts).toBe(1);
    expect(api.stored[0].title).toBe('Sync me');
    expect('userId' in api.stored[0]).toBeFalse();
  });

  it('sanitises tasks coming from the server', async () => {
    api.stored = [{ id: 'ok-1', title: 'fine' }, { id: '__proto__', title: 'bad id' }, { title: '' }, null];
    await svc.setCurrentUser(null);
    await svc.setCurrentUser('user-a');
    expect(svc.allTasks().map(t => t.title)).toEqual(['fine', 'bad id']);
    expect(svc.allTasks()[1].id).not.toBe('__proto__');
  });

  it('merges with another device on a 409 instead of overwriting', async () => {
    svc.addTask({ title: 'Local' });
    // Another device saved first.
    api.stored = [{ id: 'remote-1', title: 'Remote', updatedAt: new Date().toISOString() }];
    api.rev = 5;
    await svc.flush();
    expect(api.stored.map(t => t.title).sort()).toEqual(['Local', 'Remote']);
  });

  it('a local delete is not resurrected by a merge', async () => {
    const t = svc.addTask({ title: 'Delete me' })!;
    await svc.flush();
    svc.deleteTask(t.id);
    api.rev = 9; // remote moved on but still has the task
    await svc.flush();
    expect(api.stored.some(x => x.id === t.id)).toBeFalse();
  });

  it('round-trips export/import with new ids and rejects foreign files', () => {
    const original = svc.addTask({ title: 'Export me', tags: ['a'] })!;
    const json = svc.exportTasks();
    expect(json).not.toContain('user-a');
    expect(svc.importTasks(json)).toEqual({ imported: 1, skipped: 0 });
    expect(new Set(svc.allTasks().map(t => t.id)).size).toBe(2);
    expect(svc.allTasks().map(t => t.id)).toContain(original.id);
    expect(() => svc.importTasks('{"tasks":[]}')).toThrowError(/not a TaskFlow export/);
    expect(() => svc.importTasks('not json')).toThrowError(/not valid JSON/);
  });

  it('supports delete + undo and status cycling', () => {
    const t = svc.addTask({ title: 'Temp' })!;
    const removed = svc.deleteTask(t.id)!;
    expect(svc.allTasks().length).toBe(0);
    svc.restoreTask(removed);
    svc.cycleStatus(t.id);
    expect(svc.allTasks()[0].status).toBe('in-progress');
    svc.cycleStatus(t.id);
    expect(svc.allTasks()[0].completedAt).toBeInstanceOf(Date);
  });
});
