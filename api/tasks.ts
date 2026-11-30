import { handler, json, readText, HttpError } from './_lib/http';
import { keys, rateLimit, requireUser } from './_lib/auth';
import { LIMITS, StoredTasks, normalizeTask } from './_lib/tasks';
import { store } from './_lib/store';

async function load(userId: string): Promise<StoredTasks> {
  const raw = await store().get(keys.tasks(userId));
  return raw ? (JSON.parse(raw) as StoredTasks) : { rev: 0, tasks: [] };
}

/** GET: the signed-in user's tasks and their revision number. */
export const GET = handler(async req => {
  const { user } = await requireUser(req);
  return json(await load(user.id));
});

/**
 * PUT: replace the task list. The client sends the revision it last saw; if another device saved
 * in between, the server answers 409 with the newer list instead of silently overwriting it.
 * Ownership comes from the session, never from the body.
 */
export const PUT = handler(async req => {
  const { user } = await requireUser(req);
  await rateLimit('tasks-write', user.id, 300, 600);
  const text = await readText(req, LIMITS.maxBody);
  let body: { rev?: unknown; tasks?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
  if (!Array.isArray(body.tasks)) throw new HttpError(400, 'tasks must be an array');
  if (body.tasks.length > LIMITS.maxTasks) throw new HttpError(400, `You can keep at most ${LIMITS.maxTasks} tasks.`);

  const current = await load(user.id);
  if (body.rev !== current.rev) throw new HttpError(409, 'Your tasks changed on another device.', { current });

  const seen = new Set<string>();
  const tasks: Record<string, unknown>[] = [];
  for (const raw of body.tasks) {
    const t = normalizeTask(raw);
    if (t && !seen.has(t['id'] as string)) {
      seen.add(t['id'] as string);
      tasks.push(t);
    }
  }
  const next: StoredTasks = { rev: current.rev + 1, tasks };
  const ttl = user.isDemo ? Math.max(60, await store().ttl(keys.user(user.id))) : undefined;
  await store().set(keys.tasks(user.id), JSON.stringify(next), ttl);
  return json({ rev: next.rev });
});
