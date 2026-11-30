import { handler, json, readJson, HttpError } from '../_lib/http';
import { hashPassword, passwordProblems, rateLimit, requireUser, revokeAllSessions, saveUser, verifyPassword } from '../_lib/auth';

/** Change password: needs the current one, and signs out every other device. */
export const POST = handler(async req => {
  const { user, hash } = await requireUser(req);
  await rateLimit('password', user.id, 10, 3600);
  const body = await readJson(req);
  const current = typeof body['currentPassword'] === 'string' ? body['currentPassword'] : '';
  const next = body['newPassword'];
  if (!current || !(await verifyPassword(current, user.pw))) throw new HttpError(400, 'Current password is incorrect.');
  const problem = passwordProblems(next);
  if (problem) throw new HttpError(400, problem);
  if (current === next) throw new HttpError(400, 'New password must be different.');
  user.pw = await hashPassword(next as string);
  await saveUser(user);
  await revokeAllSessions(user.id, hash);
  return json({ ok: true });
});
