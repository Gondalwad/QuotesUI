import { HttpErrorResponse, HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError } from 'rxjs';
import { AuthService } from './auth.service';

// QuotesAPI is reached through the relative /api prefix (baseUrlInterceptor
// adds the host). The token is only sent there, never to other hosts.
const QUOTES_API_PREFIX = '/api/';
// Auth endpoints never need the access token (login, refresh, register).
const AUTH_ENDPOINTS_PREFIX = '/api/auth/';
const QUOTES_PATH = /^\/api\/quotes([/?]|$)/;

function needsToken(req: HttpRequest<unknown>): boolean {
  // Reading quotes is public. Without a token those requests never wait for a
  // refresh, so the list appears just as fast for signed-in users.
  const isPublic = req.method === 'GET' && QUOTES_PATH.test(req.url);
  return (
    req.url.startsWith(QUOTES_API_PREFIX) &&
    !req.url.startsWith(AUTH_ENDPOINTS_PREFIX) &&
    !isPublic
  );
}

// Requests are immutable: clone() returns a copy with the extra header.
function withToken(req: HttpRequest<unknown>, token: string): HttpRequest<unknown> {
  return req.clone({ setHeaders: { Authorization: `Bearer ${token}` } });
}

const isUnauthorized = (err: unknown) => err instanceof HttpErrorResponse && err.status === 401;

// A functional interceptor runs for every HttpClient request. For requests
// that need a signed-in user it adds "Authorization: Bearer <token>",
// refreshing an expired token first. If the API still answers 401, it
// refreshes and repeats the request once. That is safe for POST too: a 401
// means the API did nothing with the request.
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!needsToken(req)) {
    return next(req);
  }

  const auth = inject(AuthService);

  return auth.validToken().pipe(
    switchMap((token) => {
      if (!token) return next(req);

      return next(withToken(req, token)).pipe(
        catchError((rejection: unknown) => {
          if (!isUnauthorized(rejection)) return throwError(() => rejection);

          return auth.replaceToken(token).pipe(
            switchMap((newToken) =>
              newToken ? next(withToken(req, newToken)) : throwError(() => rejection),
            ),
            catchError((err: unknown) => {
              // Even a new token is refused: stop here instead of looping.
              if (err !== rejection && isUnauthorized(err)) auth.expireSession();
              return throwError(() => err);
            }),
          );
        }),
      );
    }),
  );
};
