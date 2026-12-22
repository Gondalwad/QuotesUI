import { Routes } from '@angular/router';
import { QuotesComponent } from './quotes/quotes.component';

// Each page is a route. loadComponent splits a page into its own bundle,
// downloaded the first time someone opens it.
export const routes: Routes = [
  { path: '', component: QuotesComponent, title: 'Quotes' },
  {
    path: 'login',
    loadComponent: () => import('./login/login.component').then((m) => m.LoginComponent),
    title: 'Sign in · Quotes',
  },
  { path: '**', redirectTo: '' },
];
