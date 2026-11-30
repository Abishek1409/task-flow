import { handler, json, readJson, clearSessionCookie, HttpError } from '../_lib/http';
import { keys, rateLimit, requireUser, revokeAllSessions, verifyPassword } from '../_lib/auth';
import { store } from '../_lib/store';

/** Permanently delete the account and its tasks. Needs the password. */
export const POST = handler(async req => {
  const { user } = await requireUser(req);
  await rateLimit('delete', user.id, 10, 3600);
  const body = await readJson(req);
  const password = typeof body['password'] === 'string' ? body['password'] : '';
  if (!(await verifyPassword(password, user.pw))) throw new HttpError(400, 'Password is incorrect.');
  await revokeAllSessions(user.id);
  await store().del(keys.user(user.id), keys.email(user.email), keys.tasks(user.id), keys.userSessions(user.id));
  return json({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie() });
});
