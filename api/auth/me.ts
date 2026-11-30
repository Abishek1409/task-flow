import { handler, json, readJson, HttpError } from '../_lib/http';
import {
  cleanText, currentSession, isSafeAvatar, keys, normalizeEmail, requireUser, sanitizePreferences, saveUser,
  toPublic, validEmail, validUsername
} from '../_lib/auth';
import { store } from '../_lib/store';

/** GET: the signed-in user, or `null` when signed out. */
export const GET = handler(async req => {
  const s = await currentSession(req);
  return json({ user: s ? toPublic(s.user) : null });
});

/** PATCH: update whitelisted profile fields and preferences. Credentials cannot be changed here. */
export const PATCH = handler(async req => {
  const { user } = await requireUser(req);
  const body = await readJson(req);

  if ('firstName' in body) user.firstName = cleanText(body['firstName'], 50) || user.firstName;
  if ('lastName' in body) user.lastName = cleanText(body['lastName'], 50) || user.lastName;
  if ('username' in body) {
    const username = cleanText(body['username'], 30);
    if (!validUsername(username)) throw new HttpError(400, 'Username must be 3–30 letters, numbers, dots, dashes or underscores.');
    user.username = username;
  }
  if ('avatar' in body && isSafeAvatar(body['avatar'])) user.avatar = body['avatar'];
  if ('preferences' in body) user.preferences = sanitizePreferences(body['preferences'], user.preferences);
  if ('email' in body) {
    const email = normalizeEmail(body['email']);
    if (email !== user.email) {
      if (user.isDemo) throw new HttpError(400, 'Demo accounts cannot change email.');
      if (!validEmail(email)) throw new HttpError(400, 'Please enter a valid email address.');
      if (!(await store().setNx(keys.email(email), user.id))) throw new HttpError(409, 'That email is already used by another account.');
      await store().del(keys.email(user.email));
      user.email = email;
    }
  }
  await saveUser(user);
  return json({ user: toPublic(user) });
});
