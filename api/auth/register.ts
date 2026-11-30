import { handler, json, readJson, sessionCookie, HttpError } from '../_lib/http';
import {
  ServerUser, buildAvatar, cleanText, createSession, defaultPreferences, hashPassword, ipLimit, keys,
  newUserId, normalizeEmail, passwordProblems, toPublic, validEmail, validUsername
} from '../_lib/auth';
import { store } from '../_lib/store';

export const POST = handler(async req => {
  await ipLimit(req, 'register', 10, 3600);
  const body = await readJson(req);
  const email = normalizeEmail(body['email']);
  const firstName = cleanText(body['firstName'], 50);
  const lastName = cleanText(body['lastName'], 50);
  const username = cleanText(body['username'], 30);
  const password = body['password'];

  if (!validEmail(email)) throw new HttpError(400, 'Please enter a valid email address.');
  if (!firstName || !lastName) throw new HttpError(400, 'First and last name are required.');
  if (!validUsername(username)) throw new HttpError(400, 'Username must be 3–30 letters, numbers, dots, dashes or underscores.');
  const problem = passwordProblems(password);
  if (problem) throw new HttpError(400, problem);

  const id = newUserId();
  // SET NX claims the email atomically, so two sign-ups with one email cannot both succeed.
  if (!(await store().setNx(keys.email(email), id))) {
    throw new HttpError(409, 'An account with this email already exists. Try signing in.');
  }
  const now = new Date().toISOString();
  const user: ServerUser = {
    id, email, username, firstName, lastName,
    avatar: buildAvatar(firstName, lastName),
    createdAt: now, lastLoginAt: now,
    preferences: defaultPreferences(),
    pw: await hashPassword(password as string)
  };
  await store().set(keys.user(id), JSON.stringify(user));
  const session = await createSession(user, body['rememberMe'] === true);
  return json({ user: toPublic(user) }, 201, { 'Set-Cookie': sessionCookie(session.token, session.maxAge) });
});
