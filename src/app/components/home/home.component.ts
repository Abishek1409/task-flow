import { Component, computed, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { IconComponent } from '../icon/icon.component';
import { NotesService } from '../../services/notes.service';
import { AuthService } from '../../services/auth.service';
import { TaskService } from '../../services/task.service';
import { UiService } from '../../services/ui.service';
import { Page } from '../../models/note.model';
import { TEMPLATES } from '../../utils/templates';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [RouterLink, IconComponent],
  template: `
    <div class="home">
      <header class="home-head">
        <h1>{{ greeting() }}{{ auth.user()?.firstName ? ', ' + auth.user()?.firstName : '' }}</h1>
        <p class="muted">{{ summary() }}</p>
      </header>

      <div class="home-actions">
        <button type="button" class="btn-primary" (click)="newPage()"><app-icon name="file-plus" [size]="18" />New page</button>
        <button type="button" class="btn" (click)="newNotebook()"><app-icon name="notebook" [size]="18" />New notebook</button>
        <button type="button" class="btn-ghost" (click)="ui.paletteOpen.set(true)"><app-icon name="search" [size]="18" />Search</button>
      </div>

      @if (!notes.loaded()) {
        <div class="home-grid">
          <section class="home-recent"><div class="sk sk-line w40"></div>@for (i of [1,2,3,4]; track i) { <div class="sk sk-row"></div> }</section>
          <section class="home-side"><div class="sk sk-card"></div><div class="sk sk-card"></div></section>
        </div>
      } @else {
        <div class="home-grid">
          <section class="home-recent" aria-labelledby="recent-h">
            <h2 id="recent-h" class="home-h">Jump back in</h2>
            @if (notes.recent().length) {
              <ul class="recent-list">
                @for (p of notes.recent(); track p.id) {
                  <li>
                    <a class="recent-row" [routerLink]="['/p', p.id]">
                      <span class="recent-icon"><app-icon [name]="p.icon" [size]="18" /></span>
                      <span class="recent-main">
                        <span class="recent-title">{{ p.title || 'Untitled' }}</span>
                        <span class="recent-snippet">{{ snippet(p) }}</span>
                      </span>
                      <span class="recent-when mono">{{ ago(p.updatedAt) }}</span>
                    </a>
                  </li>
                }
              </ul>
            } @else {
              <div class="empty-mini">
                <app-icon name="pen" [size]="22" />
                <p>Your pages will show up here. Start with a blank page or a template.</p>
              </div>
            }
          </section>

          <aside class="home-side">
            <section aria-labelledby="nb-h">
              <h2 id="nb-h" class="home-h">Notebooks</h2>
              <div class="nb-cards">
                @for (nb of notes.notebooks(); track nb.id) {
                  <a class="nb-card" [routerLink]="['/nb', nb.id]">
                    <span class="nb-card-icon"><app-icon name="notebook" [size]="18" /></span>
                    <span class="nb-card-title">{{ nb.title || 'Untitled notebook' }}</span>
                    <span class="nb-card-meta mono">{{ nb.sources.length }} {{ nb.sources.length === 1 ? 'source' : 'sources' }} · {{ nb.chat.length }} messages</span>
                  </a>
                }
                <button type="button" class="nb-card add" (click)="newNotebook()">
                  <span class="nb-card-icon"><app-icon name="plus" [size]="18" /></span>
                  <span class="nb-card-title">New notebook</span>
                  <span class="nb-card-meta">Add sources, then ask questions with citations</span>
                </button>
              </div>
            </section>

            @if (openTasks() > 0) {
              <a class="home-tasks" routerLink="/tasks">
                <app-icon name="check-square" [size]="18" />
                <span><b>{{ openTasks() }} open {{ openTasks() === 1 ? 'task' : 'tasks' }}</b>
                  @if (dueToday() > 0) { <small>{{ dueToday() }} due today</small> }</span>
                <app-icon name="chevron-right" [size]="16" />
              </a>
            }
          </aside>
        </div>

        <section class="home-templates" aria-labelledby="tpl-h">
          <h2 id="tpl-h" class="home-h">Start from a template</h2>
          <div class="tpl-row">
            @for (t of templates; track t.key) {
              <button type="button" class="tpl" (click)="fromTemplate(t.key)">
                <app-icon [name]="t.icon" [size]="20" />
                <b>{{ t.label }}</b>
                <small>{{ t.hint }}</small>
              </button>
            }
          </div>
        </section>
      }
    </div>
  `
})
export class HomeComponent {
  protected notes = inject(NotesService);
  protected auth = inject(AuthService);
  protected ui = inject(UiService);
  private tasks = inject(TaskService);
  private router = inject(Router);
  protected readonly templates = TEMPLATES.filter(t => t.key !== 'blank');

  protected readonly openTasks = computed(() => this.tasks.taskStats().pending + this.tasks.taskStats().inProgress);
  protected readonly dueToday = computed(() => this.tasks.taskStats().dueToday);

  protected greeting(): string {
    const h = new Date().getHours();
    return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  }

  protected summary(): string {
    const pages = this.notes.livePages().length;
    const nbs = this.notes.notebooks().length;
    return `${pages} ${pages === 1 ? 'page' : 'pages'} and ${nbs} ${nbs === 1 ? 'notebook' : 'notebooks'} in your workspace.`;
  }

  protected snippet(p: Page): string {
    const text = p.blocks.filter(b => b.text.trim() && !b.type.startsWith('h')).map(b => b.text).join(' ').replace(/\s+/g, ' ').trim();
    return text ? text.slice(0, 110) : 'Empty page';
  }

  protected ago(iso: string): string {
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
    return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }

  protected newPage(): void {
    void this.router.navigate(['/p', this.notes.createPage().id]);
  }

  protected newNotebook(): void {
    void this.router.navigate(['/nb', this.notes.createNotebook('').id]);
  }

  protected fromTemplate(key: string): void {
    void this.router.navigate(['/p', this.notes.createFromTemplate(key).id]);
  }
}
