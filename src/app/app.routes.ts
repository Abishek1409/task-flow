import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './guards/auth.guard';

// Lazy loaded routes: each page ships as its own chunk.
export const routes: Routes = [
  { path: '', redirectTo: '/home', pathMatch: 'full' },
  {
    path: 'login', title: 'Sign in · Margin', canActivate: [guestGuard],
    loadComponent: () => import('./components/auth/login.component').then(m => m.LoginComponent)
  },
  {
    path: 'register', title: 'Create account · Margin', canActivate: [guestGuard],
    loadComponent: () => import('./components/auth/register.component').then(m => m.RegisterComponent)
  },
  {
    path: 'home', title: 'Home · Margin', canActivate: [authGuard],
    loadComponent: () => import('./components/home/home.component').then(m => m.HomeComponent)
  },
  {
    path: 'p/:id', title: 'Page · Margin', canActivate: [authGuard],
    loadComponent: () => import('./components/page-editor/page-editor.component').then(m => m.PageEditorComponent)
  },
  {
    path: 'nb/:id', title: 'Notebook · Margin', canActivate: [authGuard],
    loadComponent: () => import('./components/notebook/notebook.component').then(m => m.NotebookComponent)
  },
  {
    path: 'tasks', title: 'Tasks · Margin', canActivate: [authGuard],
    loadComponent: () => import('./components/dashboard/dashboard.component').then(m => m.DashboardComponent)
  },
  { path: 'dashboard', redirectTo: '/tasks' },
  {
    path: 'profile', title: 'Settings · Margin', canActivate: [authGuard],
    loadComponent: () => import('./components/profile/profile.component').then(m => m.ProfileComponent)
  },
  { path: '**', redirectTo: '/home' }
];
