# Security review and threat model

TaskFlow is an Angular app with a small API (Vercel Functions in `api/`) backed by Upstash Redis.
Accounts and tasks live on the server, so one login works on every device. The browser holds only
an `HttpOnly` session cookie. (Earlier versions stored everything in `localStorage`; on first sign-in
such an account is moved to the server and the local copy deleted.)

## Server-side controls (api/)

| Threat | Control |
|---|---|
| Stolen password database | scrypt (N=2^15, r=8, p=1), 16-byte salt per user, constant-time compare |
| Session theft by XSS | 256-bit random token in a `__Host-` cookie: `HttpOnly; Secure; SameSite=Lax`. Only its SHA-256 is stored. 12 h by default, 30 days with "keep me signed in" |
| CSRF | `SameSite=Lax`, a required `X-Requested-With: taskflow` header (forces a CORS preflight that is never approved), and an Origin-must-match-host check on every write |
| Brute force | Per-IP limit (30 logins / 15 min) and a per-account lockout with exponential back-off (30 s up to 15 min). Unknown emails still run scrypt, so timing doesn't reveal which accounts exist |
| Account enumeration | The same message for an unknown email and a wrong password |
| Broken access control | The user id always comes from the session, never the request body; every task route is scoped to it |
| Lost updates across devices | Optimistic revision numbers: a stale write gets 409 plus the newer list, and the client merges by `updatedAt` |
| Mass assignment | The profile PATCH whitelists fields; the password changes only through `/api/auth/password` (needs the current password; signs out other devices) |
| Oversized / malicious input | 16 KB JSON limit (900 KB for tasks, 4 MB for audio), the same field validation as the client, reserved ids rejected |
| Secrets | `GROQ_API_KEY` and the Redis token live only in Vercel environment variables; the browser never sees them. Errors are logged without bodies |
| Abuse of paid APIs | Transcription needs a session and is limited to 60 clips per user per hour; demo creation is limited per IP, and demo data expires after 24 h |


This review uses the checks Cloudflare applies to web apps: OWASP Top 10, security headers,
client-side storage, abuse and brute force, and supply chain. Each threat below lists what was
wrong, what changed, and the risk that is left.

## Trust boundaries

```
 Browser tab  ──(HTTPS, edge headers)──  Cloudflare Pages (static files only)
   │
   ├─ Angular app (trusted code)
   └─ localStorage / sessionStorage  ← readable and writable by anyone with access to this browser
                                       profile or any script running on the origin (treated as untrusted input)
```

## Findings and fixes

