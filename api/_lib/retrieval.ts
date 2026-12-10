/**
 * Small, dependency free retrieval for notebooks: split sources into overlapping passages and rank
 * them with BM25 against the question. Good enough for a few hundred pages of notes and keeps the
 * prompt sent to the model short, which keeps answers grounded and cheap.
 */
export interface Passage {
  sourceId: string;
  title: string;
  text: string;
  /** Position of the passage inside its source, used to keep study material in reading order. */
  index: number;
}

const STOP = new Set(
  ('a an and are as at be but by for from has have how i if in into is it its me my of on or our so than that the their them then there these ' +
    'they this to was we were what when where which who why will with you your do does did can could should would about after before also any ' +
    'all just more most not no only other over same some such very').split(' ')
);

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(t => t.length > 1 && !STOP.has(t));
}

/** Splits text into passages of about `size` characters on paragraph and sentence boundaries. */
export function chunk(sourceId: string, title: string, text: string, size = 1100, overlap = 160): Passage[] {
  const out: Passage[] = [];
  // Break the text into pieces no longer than `size`: paragraphs, then sentences, then hard cuts.
  const pieces: string[] = [];
  for (const para of text.split(/\n{2,}/).map(p => p.trim()).filter(Boolean)) {
    if (para.length <= size) { pieces.push(para); continue; }
    for (const sentence of para.split(/(?<=[.!?])\s+/)) {
      for (let i = 0; i < sentence.length; i += size) pieces.push(sentence.slice(i, i + size));
    }
  }
  let buf = '';
  let fresh = false; // does buf hold anything beyond the overlap carried from the last passage?
  for (const piece of pieces) {
    if (fresh && buf.length + piece.length + 2 > size) {
      out.push({ sourceId, title, text: buf.trim(), index: out.length });
      buf = buf.length > overlap ? buf.slice(-overlap).replace(/^\S*\s+/, '') : '';
      fresh = false;
    }
    buf += (buf ? '\n\n' : '') + piece;
    fresh = true;
  }
  if (fresh && buf.trim()) out.push({ sourceId, title, text: buf.trim(), index: out.length });
  return out;
}

export function rank(passages: Passage[], query: string, k = 8): Passage[] {
  const q = [...new Set(tokenize(query))];
  if (!q.length || !passages.length) return passages.slice(0, k);
  const docs = passages.map(p => tokenize(p.text));
  const avg = docs.reduce((s, d) => s + d.length, 0) / docs.length || 1;
  const df = new Map<string, number>();
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) ?? 0) + 1);
  const N = docs.length;
  const k1 = 1.4;
  const b = 0.75;
  const scored = passages.map((p, i) => {
    const tf = new Map<string, number>();
    for (const t of docs[i]) tf.set(t, (tf.get(t) ?? 0) + 1);
    let score = 0;
    for (const t of q) {
      const f = tf.get(t);
      if (!f) continue;
      const idf = Math.log(1 + (N - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * docs[i].length) / avg)));
    }
    // Titles matter: a question that names a source should pull from it.
    const titleHits = tokenize(p.title).filter(t => q.includes(t)).length;
    return { p, score: score + titleHits * 0.6 };
  });
  const hits = scored.filter(s => s.score > 0).sort((a, b2) => b2.score - a.score);
  if (hits.length >= Math.min(3, k)) return hits.slice(0, k).map(s => s.p);
  // Too few keyword matches (short or vague question): fill with an even spread of the material.
  const picked = new Set(hits.map(s => s.p));
  return [...hits.map(s => s.p), ...spread(passages.filter(p => !picked.has(p)), k - hits.length)];
}

/** An even sample across all sources, in reading order, for whole notebook tasks like summaries. */
export function spread(passages: Passage[], k: number): Passage[] {
  if (passages.length <= k) return passages;
  const bySource = new Map<string, Passage[]>();
  for (const p of passages) {
    const list = bySource.get(p.sourceId) ?? [];
    list.push(p);
    bySource.set(p.sourceId, list);
  }
  const perSource = Math.max(1, Math.floor(k / bySource.size));
  const out: Passage[] = [];
  for (const list of bySource.values()) {
    const step = list.length / Math.min(perSource, list.length);
    for (let i = 0; i < Math.min(perSource, list.length); i++) out.push(list[Math.floor(i * step)]);
  }
  return out.slice(0, k);
}

export function trimToBudget(passages: Passage[], maxChars: number): Passage[] {
  const out: Passage[] = [];
  let used = 0;
  for (const p of passages) {
    if (used + p.text.length > maxChars) break;
    out.push(p);
    used += p.text.length;
  }
  return out.length ? out : passages.slice(0, 1);
}
