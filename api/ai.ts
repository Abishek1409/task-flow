import { handler, json, readJson, HttpError } from './_lib/http';
import { keys, rateLimit, requireUser } from './_lib/auth';
import { loadNotes, pageToText, validId } from './_lib/notes';
import { Passage, chunk, rank, spread, trimToBudget } from './_lib/retrieval';
import { store } from './_lib/store';

/**
 * The AI endpoint. Three jobs:
 *   chat    answer a question using only the notebook's sources, with numbered citations
 *   studio  turn the sources into a summary, study guide, FAQ, briefing, timeline, flashcards
 *           or a two voice audio overview script
 *   write   help inside a page: summarise, continue, improve, extract actions, outline, ask
 * Uses Groq's OpenAI compatible chat API with the same GROQ_API_KEY as voice input.
 * Without a key, chat and studio still work in a reduced "best matching passages" mode.
 */

// llama-3.3-70b-versatile was shut down by Groq on 16 Aug 2026; gpt-oss-120b is Groq's recommended replacement.
const MODEL = process.env['GROQ_CHAT_MODEL'] ?? 'openai/gpt-oss-120b';
/** gpt-oss models think before answering: keep that short and out of the reply. */
const IS_REASONING = /gpt-oss/i.test(MODEL);
const URL_CHAT = process.env['GROQ_CHAT_URL'] ?? 'https://api.groq.com/openai/v1/chat/completions';
const CONTEXT_CHARS = 22_000;
const MAX_QUESTION = 2_000;
const MAX_PAGE_TEXT = 24_000;

export const STUDIO_KINDS = ['summary', 'study', 'faq', 'briefing', 'timeline', 'flashcards', 'podcast'] as const;
export const WRITE_ACTIONS = ['summarize', 'continue', 'improve', 'actions', 'outline', 'explain', 'ask'] as const;
type StudioKind = (typeof STUDIO_KINDS)[number];
type WriteAction = (typeof WRITE_ACTIONS)[number];

interface Citation { n: number; sourceId: string; title: string; excerpt: string; }
interface ChatTurn { role: 'system' | 'user' | 'assistant'; content: string; }

const FORMAT_RULES =
  'Write in clear, plain English. Use Markdown: "#", "##" or "###" headings, "-" bullets, "1." numbered lists, ' +
  '"> " for quotes and **bold** for key terms. Do not use tables or HTML.';

const GROUNDING_RULES =
  'You are a research assistant inside a notes app. Answer ONLY from the numbered source passages provided. ' +
  'After every sentence that uses a passage, cite it with its number in square brackets, like [2] or [1][4]. ' +
  'Never invent citations or facts. If the passages do not contain the answer, say so plainly and suggest what ' +
  'kind of source would help. ' + FORMAT_RULES;

const STUDIO_PROMPTS: Record<StudioKind, { title: string; prompt: string }> = {
  summary: {
    title: 'Summary',
    prompt: 'Write a summary of these sources: a two or three sentence overview, then "## Key points" with 5 to 8 bullets, then "## Why it matters" in one short paragraph.'
  },
  study: {
    title: 'Study guide',
    prompt: 'Write a study guide: "## Key concepts" (bullets with a one line explanation each), "## Quiz" (6 short answer questions, numbered), "## Answer key" (numbered answers), and "## Glossary" (bullets, **term** then definition).'
  },
  faq: {
    title: 'FAQ',
    prompt: 'Write 8 frequently asked questions a newcomer would ask about these sources. Format each as "### " followed by the question, then a short answer paragraph.'
  },
  briefing: {
    title: 'Briefing doc',
    prompt: 'Write a briefing document for a busy reader: "## Executive summary", "## Main themes" (each theme as ### with a short paragraph), "## Notable details" (bullets) and "## Open questions" (bullets).'
  },
  timeline: {
    title: 'Timeline',
    prompt: 'Build a timeline of the events in these sources in chronological order as a numbered list, each item starting with the date or period in **bold**. Then add "## People and places" as bullets with one line each. If the sources have no dates, order by sequence and say so.'
  },
  flashcards: {
    title: 'Flashcards',
    prompt: 'Make 12 flashcards to memorise the most important facts. Output ONLY lines in this exact format, one card after another, with a blank line between cards:\nQ: question\nA: short answer [n]'
  },
  podcast: {
    title: 'Audio overview',
    prompt: 'Write a lively, accurate audio overview script for two hosts, Asha and Ravi, discussing these sources like a short podcast (about 18 lines). Asha introduces and asks sharp questions, Ravi explains with concrete details. Output ONLY lines in the form "Asha: ..." or "Ravi: ...". Do not include citations, sound effects or stage directions.'
  }
};

