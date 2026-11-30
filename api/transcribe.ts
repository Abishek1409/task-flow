import { handler, json, HttpError } from './_lib/http';
import { rateLimit, requireUser } from './_lib/auth';

const MAX_AUDIO_BYTES = 4 * 1024 * 1024; // Vercel's request body limit is 4.5 MB
const ALLOWED_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/aac', 'audio/m4a', 'audio/x-m4a'];
const MODEL = process.env['GROQ_WHISPER_MODEL'] ?? 'whisper-large-v3-turbo';

/** GET: is accurate (Whisper) transcription configured on the server? */
export const GET = handler(async req => {
  await requireUser(req);
  return json({ available: !!process.env['GROQ_API_KEY'] });
});

/**
 * POST raw audio (Content-Type audio/*) and get back { text }. Uses Whisper through Groq's
 * OpenAI-compatible API. The API key stays on the server; audio is forwarded once and never stored.
 */
export const POST = handler(async req => {
  const { user } = await requireUser(req);
  const key = process.env['GROQ_API_KEY'];
  if (!key) throw new HttpError(503, 'Accurate voice mode is not set up on the server.');
  await rateLimit('transcribe', user.id, 60, 3600);

  const type = (req.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!ALLOWED_TYPES.includes(type)) throw new HttpError(415, 'Unsupported audio format.');
  const declared = Number(req.headers.get('content-length') ?? 0);
  if (declared > MAX_AUDIO_BYTES) throw new HttpError(413, 'Recording is too long (about 4 minutes at most).');
  const audio = await req.arrayBuffer();
  if (audio.byteLength > MAX_AUDIO_BYTES) throw new HttpError(413, 'Recording is too long (about 4 minutes at most).');
  if (audio.byteLength < 1000) throw new HttpError(400, 'The recording is empty. Speak a little longer.');

  const lang = new URL(req.url).searchParams.get('lang') ?? '';
  const ext = /mp4|m4a|aac/.test(type) ? 'm4a' : type.split('/')[1].replace('x-', '');
  const form = new FormData();
  form.append('file', new Blob([audio], { type }), `audio.${ext}`);
  form.append('model', MODEL);
  form.append('response_format', 'json');
  form.append('temperature', '0');
  if (/^[a-z]{2,3}$/.test(lang)) form.append('language', lang);

  const res = await fetch(process.env['GROQ_API_URL'] ?? 'https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body: form
  });
  if (res.status === 429) throw new HttpError(429, 'The voice service is busy. Try again in a moment.');
  if (!res.ok) {
    console.error('Transcription failed', res.status);
    throw new HttpError(502, 'Could not transcribe the recording. Try again.');
  }
  const data = (await res.json()) as { text?: string };
  return json({ text: (data.text ?? '').trim().slice(0, 2000) });
});