| # | Threat (category) | Before | Fix | Remaining risk |
|---|---|---|---|---|
| 1 | **Password storage** (A02 Cryptographic Failures) | `btoa(password)`, i.e. reversible base64 | PBKDF2-SHA256, 210,000 iterations, 16-byte random salt per user (Web Crypto). Old base64 records are re-hashed on the next successful login. | Anyone who can read the storage can still brute-force the hashes offline. PBKDF2 makes each guess expensive. |
| 2 | **Session handling** (A07 Auth Failures) | No token was ever created, so a refresh logged the user out. `authUser` (the whole user object) sat in `localStorage` for good. | 256-bit random token. Only its SHA-256 is stored with the user record. Sessions expire after 12 h, or 7 days with "remember me". A non-remembered session signs out after 30 min idle. Changing the password rotates the token. Logout clears the session in every tab. Old keys are removed on start-up. | A script running on the origin can read the token. Only `HttpOnly` cookies from a server avoid that. |
| 3 | **Brute force / credential stuffing** (A07) | Unlimited attempts | After 5 failures: lockout with exponential back-off (30 s, doubling up to 15 min). The message is the same for an unknown email and a wrong password. Unknown emails still run PBKDF2, so response timing doesn't reveal which accounts exist. | The counter lives in client storage, so it can be reset. **On a real backend, use Cloudflare WAF rate limiting plus Turnstile on `/login`.** |
| 4 | **Weak passwords** (A07) | 6 characters minimum | At least 10 characters, mixed case, a number and a symbol, plus a common-password blocklist. A live strength meter shows progress. | No breached-password (HIBP) check, because it needs the network. |
| 5 | **Hard-coded credentials** (A07) | Demo buttons used `demo123` / `password123` | The demo creates a throwaway account with a random password and sample tasks. The demo-registration button was removed. | None |
| 6 | **XSS** (A03 Injection) | Angular escapes output, but there was no CSP and avatar SVGs were built by unescaped string concatenation | Strict CSP: `script-src 'self'`, `object-src 'none'`, `base-uri 'self'`, plus **Trusted Types** at the edge. Avatars are rebuilt from encoded initials and a validated colour, and only our own `data:image/svg+xml` avatars are accepted. Critical-CSS inlining is turned off so the build has no inline `onload=` handler. `innerHTML` is never used. | `style-src 'unsafe-inline'` is still needed for Angular's component styles. |
| 7 | **Clickjacking** (A05 Misconfiguration) | Could be framed | `frame-ancestors 'none'` + `X-Frame-Options: DENY` | None |
| 8 | **Missing security headers** (A05) | None | `public/_headers`: CSP, HSTS (2 years, preload), `nosniff`, Referrer-Policy, Permissions-Policy, COOP, CORP. The app shell is served with `no-cache` so fixes reach users at once. | Applies on Cloudflare Pages and Netlify. Other hosts get the `<meta>` CSP in `index.html` only. |
| 9 | **Prototype pollution / tampered storage** (A08 Integrity) | Storage keys and values were trusted. A `priority` of `"constructor"` crashed the sort. | Storage maps are created with `Object.create(null)`. Keys such as `__proto__` and `constructor` are rejected. Every task is re-validated on load: enum whitelist, length limits, date sanity checks, tag/subtask caps. | None known |
| 10 | **Mass assignment** (A01 Access Control) | `updateProfile({...anything})` could overwrite `id` or credentials, and changes were never saved | Field whitelist with validation. A duplicate email is rejected. Credentials can only change through `changePassword()`, which needs the current password. | None |
| 11 | **Cross-user access** (A01) | `addTask(task, userId)` trusted the caller's `userId` | Tasks are always owned by the signed-in user. Updates and deletes only touch that user's list. | Everyone using the same browser profile shares one `localStorage`. |
| 12 | **Untrusted file import** (A08) | — (new feature) | 2 MB limit, file-type check, format marker, every field re-validated, ids regenerated, ownership forced to the current user, 1,000-task cap per user. | None |
| 13 | **Information disclosure** (A09 Logging) | `console.log` printed every user's tasks and ids | All debug logging removed. | None |
| 14 | **Predictable IDs** | `Math.random()` | `crypto.randomUUID()` / `getRandomValues` | None |
| 15 | **Spoofing via Unicode** | — | Control and bidi-override characters (U+202E…) are stripped from stored text. | None |
| 17 | **Microphone / voice privacy** (voice dictation) | — (new feature) | Accurate mode records one clip with noise suppression, sends it once to `/api/transcribe` (Whisper via Groq) and stores nothing; silence is never sent. The mic opens only on a click, for one field at a time, and closes when you click again, save or close the form, or after 60 s at most. `Permissions-Policy: microphone=(self)` keeps embedded third-party frames off the mic. Transcripts are treated as untrusted text: control characters stripped, length-limited, rendered as text. Spoken tasks open a form for review and are never saved straight away. | Chrome and Edge send the audio to Google/Microsoft speech services for recognition. TaskFlow itself never sends or stores audio. Firefox has no Web Speech recognition, so the mic button is hidden there. |
| 16 | **Account lifecycle** | No password change or delete | Password change (needs the current password; rotates the session). Account deletion (needs the password and typing `DELETE`; also deletes the user's tasks). | None |

## Still to add

- Email verification and password reset by email (needs an email provider).
- Bot protection (Turnstile or Vercel BotID) on the sign-up and login forms.
- A breached-password check (Have I Been Pwned k-anonymity API) at sign-up.

## Verification

- `npm test`: unit tests for hashing, the password policy, sanitisation, prototype-pollution
  guards, avatar safety, task ownership, import validation, and undo.
- An end-to-end run in headless Chrome, with the `_headers` policy enforced, passed 26 checks:
  guard redirect, weak password rejected, nothing stored in plaintext, a stored XSS payload
  rendered as text, edit/complete/delete/undo, the session surviving a reload, tampered storage
  handled, lockout after repeated failures, and the demo flow. The browser reported zero CSP or
  Trusted Types violations.

## Reporting

Please report vulnerabilities privately to the repository owner. Do not open a public issue.
