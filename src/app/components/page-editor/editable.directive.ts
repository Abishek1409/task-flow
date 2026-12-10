import { Directive, ElementRef, EventEmitter, Input, OnChanges, OnInit, Output, inject } from '@angular/core';

/** 'plaintext-only' keeps pasted styling out; very old browsers get a rich field and a paste filter. */
export const EDIT_MODE: 'plaintext-only' | 'true' = (() => {
  if (typeof document === 'undefined') return 'true';
  const probe = document.createElement('div');
  try { probe.contentEditable = 'plaintext-only'; } catch { return 'true'; }
  return probe.contentEditable === 'plaintext-only' ? 'plaintext-only' : 'true';
})();

/**
 * Binds plain text to a contenteditable element without fighting the caret: the DOM is only
 * written when the model changes from outside (undo, AI insert, another device), never while the
 * user's own typing is the source of the change.
 */
@Directive({
  selector: '[appEditable]',
  standalone: true,
  host: {
    spellcheck: 'true',
    '(input)': 'onInput()'
  }
})
export class EditableDirective implements OnInit, OnChanges {
  private el = inject<ElementRef<HTMLElement>>(ElementRef);
  @Input('appEditable') text = '';
  @Output() textChange = new EventEmitter<string>();

  ngOnInit(): void {
    this.write();
  }

  ngOnChanges(): void {
    this.write();
  }

  private write(): void {
    const node = this.el.nativeElement;
    if (this.read() !== this.text) node.textContent = this.text;
  }

  read(): string {
    const node = this.el.nativeElement;
    // A lone trailing <br> is how browsers keep an empty line editable: it is not content.
    if (node.childNodes.length === 1 && node.firstChild?.nodeName === 'BR') return '';
    return (node.textContent ?? '').replace(/ /g, ' ');
  }

  onInput(): void {
    const value = this.read();
    if (value !== this.text) {
      this.text = value;
      this.textChange.emit(value);
    }
  }
}
