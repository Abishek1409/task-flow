/** The notes workspace: Notion style pages made of blocks, and NotebookLM style notebooks. */

export type BlockType = 'p' | 'h1' | 'h2' | 'h3' | 'bullet' | 'number' | 'todo' | 'quote' | 'callout' | 'code' | 'divider';

export interface Block {
  id: string;
  type: BlockType;
  text: string;
  checked?: boolean;
  /** Nesting level for list items, 0 to 3. */
  indent?: number;
}

export type PageIcon =
  | 'page' | 'book' | 'bulb' | 'target' | 'calendar' | 'folder' | 'star' | 'flag'
  | 'code' | 'chart' | 'pen' | 'heart' | 'compass' | 'rocket' | 'coffee' | 'music';

export const PAGE_ICONS: PageIcon[] = [
  'page', 'book', 'bulb', 'target', 'calendar', 'folder', 'star', 'flag', 'code', 'chart', 'pen', 'heart', 'compass', 'rocket', 'coffee', 'music'
];

export interface Page {
  id: string;
  parentId: string | null;
  title: string;
  icon: PageIcon;
  blocks: Block[];
  favorite: boolean;
  trashed: boolean;
  fullWidth: boolean;
  createdAt: string;
  updatedAt: string;
}

export type SourceKind = 'text' | 'file' | 'page';

export interface SourceMeta {
  id: string;
  title: string;
  kind: SourceKind;
  words: number;
  enabled: boolean;
  createdAt: string;
  /** Set when the source is one of the user's own pages (always read live). */
  pageId?: string;
}

export interface Citation {
  n: number;
  sourceId: string;
  title: string;
  excerpt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'ai';
  text: string;
  citations: Citation[];
  at: string;
}

export interface Notebook {
  id: string;
  title: string;
  description: string;
  sources: SourceMeta[];
  chat: ChatMessage[];
  trashed: boolean;
  createdAt: string;
  updatedAt: string;
}

export const NOTE_LIMITS = {
  pageTitle: 200,
  blockText: 10_000,
  maxBlocks: 2_000,
  maxPages: 2_000,
  maxNotebooks: 100,
  maxSourcesPerNotebook: 50,
  sourceText: 300_000,
  maxMessages: 60
};

export const STUDIO_ITEMS = [
  { kind: 'summary', label: 'Summary', icon: 'list', hint: 'Overview and key points' },
  { kind: 'study', label: 'Study guide', icon: 'book', hint: 'Concepts, quiz and glossary' },
  { kind: 'faq', label: 'FAQ', icon: 'help', hint: 'Questions a newcomer asks' },
  { kind: 'briefing', label: 'Briefing doc', icon: 'page', hint: 'Themes and open questions' },
  { kind: 'timeline', label: 'Timeline', icon: 'clock', hint: 'Events in order' },
  { kind: 'flashcards', label: 'Flashcards', icon: 'cards', hint: 'Twelve cards to flip' },
  { kind: 'podcast', label: 'Audio overview', icon: 'headphones', hint: 'Two hosts talk it through' }
] as const;

export type StudioKind = (typeof STUDIO_ITEMS)[number]['kind'];

export type WriteAction = 'summarize' | 'continue' | 'improve' | 'actions' | 'outline' | 'explain' | 'ask';

export const BLOCK_MENU: { type: BlockType; label: string; hint: string; icon: string; keys: string }[] = [
  { type: 'p', label: 'Text', hint: 'Plain paragraph', icon: 'text', keys: 'text paragraph plain' },
  { type: 'h1', label: 'Heading 1', hint: 'Big section heading', icon: 'h1', keys: 'heading title h1 #' },
  { type: 'h2', label: 'Heading 2', hint: 'Medium heading', icon: 'h2', keys: 'heading subtitle h2 ##' },
  { type: 'h3', label: 'Heading 3', hint: 'Small heading', icon: 'h3', keys: 'heading h3 ###' },
  { type: 'bullet', label: 'Bulleted list', hint: 'Simple list', icon: 'list', keys: 'bullet list unordered ul' },
  { type: 'number', label: 'Numbered list', hint: 'Ordered steps', icon: 'list-ordered', keys: 'number numbered ordered ol steps' },
  { type: 'todo', label: 'To do', hint: 'Checkbox item', icon: 'check-square', keys: 'todo task checkbox check' },
  { type: 'quote', label: 'Quote', hint: 'Pull a quote out', icon: 'quote', keys: 'quote blockquote' },
  { type: 'callout', label: 'Callout', hint: 'Highlighted note', icon: 'bulb', keys: 'callout note info highlight' },
  { type: 'code', label: 'Code', hint: 'Monospace snippet', icon: 'code', keys: 'code snippet pre' },
  { type: 'divider', label: 'Divider', hint: 'Horizontal line', icon: 'minus', keys: 'divider line separator hr' }
];