const WRITE_PROMPTS: Record<WriteAction, string> = {
  summarize: 'Summarise this page in a short paragraph followed by 3 to 6 key point bullets.',
  continue: 'Continue writing this page in the same voice and format for one to three paragraphs. Output only the new text.',
  improve: 'Rewrite the selected text to be clearer and better organised while keeping its meaning, facts and voice. Fix grammar and spelling. Output only the rewritten text.',
  actions: 'Extract every action item, task or follow up from this page. Output ONLY a list where each line starts with "[ ] ". If there are none, output "[ ] Nothing to do yet".',
  outline: 'Write a well structured outline for a page with this title and content: headings with "##" and bullet points under each.',
  explain: 'Explain the main ideas of this text simply, as if to a smart student new to the topic. Use a short paragraph and a few bullets.',
  ask: 'Answer the request using the page as context.'
};

export const POST = handler(async req => {
  const { user } = await requireUser(req);
  await rateLimit('ai', user.id, 150, 3600);
  const body = await readJson(req, 80_000);
  const task = body['task'];
  if (task === 'chat') return json(await chat(user.id, body));
  if (task === 'studio') return json(await studio(user.id, body));
  if (task === 'write') return json(await write(body));
  throw new HttpError(400, 'Unknown AI task');
});

/** GET: is the language model configured? The UI uses this to label features honestly. */
export const GET = handler(async req => {
  await requireUser(req);
  return json({ available: !!process.env['GROQ_API_KEY'], model: process.env['GROQ_API_KEY'] ? MODEL : null });
});

// ---------- Chat ----------

async function chat(userId: string, body: Record<string, unknown>) {
  const question = typeof body['question'] === 'string' ? body['question'].trim().slice(0, MAX_QUESTION) : '';
  if (!question) throw new HttpError(400, 'Ask a question first.');
  const history = readHistory(body['history']);
  const passages = await notebookPassages(userId, body['notebookId'], body['sourceIds']);
  const lastUser = [...history].reverse().find(h => h.role === 'user')?.content ?? '';
  const picked = trimToBudget(rank(passages, `${question} ${question} ${lastUser}`, 10), CONTEXT_CHARS);
  const citations = toCitations(picked);

  if (!process.env['GROQ_API_KEY']) {
    return { text: fallbackText('These passages from your sources match your question best:', citations), citations, offline: true };
  }
  const messages: ChatTurn[] = [
    { role: 'system', content: `${GROUNDING_RULES}\n\nSource passages:\n${formatPassages(picked)}` },
    ...history,
    { role: 'user', content: question }
  ];
  const text = await complete(messages, 1400, 0.2);
  return { text, citations };
}

// ---------- Studio ----------

async function studio(userId: string, body: Record<string, unknown>) {
  const kind = body['kind'] as StudioKind;
  if (!STUDIO_KINDS.includes(kind)) throw new HttpError(400, 'Unknown studio item');
  const passages = await notebookPassages(userId, body['notebookId'], body['sourceIds']);
  const focus = typeof body['focus'] === 'string' ? body['focus'].trim().slice(0, 300) : '';
  const picked = trimToBudget(focus ? rank(passages, focus, 18) : spread(passages, 18), CONTEXT_CHARS);
  const citations = toCitations(picked);
  const { title, prompt } = STUDIO_PROMPTS[kind];

  if (!process.env['GROQ_API_KEY']) {
    return { title, text: fallbackText(`AI is not connected yet, so here are key passages instead of a ${title.toLowerCase()}:`, citations.slice(0, 6)), citations, offline: true };
  }
  const rules = kind === 'podcast' ? FORMAT_RULES : GROUNDING_RULES;
  const messages: ChatTurn[] = [
    { role: 'system', content: `${rules}\n\nSource passages:\n${formatPassages(picked)}` },
    { role: 'user', content: prompt + (focus ? `\nFocus especially on: ${focus}` : '') }
  ];
  const text = await complete(messages, 2200, 0.35);
  return { title, text, citations };
}

// ---------- Writing help inside a page ----------

async function write(body: Record<string, unknown>) {
  const action = body['action'] as WriteAction;
  if (!WRITE_ACTIONS.includes(action)) throw new HttpError(400, 'Unknown writing action');
  if (!process.env['GROQ_API_KEY']) {
    throw new HttpError(503, 'Writing help needs the AI key. Add GROQ_API_KEY in Vercel settings, then redeploy.');
  }
  const title = typeof body['title'] === 'string' ? body['title'].slice(0, 200) : '';
  const text = typeof body['text'] === 'string' ? body['text'].slice(0, MAX_PAGE_TEXT) : '';
  const prompt = typeof body['prompt'] === 'string' ? body['prompt'].trim().slice(0, MAX_QUESTION) : '';
  if (action === 'ask' && !prompt) throw new HttpError(400, 'Tell the AI what you need.');
  if (action !== 'outline' && action !== 'ask' && text.trim().length < 3) throw new HttpError(400, 'Write something on the page first.');
  const messages: ChatTurn[] = [
    { role: 'system', content: `You are a writing assistant inside a notes app. ${FORMAT_RULES}` },
    {
      role: 'user',
      content: `${WRITE_PROMPTS[action]}${prompt ? `\n\nRequest: ${prompt}` : ''}\n\nPage title: ${title || 'Untitled'}\n\nPage content:\n"""\n${text}\n"""`
    }
  ];
  return { text: await complete(messages, 1600, action === 'continue' ? 0.7 : 0.3) };
}

