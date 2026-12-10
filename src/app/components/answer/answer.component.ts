import { NgTemplateOutlet } from '@angular/common';
import { Component, EventEmitter, Input, Output, computed, signal } from '@angular/core';
import { Citation } from '../../models/note.model';
import { AnswerLine, Inline, answerLines, inlineParts } from '../../utils/markdown';

/**
 * Renders an AI answer (Markdown subset) with Angular templates only, never innerHTML, so model
 * output can not inject markup. Citation markers like [2] become buttons that open the passage.
 */
@Component({
  selector: 'app-answer',
  standalone: true,
  template: `
    <div class="answer">
      @for (line of lines(); track $index) {
        @switch (line.type) {
          @case ('h2') { <h3 class="ans-h2"><ng-container *ngTemplateOutlet="inline; context: { $implicit: line }" /></h3> }
          @case ('h3') { <h4 class="ans-h3"><ng-container *ngTemplateOutlet="inline; context: { $implicit: line }" /></h4> }
          @case ('bullet') { <div class="ans-li" [style.--indent]="line.indent ?? 0"><span class="ans-dot" aria-hidden="true"></span><span><ng-container *ngTemplateOutlet="inline; context: { $implicit: line }" /></span></div> }
          @case ('number') { <div class="ans-li" [style.--indent]="line.indent ?? 0"><span class="ans-num mono">{{ line.n }}.</span><span><ng-container *ngTemplateOutlet="inline; context: { $implicit: line }" /></span></div> }
          @case ('todo') { <div class="ans-li"><span class="ans-box" [class.on]="line.checked" aria-hidden="true"></span><span><ng-container *ngTemplateOutlet="inline; context: { $implicit: line }" /></span></div> }
          @case ('quote') { <blockquote class="ans-quote"><ng-container *ngTemplateOutlet="inline; context: { $implicit: line }" /></blockquote> }
          @case ('divider') { <hr class="ans-hr"> }
          @default { <p class="ans-p"><ng-container *ngTemplateOutlet="inline; context: { $implicit: line }" /></p> }
        }
      }
    </div>
    <ng-template #inline let-line>
      @for (part of parts(line); track $index) {
        @switch (part.kind) {
          @case ('bold') {<strong>{{ part.text }}</strong>}
          @case ('cite') {
            @if (citation(part.n!); as c) {<button type="button" class="cite" [class.on]="openN() === part.n" (click)="pick(c, $event)" [attr.aria-label]="'Source ' + part.n + ': ' + c.title" [title]="c.title">{{ part.n }}</button>} @else {<span class="cite dead">{{ part.n }}</span>}
          }
          @default {<ng-container>{{ part.text }}</ng-container>}
        }
      }
    </ng-template>
  `,
  imports: [NgTemplateOutlet]
})
export class AnswerComponent {
  private readonly textSig = signal('');
  private readonly citesSig = signal<Citation[]>([]);
  @Input({ required: true }) set text(v: string) { this.textSig.set(v ?? ''); }
  @Input() set citations(v: Citation[] | null | undefined) { this.citesSig.set(v ?? []); }
  @Output() cite = new EventEmitter<{ citation: Citation; anchor: HTMLElement }>();
  protected readonly openN = signal<number | null>(null);

  protected readonly lines = computed<AnswerLine[]>(() => answerLines(this.textSig()));

  protected parts(line: AnswerLine): Inline[] {
    return inlineParts(line.text);
  }

  protected citation(n: number): Citation | undefined {
    return this.citesSig().find(c => c.n === n);
  }

  protected pick(c: Citation, e: Event): void {
    e.stopPropagation();
    this.openN.set(c.n);
    this.cite.emit({ citation: c, anchor: e.currentTarget as HTMLElement });
  }
}
