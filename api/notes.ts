import { handler, json, readText, HttpError } from './_lib/http';
import { keys, rateLimit, requireUser } from './_lib/auth';
import { NOTE_LIMITS, StoredNotes, loadNotes, normalizeNotebook, normalizePage } from './_lib/notes';
import { store } from './_lib/store';

/** GET: the signed in user's pages and notebooks with the revision number. */
export const GET = handler(async req => {
  const { user } = await requireUser(req);
  return json(await loadNotes(user.id));
});

/**
 * PUT: replace the workspace. Same optimistic concurrency as tasks: the client sends the revision
 * it last saw and gets 409 with the newer copy when another device saved first.
 */
export const PUT = handler(async req => {
  const { user } = await requireUser(req);
  await rateLimit('notes-write', user.id, 600, 600);
  const text = await readText(req, NOTE_LIMITS.maxBody);
  let body: { rev?: unknown; pages?: unknown; notebooks?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
  if (!Array.isArray(body.pages) || !Array.isArray(body.notebooks)) throw new HttpError(400, 'pages and notebooks must be arrays');
  if (body.pages.length > NOTE_LIMITS.maxPages) throw new HttpError(400, `You can keep at most ${NOTE_LIMITS.maxPages} pages.`);
  if (body.notebooks.length > NOTE_LIMITS.maxNotebooks) throw new HttpError(400, `You can keep at most ${NOTE_LIMITS.maxNotebooks} notebooks.`);

  const current = await loadNotes(user.id);
  if (body.rev !== current.rev) throw new HttpError(409, 'Your notes changed on another device.', { current });

  const pages = dedupe(body.pages.map(normalizePage));
  const ids = new Set(pages.map(p => p['id'] as string));
  // A page whose parent no longer exists moves to the top level instead of disappearing.
  for (const p of pages) if (p['parentId'] && !ids.has(p['parentId'] as string)) p['parentId'] = null;
  const notebooks = dedupe(body.notebooks.map(normalizeNotebook));

  const next: StoredNotes = { rev: current.rev + 1, pages, notebooks };
  const ttl = user.isDemo ? Math.max(60, await store().ttl(keys.user(user.id))) : undefined;
  await store().set(keys.notes(user.id), JSON.stringify(next), ttl);
  return json({ rev: next.rev });
});

function dedupe(list: (Record<string, unknown> | null)[]): Record<string, unknown>[] {
  const seen = new Set<string>();
  const out: Record<string, unknown>[] = [];
  for (const item of list) {
    if (item && !seen.has(item['id'] as string)) {
      seen.add(item['id'] as string);
      out.push(item);
    }
  }
  return out;
}