// ---------- Helpers ----------

async function notebookPassages(userId: string, notebookId: unknown, sourceIds: unknown): Promise<Passage[]> {
  if (!validId(notebookId)) throw new HttpError(400, 'Missing notebook');
  const notes = await loadNotes(userId);
  const notebook = notes.notebooks.find(n => n['id'] === notebookId);
  if (!notebook) throw new HttpError(404, 'This notebook has not been saved yet. Try again in a moment.');
  const wanted = Array.isArray(sourceIds) ? new Set(sourceIds.filter(validId)) : null;
  const metas = ((notebook['sources'] as Record<string, unknown>[]) ?? []).filter(s =>
    wanted ? wanted.has(s['id'] as string) : s['enabled'] !== false
  );
  if (!metas.length) throw new HttpError(400, 'Add a source to this notebook, or tick at least one source.');

  const passages: Passage[] = [];
  for (const meta of metas.slice(0, 50)) {
    const title = String(meta['title'] ?? 'Source');
    let text = '';
    if (meta['kind'] === 'page') {
      const page = notes.pages.find(p => p['id'] === meta['pageId'] && !p['trashed']);
      if (page) text = pageToText(page);
    } else {
      const raw = await store().get(keys.source(userId, String(meta['id'])));
      if (raw) text = String((JSON.parse(raw) as { text?: string }).text ?? '');
    }
    if (text) passages.push(...chunk(String(meta['id']), title, text));
  }
  if (!passages.length) throw new HttpError(400, 'The selected sources are empty or were deleted.');
  return passages;
}

function readHistory(raw: unknown): ChatTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(-6)
    .filter((m): m is { role: string; text: string } => !!m && typeof m === 'object' && typeof (m as { text?: unknown }).text === 'string')
    .map(m => ({ role: m.role === 'ai' ? 'assistant' : 'user', content: m.text.slice(0, 3000) }) as ChatTurn);
}

function toCitations(passages: Passage[]): Citation[] {
  return passages.map((p, i) => ({ n: i + 1, sourceId: p.sourceId, title: p.title, excerpt: p.text.slice(0, 600) }));
}

function formatPassages(passages: Passage[]): string {
  return passages.map((p, i) => `[${i + 1}] (from "${p.title}")\n${p.text}`).join('\n\n');
}

function fallbackText(intro: string, citations: Citation[]): string {
  const lines = citations.slice(0, 4).map(c => {
    const excerpt = c.excerpt.replace(/\s+/g, ' ').trim();
    return `- ${excerpt.length > 280 ? excerpt.slice(0, 277).replace(/\s\S*$/, '') + '...' : excerpt} [${c.n}]`;
  });
  return `${intro}\n\n${lines.join('\n')}\n\n> Add GROQ_API_KEY in your Vercel settings to get written answers.`;
}

async function complete(messages: ChatTurn[], maxTokens: number, temperature: number): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 50_000);
  let res: Response;
  try {
    res = await fetch(URL_CHAT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env['GROQ_API_KEY']}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        messages,
        temperature,
        // Reasoning models spend part of the budget thinking, so give them headroom.
        max_completion_tokens: IS_REASONING ? maxTokens + 2048 : maxTokens,
        ...(IS_REASONING ? { reasoning_effort: 'low', include_reasoning: false } : {})
      }),
      signal: controller.signal
    });
  } catch {
    throw new HttpError(504, 'The AI took too long to answer. Try again.');
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 429) throw new HttpError(429, 'The AI is busy right now. Try again in a moment.');
  if (!res.ok) {
    // Log Groq's own reason (bad key, retired model, quota) so it shows in Vercel logs. Never logs the key.
    const detail = await res.text().catch(() => '');
    console.error('AI request failed', res.status, MODEL, detail.slice(0, 500));
    if (res.status === 401) throw new HttpError(502, 'The AI key was rejected. Check GROQ_API_KEY in Vercel, then redeploy.');
    if (/model/i.test(detail) && (res.status === 400 || res.status === 404)) {
      throw new HttpError(502, `The AI model "${MODEL}" is not available. Set GROQ_CHAT_MODEL in Vercel to a current Groq model.`);
    }
    throw new HttpError(502, 'The AI could not answer. Try again.');
  }
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = (data.choices?.[0]?.message?.content ?? '').trim();
  if (!text) throw new HttpError(502, 'The AI returned an empty answer. Try again.');
  return text.slice(0, 12_000);
}
