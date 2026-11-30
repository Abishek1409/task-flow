import { cleanText } from './auth';

/** Mirrors src/app/models/task.model.ts TASK_LIMITS: the server never trusts the client's validation. */
export const LIMITS = {
  title: 100, description: 500, category: 50, tag: 30, maxTags: 10, notes: 300,
  subtask: 120, maxSubtasks: 20, maxMinutes: 60 * 24 * 7, maxTasks: 1000, maxBody: 900_000
};
const PRIORITIES = ['low', 'medium', 'high'];
const STATUSES = ['pending', 'in-progress', 'completed'];
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
const validId = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v) && !RESERVED.has(v);

export interface StoredTasks {
  rev: number;
  tasks: Record<string, unknown>[];
}

function date(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(v as string);
  return isNaN(d.getTime()) || d.getFullYear() < 1970 || d.getFullYear() > 9999 ? null : d.toISOString();
}

function minutes(v: unknown): number | undefined {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.round(n), LIMITS.maxMinutes) : undefined;
}

export function normalizeTask(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, any>;
  const title = cleanText(t['title'], LIMITS.title);
  if (!title || !validId(t['id'])) return null;
  const tags = Array.isArray(t['tags'])
    ? [...new Set(t['tags'].map((x: unknown) => cleanText(x, LIMITS.tag).replace(/^#/, '')).filter(Boolean))].slice(0, LIMITS.maxTags)
    : [];
  const subtasks = Array.isArray(t['subtasks'])
    ? t['subtasks'].slice(0, LIMITS.maxSubtasks)
        .map((s: any) => ({
          id: validId(s?.id) ? s.id : null,
          title: cleanText(s?.title, LIMITS.subtask),
          done: s?.done === true
        }))
        .filter((s: { id: string | null; title: string }) => s.id && s.title)
    : [];
  return {
    id: t['id'],
    title,
    description: cleanText(t['description'], LIMITS.description),
    priority: PRIORITIES.includes(t['priority']) ? t['priority'] : 'medium',
    status: STATUSES.includes(t['status']) ? t['status'] : 'pending',
    category: cleanText(t['category'], LIMITS.category) || 'General',
    tags,
    dueDate: date(t['dueDate']),
    reminderTime: date(t['reminderTime']),
    createdAt: date(t['createdAt']) ?? new Date().toISOString(),
    updatedAt: date(t['updatedAt']) ?? new Date().toISOString(),
    completedAt: date(t['completedAt']),
    estimatedTime: minutes(t['estimatedTime']),
    actualTime: minutes(t['actualTime']),
    notes: cleanText(t['notes'], LIMITS.notes),
    subtasks,
    pinned: t['pinned'] === true
  };
}
