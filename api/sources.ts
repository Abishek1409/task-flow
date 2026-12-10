import { randomBytes } from 'node:crypto';
import { handler, json, readJson, HttpError } from './_lib/http';
import { cleanText, keys, rateLimit, requireUser } from './_lib/auth';
import { NOTE_LIMITS, validId } from './_lib/notes';
import { store } from './_lib/store';

/**
 * Notebook sources: the text of documents a user adds to a notebook (pasted text or an uploaded
 * file the browser has already turned into text). Each source is stored under its own key so the
 * workspace document stays small, and the AI endpoint reads them on demand.
 */
export interface StoredSource {
  id: string;
  title: string;
  kind: 'text' | 'file';
  text: string;
  createdAt: string;
}

const MAX_BODY = NOTE_LIMITS.sourceText * 4 + 4096; // UTF-8 can use up to 4 bytes per character

function sourceText(v: unknown): string {
  if (typeof v !== 'string') return '';
  return v
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()
    .slice(0, NOTE_LIMITS.sourceText);
}

export const countWords = (text: string) => (text.match(/[\p{L}\p{N}]+/gu) ?? []).length;

/** GET ?id=: the full text of one source, so the reader panel can show it. */
export const GET = handler(async req => {
  const { user } = await requireUser(req);
  const id = new URL(req.url).searchParams.get('id');
  if (!validId(id)) throw new HttpError(400, 'Missing source id');
  const raw = await store().get(keys.source(user.id, id));
  if (!raw) throw new HttpError(404, 'This source no longer exists.');
  return json({ source: JSON.parse(raw) as StoredSource });
});

/** POST { title, text, kind }: save a new source and return its metadata. */
export const POST = handler(async req => {
  const { user } = await requireUser(req);
  await rateLimit('sources-write', user.id, 120, 3600);
  const body = await readJson(req, MAX_BODY);
  const text = sourceText(body['text']);
  if (countWords(text) < 3) throw new HttpError(400, 'This source has no readable text.');
  const existing = await store().smembers(keys.userSources(user.id));
  if (existing.length >= NOTE_LIMITS.maxSourcesPerUser) {
    throw new HttpError(400, `You can keep at most ${NOTE_LIMITS.maxSourcesPerUser} sources. Remove some first.`);
  }
  const source: StoredSource = {
    id: randomBytes(12).toString('base64url'),
    title: cleanText(body['title'], NOTE_LIMITS.sourceTitle) || 'Untitled source',
    kind: body['kind'] === 'file' ? 'file' : 'text',
    text,
    createdAt: new Date().toISOString()
  };
  const ttl = user.isDemo ? Math.max(60, await store().ttl(keys.user(user.id))) : undefined;
  await store().set(keys.source(user.id, source.id), JSON.stringify(source), ttl);
  await store().sadd(keys.userSources(user.id), source.id);
  if (ttl) await store().expire(keys.userSources(user.id), ttl);
  const { text: _text, ...meta } = source;
  return json({ source: { ...meta, words: countWords(text), enabled: true } }, 201);
});

/** DELETE ?id=: remove a source for good. */
export const DELETE = handler(async req => {
  const { user } = await requireUser(req);
  const id = new URL(req.url).searchParams.get('id');
  if (!validId(id)) throw new HttpError(400, 'Missing source id');
  await store().del(keys.source(user.id, id));
  await store().srem(keys.userSources(user.id), id);
  return json({ ok: true });
});
