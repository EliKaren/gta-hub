import { Routes } from '@angular/router';
import { HomeComponent } from './pages/home/home';

export const routes: Routes = [
  { path: '', component: HomeComponent },
  {
    path: 'analizador-jira',
    loadComponent: () =>
      import('./pages/analizador-jira/analizador-jira').then(m => m.AnalizadorJiraComponent)
  },
  { path: '**', redirectTo: '' }
];
