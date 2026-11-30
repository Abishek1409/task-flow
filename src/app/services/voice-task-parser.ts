import { TaskPriority } from '../models/task.model';

export interface ParsedVoiceTask {
  title: string;
  priority?: TaskPriority;
  dueDate?: Date;
  category?: string;
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10, a: 1 };
const CATEGORIES = ['work', 'personal', 'shopping', 'home', 'study', 'health', 'finance', 'family', 'career', 'learning'];

/**
 * Turns a spoken sentence into task fields, e.g.
 * "call the bank tomorrow high priority for finance" →
 * { title: 'Call the bank', dueDate: <tomorrow>, priority: 'high', category: 'Finance' }.
 * Pure function: no side effects, the result always goes to the form for the user to confirm.
 */
export function parseVoiceTask(input: string, now = new Date()): ParsedVoiceTask {
  let text = ` ${input.toLowerCase().replace(/[.,!?]+/g, ' ').replace(/\s+/g, ' ')} `;
  const result: ParsedVoiceTask = { title: '' };
  const day = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 23, 59);
  const take = (re: RegExp, fn: (m: RegExpMatchArray) => void) => {
    const m = text.match(re);
    if (m) {
      fn(m);
      text = text.replace(re, ' ');
    }
  };

  // Priority
  take(/ (?:with )?(?:high|top) priority | urgent(?:ly)? | important | asap /, () => (result.priority = 'high'));
  take(/ (?:with )?low priority | whenever | someday /, () => (result.priority = 'low'));
  take(/ (?:with )?(?:medium|normal) priority /, () => (result.priority = 'medium'));

  // Due date (longest phrases first)
  take(/ (?:by |on |for )?(?:the )?day after tomorrow /, () => (result.dueDate = day(2)));
  take(/ (?:by |for )?tomorrow /, () => (result.dueDate = day(1)));
  take(/ (?:by |for )?(?:today|tonight|this evening) /, () => (result.dueDate = day(0)));
  take(/ (?:by )?next week /, () => (result.dueDate = day(7)));
  take(/ in (\d+|one|two|three|four|five|six|seven|ten|a) (day|days|week|weeks) /, m => {
    const n = Number(m[1]) || NUMBER_WORDS[m[1]] || 1;
    result.dueDate = day(m[2].startsWith('week') ? n * 7 : n);
  });
  take(new RegExp(` (?:by |on |this |next )?(${DAYS.join('|')}) `), m => {
    const target = DAYS.indexOf(m[1]);
    const diff = (target - now.getDay() + 7) % 7 || 7;
    result.dueDate = day(diff);
  });

  // Category: "for work", "in shopping", "category home"
  take(new RegExp(` (?:for|in|under|category) (${CATEGORIES.join('|')}) `), m => {
    result.category = m[1].charAt(0).toUpperCase() + m[1].slice(1);
  });

  // Strip filler at the start ("remind me to", "add a task to", …)
  text = text.replace(/^ (?:please )?(?:remind me to|add (?:a )?task(?: to)?|i need to|i have to|i must|create (?:a )?task(?: to)?|todo|to do) /, ' ');
  const title = text.replace(/\s+/g, ' ').trim();
  result.title = title ? title.charAt(0).toUpperCase() + title.slice(1) : '';
  return result;
}
