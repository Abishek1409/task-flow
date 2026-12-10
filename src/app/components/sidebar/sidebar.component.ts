import { Component, HostListener, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { IconComponent } from '../icon/icon.component';
import { NotesService } from '../../services/notes.service';
import { AuthService } from '../../services/auth.service';
import { UiService } from '../../services/ui.service';
import { ToastService } from '../../services/toast.service';
import { Page } from '../../models/note.model';
import { TEMPLATES } from '../../utils/templates';

@Component({
  selector: 'app-sidebar',
  standalone: true,
  imports: [RouterLink, RouterLinkActive, NgTemplateOutlet, IconComponent],
  templateUrl: './sidebar.component.html'
})
export class SidebarComponent {
  protected notes = inject(NotesService);
  protected auth = inject(AuthService);
  protected ui = inject(UiService);
  private toast = inject(ToastService);
  private router = inject(Router);

  protected readonly templates = TEMPLATES;
  protected readonly menuFor = signal<string | null>(null);
  protected readonly accountOpen = signal(false);
  protected readonly templatesOpen = signal(false);
  protected readonly dragId = signal<string | null>(null);
  protected readonly dropTarget = signal<string | null>(null);
  protected readonly roots = computed(() => this.notes.children(null));
  protected readonly isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

  protected syncLabel = computed(() => ({
    idle: '', loading: 'Loading', saving: 'Saving', saved: 'All changes saved', offline: 'Offline, will save later', error: 'Not saved, retrying'
  })[this.notes.syncState()]);

  @HostListener('document:click')
  protected closeMenus(): void {
    this.menuFor.set(null);
    this.accountOpen.set(false);
    this.templatesOpen.set(false);
  }

  protected title(p: Page): string {
    return p.title.trim() || 'Untitled';
  }

  protected newPage(parentId: string | null = null): void {
    try {
      const page = this.notes.createPage({ parentId });
      if (parentId) this.ui.toggleExpanded(parentId, true);
      this.go(['/p', page.id]);
    } catch (e) {
      this.toast.error((e as Error).message);
    }
  }

  protected fromTemplate(key: string): void {
    const page = this.notes.createFromTemplate(key);
    this.templatesOpen.set(false);
    this.go(['/p', page.id]);
  }

  protected newNotebook(): void {
    try {
      const nb = this.notes.createNotebook('');
      this.go(['/nb', nb.id]);
    } catch (e) {
      this.toast.error((e as Error).message);
    }
  }

  protected go(commands: unknown[]): void {
    this.ui.drawerOpen.set(false);
    void this.router.navigate(commands);
  }

  protected toggleMenu(id: string, event: Event): void {
    event.stopPropagation();
    this.accountOpen.set(false);
    this.menuFor.set(this.menuFor() === id ? null : id);
  }

  protected favorite(p: Page): void {
    this.notes.updatePage(p.id, { favorite: !p.favorite });
    this.menuFor.set(null);
  }

  protected duplicate(p: Page): void {
    const copy = this.notes.duplicatePage(p.id);
    this.menuFor.set(null);
    if (copy) this.go(['/p', copy.id]);
  }

  protected trash(p: Page): void {
    this.notes.trashPage(p.id);
    this.menuFor.set(null);
    this.toast.show(`Moved "${this.title(p)}" to trash`, 'info', {
      actionLabel: 'Undo', action: () => this.notes.restorePage(p.id)
    });
    if (this.router.url.includes(p.id)) void this.router.navigate(['/home']);
  }

  // ---------- Drag a page onto another to nest it ----------

  protected onDragStart(event: DragEvent, p: Page): void {
    this.dragId.set(p.id);
    event.dataTransfer?.setData('text/plain', p.id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  }

  protected onDragOver(event: DragEvent, targetId: string | null): void {
    const id = this.dragId();
    if (!id || id === targetId) return;
    if (targetId && this.notes.ancestors(targetId).some(a => a.id === id)) return;
    event.preventDefault();
    this.dropTarget.set(targetId ?? 'root');
  }

  protected onDrop(event: DragEvent, targetId: string | null): void {
    event.preventDefault();
    const id = this.dragId();
    if (id && id !== targetId) {
      this.notes.movePage(id, targetId);
      if (targetId) this.ui.toggleExpanded(targetId, true);
    }
    this.onDragEnd();
  }

  protected onDragEnd(): void {
    this.dragId.set(null);
    this.dropTarget.set(null);
  }

  protected logout(): void {
    void this.auth.logout();
  }
}
