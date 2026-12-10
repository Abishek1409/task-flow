import { answerLines, blocksToMarkdown, htmlToText, inlineParts, markdownToBlocks } from './markdown';

describe('markdown utils', () => {
  it('turns AI Markdown into editor blocks', () => {
    const blocks = markdownToBlocks('# Title\n\nSome **bold** text\n- one\n  - nested\n1. first\n- [x] done\n> quote\n---\n```\ncode()\n```');
    expect(blocks.map(b => b.type)).toEqual(['h1', 'p', 'bullet', 'bullet', 'number', 'todo', 'quote', 'divider', 'code']);
    expect(blocks[1].text).toBe('Some bold text');
    expect(blocks[3].indent).toBe(1);
    expect(blocks[5].checked).toBeTrue();
    expect(blocks[8].text).toBe('code()');
  });

  it('round trips blocks to Markdown', () => {
    const md = blocksToMarkdown('Page', markdownToBlocks('## Plan\n- a\n- [ ] b'));
    expect(md).toContain('# Page');
    expect(md).toContain('## Plan');
    expect(md).toContain('- [ ] b');
  });

  it('splits citations and bold for safe rendering', () => {
    const parts = inlineParts('Plants make **sugar** from light [2].');
    expect(parts.map(p => p.kind)).toEqual(['text', 'bold', 'text', 'cite', 'text']);
    expect(parts[3].n).toBe(2);
  });

  it('reads answer lines including to dos', () => {
    const lines = answerLines('## Key\n- a [1]\n[ ] call Priya\n2. step');
    expect(lines.map(l => l.type)).toEqual(['h3', 'bullet', 'todo', 'number']);
  });

  it('strips HTML files to text without a DOM', () => {
    const text = htmlToText('<head><script>alert(1)</script></head><h1>Hi</h1><p>A &amp; B</p>');
    expect(text).toContain('Hi');
    expect(text).toContain('A & B');
    expect(text).not.toContain('alert');
  });
});
