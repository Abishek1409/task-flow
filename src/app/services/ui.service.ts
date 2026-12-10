import { Injectable, effect, signal } from '@angular/core';

export type ThemeChoice = 'system' | 'light' | 'dark';
const THEME_KEY = 'margin.theme';
const SIDEBAR_KEY = 'margin.sidebar';
const EXPANDED_KEY = 'margin.expanded';

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* private mode */ }
}

/** Shell state shared by the sidebar, the command palette and pages: theme, panels, tree state. */
@Injectable({ providedIn: 'root' })
export class UiService {
  readonly theme = signal<ThemeChoice>((read(THEME_KEY) as ThemeChoice) || 'system');
  /** Desktop: sidebar shown or hidden. Mobile: drawer open or closed. */
  readonly sidebarCollapsed = signal(read(SIDEBAR_KEY) === 'collapsed');
  readonly drawerOpen = signal(false);
  readonly paletteOpen = signal(false);
  readonly trashOpen = signal(false);
  readonly expanded = signal<Set<string>>(new Set(JSON.parse(read(EXPANDED_KEY) || '[]') as string[]));

  private media = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: light)') : null;
  readonly systemLight = signal(!!this.media?.matches);

  constructor() {
    this.media?.addEventListener('change', e => this.systemLight.set(e.matches));
    effect(() => {
      const choice = this.theme();
      const light = choice === 'light' || (choice === 'system' && this.systemLight());
      const root = document.documentElement;
      root.dataset['theme'] = light ? 'light' : 'dark';
      root.style.colorScheme = light ? 'light' : 'dark';
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', light ? '#fbfbfa' : '#0f0f0f');
      write(THEME_KEY, choice);
    });
    effect(() => write(SIDEBAR_KEY, this.sidebarCollapsed() ? 'collapsed' : 'open'));
    effect(() => write(EXPANDED_KEY, JSON.stringify([...this.expanded()])));
  }

  isLight(): boolean {
    return document.documentElement.dataset['theme'] === 'light';
  }

  cycleTheme(): void {
    this.theme.set(this.isLight() ? 'dark' : 'light');
  }

  toggleSidebar(): void {
    if (matchMedia('(max-width: 900px)').matches) this.drawerOpen.update(v => !v);
    else this.sidebarCollapsed.update(v => !v);
  }

  toggleExpanded(id: string, open?: boolean): void {
    this.expanded.update(set => {
      const next = new Set(set);
      const want = open ?? !next.has(id);
      if (want) next.add(id); else next.delete(id);
      return next;
    });
  }
}
