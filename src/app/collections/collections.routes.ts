import { ActivatedRouteSnapshot, Routes } from '@angular/router';
import { authGuard } from '../auth/auth.guard';

// Everything under /collections (see app.routes.ts).
export const collectionRoutes: Routes = [
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./my-collections/my-collections.component').then((m) => m.MyCollectionsComponent),
    title: 'My collections · Quotes',
  },
  {
    path: ':id',
    canActivate: [authGuard],
    // From the path itself, so ;id=5 or ?id=5 cannot replace it.
    resolve: { id: (route: ActivatedRouteSnapshot) => route.url[0].path },
    loadComponent: () =>
      import('./collection-detail/collection-detail.component').then(
        (m) => m.CollectionDetailComponent,
      ),
    title: 'Collection · Quotes',
  },
];
