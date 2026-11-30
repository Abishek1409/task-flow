import { handler, json, readJson, sessionCookie, HttpError } from '../_lib/http';
import {
  burnTime, checkLockout, clearLoginFailures, createSession, ipLimit, keys, loadUser, normalizeEmail,
  recordLoginFailure, saveUser, toPublic, verifyPassword
} from '../_lib/auth';
import { store } from '../_lib/store';

export const POST = handler(async req => {
  await ipLimit(req, 'login', 30, 15 * 60);
  const body = await readJson(req);
  const email = normalizeEmail(body['email']);
  const password = typeof body['password'] === 'string' ? body['password'] : '';
  if (!email || !password || password.length > 128) throw new HttpError(400, 'Email and password are required.');

  await checkLockout(email);
  const id = await store().get(keys.email(email));
  const user = id ? await loadUser(id) : null;
  let ok = false;
  if (user) ok = await verifyPassword(password, user.pw);
  else await burnTime(password); // same timing for unknown emails
  if (!user || !ok) {
    await recordLoginFailure(email);
    // Same message for unknown email and wrong password: no account enumeration.
    throw new HttpError(401, 'Invalid email or password.');
  }

  await clearLoginFailures(email);
  user.lastLoginAt = new Date().toISOString();
  await saveUser(user);
  const session = await createSession(user, body['rememberMe'] === true);
  return json({ user: toPublic(user) }, 200, { 'Set-Cookie': sessionCookie(session.token, session.maxAge) });
});
