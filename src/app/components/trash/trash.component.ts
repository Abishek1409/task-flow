import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { IconComponent } from '../icon/icon.component';
import { NotesService } from '../../services/notes.service';
import { UiService } from '../../services/ui.service';
import { Page } from '../../models/note.model';

@Component({
  selector: 'app-trash',
  standalone: true,
  imports: [IconComponent],
  template: `
    @if (ui.trashOpen()) {
      <div class="tf-modal-backdrop" (click)="ui.trashOpen.set(false)" animate.leave="tf-leave">
        <div class="tf-modal small sheet" role="dialog" aria-modal="true" aria-labelledby="trash-title" (click)="$event.stopPropagation()" (keydown.escape)="ui.trashOpen.set(false)">
          <header class="sheet-head">
            <h2 id="trash-title">Trash</h2>
            <button type="button" class="icon-btn" (click)="ui.trashOpen.set(false)" aria-label="Close"><app-icon name="x" [size]="18" /></button>
          </header>
          @if (notes.trash().length) {
            <p class="muted sheet-sub">Restore a page to bring it back with everything inside it.</p>
            <ul class="trash-list">
              @for (p of notes.trash(); track p.id) {
                <li class="trash-row">
                  <app-icon [name]="p.icon" [size]="16" />
                  <span class="trash-title">{{ p.title || 'Untitled' }}</span>
                  <span class="trash-when mono">{{ when(p) }}</span>
                  <button type="button" class="btn-ghost sm" (click)="restore(p)"><app-icon name="restore" [size]="15" />Restore</button>
                  <button type="button" class="icon-btn sm danger" (click)="notes.deleteForever(p.id)" [attr.aria-label]="'Delete ' + (p.title || 'Untitled') + ' forever'" title="Delete forever">
                    <app-icon name="trash" [size]="15" />
                  </button>
                </li>
              }
            </ul>
            <footer class="sheet-foot">
              <button type="button" class="btn-danger" (click)="confirmEmpty()">Empty trash</button>
            </footer>
          } @else {
            <div class="empty-mini">
              <app-icon name="trash" [size]="22" />
              <p>The trash is empty. Pages you delete wait here until you remove them for good.</p>
            </div>
          }
        </div>
      </div>
    }
  `
})
export class TrashComponent {
  protected notes = inject(NotesService);
  protected ui = inject(UiService);
  private router = inject(Router);

  protected when(p: Page): string {
    return new Date(p.updatedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }

  protected restore(p: Page): void {
    this.notes.restorePage(p.id);
    this.ui.trashOpen.set(false);
    void this.router.navigate(['/p', p.id]);
  }

  protected confirmEmpty(): void {
    if (confirm(`Delete ${this.notes.trash().length} pages forever? This cannot be undone.`)) this.notes.emptyTrash();
  }
}
