import { Directive, ElementRef, Input, OnChanges, OnDestroy, inject } from '@angular/core';

/** Animates a number from its previous value to the new one (eased, ~600 ms). */
@Directive({ selector: '[appCountUp]', standalone: true })
export class CountUpDirective implements OnChanges, OnDestroy {
  @Input({ required: true }) appCountUp = 0;
  @Input() countUpSuffix = '';

  private el = inject(ElementRef<HTMLElement>);
  private current = 0;
  private frame = 0;

  ngOnChanges(): void {
    cancelAnimationFrame(this.frame);
    const from = this.current;
    const to = Number.isFinite(this.appCountUp) ? this.appCountUp : 0;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce || from === to) {
      this.render(to);
      return;
    }
    const start = performance.now();
    const duration = 600;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      this.render(Math.round(from + (to - from) * eased));
      if (t < 1) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.frame);
  }

  private render(value: number): void {
    this.current = value;
    // textContent, never innerHTML.
    this.el.nativeElement.textContent = `${value}${this.countUpSuffix}`;
  }
}
