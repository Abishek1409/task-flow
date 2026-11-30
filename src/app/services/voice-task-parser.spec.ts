import { parseVoiceTask } from './voice-task-parser';

describe('parseVoiceTask', () => {
  // Wednesday 2 December 2026, 10:00
  const now = new Date(2026, 11, 2, 10, 0);
  const ymd = (d?: Date) => d && `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

  it('extracts title, due date, priority and category', () => {
    const r = parseVoiceTask('Call the bank tomorrow, high priority, for finance', now);
    expect(r.title).toBe('Call the bank');
    expect(ymd(r.dueDate)).toBe('2026-12-3');
    expect(r.priority).toBe('high');
    expect(r.category).toBe('Finance');
  });

  it('strips filler words and understands weekdays', () => {
    const r = parseVoiceTask('remind me to pay rent on friday urgent', now);
    expect(r.title).toBe('Pay rent');
    expect(ymd(r.dueDate)).toBe('2026-12-4');
    expect(r.priority).toBe('high');
  });

  it('handles "in N days", "day after tomorrow" and low priority', () => {
    expect(ymd(parseVoiceTask('renew passport in three days', now).dueDate)).toBe('2026-12-5');
    expect(ymd(parseVoiceTask('book tickets day after tomorrow', now).dueDate)).toBe('2026-12-4');
    expect(parseVoiceTask('clean garage low priority', now).priority).toBe('low');
  });

  it('a weekday that is today means next week', () => {
    expect(ymd(parseVoiceTask('team sync wednesday', now).dueDate)).toBe('2026-12-9');
  });

  it('leaves plain sentences as the title', () => {
    const r = parseVoiceTask('buy milk', now);
    expect(r).toEqual({ title: 'Buy milk' });
  });
});
