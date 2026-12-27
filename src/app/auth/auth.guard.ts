import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { catchError, map, of } from 'rxjs';
import { AuthService } from './auth.service';

// Route guard: opens the page only for a signed-in user. After a reload it
// waits until the session is restored. Otherwise it redirects to
// /login?returnUrl=<this page>, so the user comes back here after signing in.
// Usage: { path: ..., canActivate: [authGuard] }
export const authGuard: CanActivateFn = (_route, state) => {
  const loginPage = inject(Router).createUrlTree(['/login'], {
    queryParams: { returnUrl: state.url },
  });

  return inject(AuthService)
    .validToken()
    .pipe(
      map((token) => (token ? true : loginPage)),
      // The API could not be reached.
      catchError(() => of(loginPage)),
    );
};
