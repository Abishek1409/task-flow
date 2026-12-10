import { Block, PageIcon } from '../models/note.model';
import { block } from './markdown';

const today = () =>
  new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

export interface Template {
  key: string;
  label: string;
  hint: string;
  icon: PageIcon;
  title: () => string;
  blocks: () => Block[];
}

export const TEMPLATES: Template[] = [
  {
    key: 'blank', label: 'Blank page', hint: 'Start from nothing', icon: 'page',
    title: () => '', blocks: () => [block('p')]
  },
  {
    key: 'meeting', label: 'Meeting notes', hint: 'Agenda, notes, decisions, actions', icon: 'calendar',
    title: () => `Meeting, ${new Date().toLocaleDateString()}`,
    blocks: () => [
      block('callout', 'Attendees and purpose of the meeting'),
      block('h2', 'Agenda'), block('number', ''),
      block('h2', 'Notes'), block('bullet', ''),
      block('h2', 'Decisions'), block('bullet', ''),
      block('h2', 'Action items'), block('todo', '')
    ]
  },
  {
    key: 'journal', label: 'Daily journal', hint: 'Plan the day and reflect', icon: 'pen',
    title: () => today(),
    blocks: () => [
      block('h2', 'Top three for today'), block('todo', ''), block('todo', ''), block('todo', ''),
      block('h2', 'Notes'), block('p', ''),
      block('h2', 'What went well'), block('bullet', '')
    ]
  },
  {
    key: 'project', label: 'Project brief', hint: 'Goal, scope, milestones, risks', icon: 'target',
    title: () => 'New project',
    blocks: () => [
      block('h2', 'Goal'), block('p', 'What does done look like, and for whom?'),
      block('h2', 'Scope'), block('bullet', 'In scope'), block('bullet', 'Out of scope'),
      block('h2', 'Milestones'), block('todo', 'First milestone'),
      block('h2', 'Risks and open questions'), block('bullet', '')
    ]
  },
  {
    key: 'reading', label: 'Reading notes', hint: 'Summary, quotes, takeaways', icon: 'book',
    title: () => 'Reading notes',
    blocks: () => [
      block('callout', 'Title, author and link'),
      block('h2', 'Summary in my words'), block('p', ''),
      block('h2', 'Quotes worth keeping'), block('quote', ''),
      block('h2', 'Takeaways'), block('bullet', ''),
      block('h2', 'Questions'), block('bullet', '')
    ]
  },
  {
    key: 'lecture', label: 'Lecture notes', hint: 'Cornell style study notes', icon: 'bulb',
    title: () => 'Lecture notes',
    blocks: () => [
      block('h2', 'Key questions'), block('bullet', ''),
      block('h2', 'Notes'), block('p', ''),
      block('h2', 'Summary'), block('p', ''),
      block('callout', 'Tip: add this page to a notebook and press Study guide to get a quiz from it.')
    ]
  }
];

export const WELCOME_BLOCKS = (): Block[] => [
  block('p', 'TaskFlow is two tools in one: pages you write like in Notion, and notebooks where AI answers only from the sources you give it, like NotebookLM.'),
  block('h2', 'Writing pages'),
  block('bullet', 'Type / on an empty line to pick a block: headings, lists, to dos, quotes, callouts, code and dividers.'),
  block('bullet', 'Markdown shortcuts work too: # heading, - list, 1. numbered, [] to do, > quote, ``` code, --- divider.'),
  block('bullet', 'Press Tab to indent a list item and Shift Tab to bring it back.'),
  block('bullet', 'Drag the handle on the left of a block to move it.'),
  block('bullet', 'Press Ctrl K (Cmd K on a Mac) to search every page and jump anywhere.'),
  block('h2', 'Asking AI'),
  block('bullet', 'The Ask AI button on a page summarises it, continues your writing, tidies it up or pulls out action items.'),
  block('bullet', 'A notebook holds sources: pasted text, uploaded files or your own pages. Chat with them and every answer shows numbered citations you can open.'),
  block('bullet', 'The studio panel turns sources into a summary, a study guide, an FAQ, a timeline, flashcards or an audio overview read by two voices.'),
  block('h2', 'Try it now'),
  block('todo', 'Open "My first notebook" in the sidebar and ask: what can I do with notebooks?'),
  block('todo', 'Create a page from the Meeting notes template'),
  block('todo', 'Dictate a note with the microphone button'),
  block('callout', 'Everything syncs to your account, so the same notes open on your phone and laptop.')
];
