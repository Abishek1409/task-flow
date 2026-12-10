/** Caret helpers for plain text contenteditable blocks. */

export function caretOffset(el: HTMLElement): number {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return 0;
  const range = sel.getRangeAt(0);
  if (!el.contains(range.startContainer)) return 0;
  const pre = document.createRange();
  pre.selectNodeContents(el);
  pre.setEnd(range.startContainer, range.startOffset);
  return pre.toString().length;
}

export function selectionCollapsed(): boolean {
  const sel = window.getSelection();
  return !sel || sel.isCollapsed;
}

export function setCaret(el: HTMLElement, offset: number): void {
  el.focus({ preventScroll: true });
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  let remaining = Math.max(0, offset);
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode() as Text | null;
  let placed = false;
  while (node) {
    if (remaining <= node.length) {
      range.setStart(node, remaining);
      placed = true;
      break;
    }
    remaining -= node.length;
    node = walker.nextNode() as Text | null;
  }
  if (!placed) {
    range.selectNodeContents(el);
    range.collapse(false);
  } else range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
  el.scrollIntoView?.({ block: 'nearest' });
}

/** Is the caret on the first (or last) visual line of the element? Used for arrow key navigation. */
export function caretOnEdgeLine(el: HTMLElement, edge: 'first' | 'last'): boolean {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return true;
  const text = el.textContent ?? '';
  if (!text) return true;
  const offset = caretOffset(el);
  if (edge === 'first' && offset === 0) return true;
  if (edge === 'last' && offset >= text.length) return true;
  const range = sel.getRangeAt(0).cloneRange();
  range.collapse(true);
  const rects = range.getClientRects();
  const rect = rects.length ? rects[0] : null;
  if (!rect || (!rect.height && !rect.top)) {
    // Collapsed ranges can report no rect: fall back to text line breaks.
    const before = text.slice(0, offset);
    return edge === 'first' ? !before.includes('\n') : !text.slice(offset).includes('\n');
  }
  const box = el.getBoundingClientRect();
  const line = parseFloat(getComputedStyle(el).lineHeight) || 24;
  return edge === 'first' ? rect.top - box.top < line * 0.8 : box.bottom - rect.bottom < line * 0.8;
}
