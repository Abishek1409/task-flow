import { randomBytes } from 'node:crypto';
import { handler, json, sessionCookie } from '../_lib/http';
import { DEMO_TTL, ServerUser, buildAvatar, createSession, defaultPreferences, hashPassword, ipLimit, keys, newUserId, toPublic } from '../_lib/auth';
import { store } from '../_lib/store';

/** Throwaway demo account with a random password; every key it creates expires after 24 h. */
export const POST = handler(async req => {
  await ipLimit(req, 'demo', 10, 3600);
  const id = newUserId();
  const email = `demo-${id.slice(0, 8)}@demo.taskflow.invalid`;
  const now = new Date().toISOString();
  const user: ServerUser = {
    id, email, username: 'demo', firstName: 'Demo', lastName: 'User', isDemo: true,
    avatar: buildAvatar('Demo', 'User'), createdAt: now, lastLoginAt: now,
    preferences: defaultPreferences(),
    pw: await hashPassword(randomBytes(24).toString('base64url'))
  };
  await store().set(keys.user(id), JSON.stringify(user), DEMO_TTL);
  await store().set(keys.email(email), id, DEMO_TTL);
  const session = await createSession(user, false);
  await store().expire(keys.userSessions(id), DEMO_TTL);
  return json({ user: toPublic(user) }, 201, { 'Set-Cookie': sessionCookie(session.token, session.maxAge) });
});
