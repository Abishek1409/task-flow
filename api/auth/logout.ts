import { handler, json, clearSessionCookie } from '../_lib/http';
import { endSession } from '../_lib/auth';

export const POST = handler(async req => {
  await endSession(req);
  return json({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie() });
});
