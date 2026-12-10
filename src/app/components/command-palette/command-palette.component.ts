import { Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { IconComponent } from '../icon/icon.component';
import { NotesService } from '../../services/notes.service';
import { UiService } from '../../services/ui.service';

interface Item {
  id: string;
  icon: string;
  label: string;
  detail?: string;
  group: 'Pages' | 'Notebooks' | 'Actions';
  run: () => void;
}

/** Ctrl K / Cmd K: search every page and notebook, and run common actions, from the keyboard. */
@Component({
  selector: 'app-command-palette',
  standalone: true,
  imports: [IconComponent],
  template: `
    @if (ui.paletteOpen()) {
      <div class="tf-modal-backdrop palette-backdrop" (click)="close()" animate.leave="tf-leave">
        <div class="palette" role="dialog" aria-modal="true" aria-label="Search and commands" (click)="$event.stopPropagation()">
          <div class="palette-input">
            <app-icon name="search" [size]="18" />
            <input #input type="text" [value]="query()" (input)="setQuery($any($event.target).value)"
              (keydown)="onKey($event)" placeholder="Search pages and notebooks, or type a command"
              aria-label="Search" role="combobox" aria-controls="palette-list" [attr.aria-activedescendant]="'pi-' + active()" autocomplete="off" spellcheck="false">
            <kbd>Esc</kbd>
          </div>
          <div class="palette-list" id="palette-list" role="listbox">
            @for (item of items(); track item.id; let i = $index) {
              @if (i === 0 || items()[i - 1].group !== item.group) {
                <div class="palette-group">{{ item.group === 'Pages' && !query() ? 'Recent pages' : item.group }}</div>
              }
              <button type="button" class="palette-item" [id]="'pi-' + i" role="option" [attr.aria-selected]="i === active()"
                [class.active]="i === active()" (mouseenter)="active.set(i)" (click)="run(item)">
                <app-icon [name]="item.icon" [size]="17" />
                <span class="palette-label">{{ item.label }}</span>
                @if (item.detail) { <span class="palette-detail">{{ item.detail }}</span> }
              </button>
            } @empty {
              <div class="palette-empty">Nothing matches "{{ query() }}". Press Enter to create a page with this title.</div>
            }
          </div>
        </div>
      </div>
    }
  `
})
export class CommandPaletteComponent {
  protected ui = inject(UiService);
  private notes = inject(NotesService);
  private router = inject(Router);
  private input = viewChild<ElementRef<HTMLInputElement>>('input');

  protected readonly query = signal('');
  protected readonly active = signal(0);

  protected readonly items = computed<Item[]>(() => {
    const q = this.query().trim().toLowerCase();
    const pages: Item[] = this.notes.search(q, 12).map(({ page, snippet }) => ({
      id: 'p' + page.id, icon: page.icon, group: 'Pages', label: page.title || 'Untitled',
      detail: snippet || this.notes.ancestors(page.id).map(a => a.title || 'Untitled').join(' / '),
      run: () => this.router.navigate(['/p', page.id])
    }));
    const notebooks: Item[] = this.notes.notebooks()
      .filter(n => !q || (n.title || 'untitled notebook').toLowerCase().includes(q))
      .slice(0, 6)
      .map(n => ({
        id: 'n' + n.id, icon: 'notebook', group: 'Notebooks', label: n.title || 'Untitled notebook',
        detail: `${n.sources.length} sources`, run: () => this.router.navigate(['/nb', n.id])
      }));
    const actions: Item[] = [
      { id: 'a-page', icon: 'file-plus', group: 'Actions', label: q ? `New page "${this.query().trim()}"` : 'New page', run: () => this.newPage() },
      { id: 'a-nb', icon: 'notebook', group: 'Actions', label: 'New notebook', run: () => this.router.navigate(['/nb', this.notes.createNotebook('').id]) },
      { id: 'a-home', icon: 'home', group: 'Actions', label: 'Go to home', run: () => this.router.navigate(['/home']) },
      { id: 'a-tasks', icon: 'check-square', group: 'Actions', label: 'Go to tasks', run: () => this.router.navigate(['/tasks']) },
      { id: 'a-theme', icon: 'sun', group: 'Actions', label: 'Switch light or dark theme', run: () => this.ui.cycleTheme() },
      { id: 'a-trash', icon: 'trash', group: 'Actions', label: 'Open trash', run: () => this.ui.trashOpen.set(true) },
      { id: 'a-settings', icon: 'settings', group: 'Actions', label: 'Settings', run: () => this.router.navigate(['/profile']) }
    ].filter(a => !q || a.label.toLowerCase().includes(q) || a.id === 'a-page') as Item[];
    return [...pages, ...notebooks, ...actions];
  });

  constructor() {
    effect(() => {
      if (this.ui.paletteOpen()) {
        this.query.set('');
        this.active.set(0);
        setTimeout(() => this.input()?.nativeElement.focus());
      }
    });
  }

  protected setQuery(v: string): void {
    this.query.set(v);
    this.active.set(0);
  }

  protected onKey(e: KeyboardEvent): void {
    const n = this.items().length;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.active.set(n ? (this.active() + 1) % n : 0); this.scroll(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.active.set(n ? (this.active() - 1 + n) % n : 0); this.scroll(); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      const item = this.items()[this.active()];
      if (item) this.run(item); else this.newPage();
    } else if (e.key === 'Escape') { e.preventDefault(); this.close(); }
  }

  private scroll(): void {
    setTimeout(() => document.getElementById('pi-' + this.active())?.scrollIntoView({ block: 'nearest' }));
  }

  protected run(item: Item): void {
    this.close();
    item.run();
  }

  private newPage(): void {
    this.close();
    const page = this.notes.createPage({ title: this.query().trim() });
    void this.router.navigate(['/p', page.id]);
  }

  protected close(): void {
    this.ui.paletteOpen.set(false);
  }
}
