import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import {
  Observable,
  Subscription,
  catchError,
  defer,
  finalize,
  map,
  of,
  shareReplay,
  tap,
  throwError,
} from 'rxjs';
import { toAppError } from '../core/http/app-error';
import {
  AuthSession,
  LoginRequest,
  LoginResponse,
  RegisterRequest,
  RegisterResponse,
} from './auth.model';

// Sent to login, refresh and logout only.
// - withCredentials lets the browser store and send the refresh cookie. No
//   other request needs it, and turning it on for GET /api/quotes would stop
//   the browser from reusing the preload in index.html.
// - The API requires X-Quotes-Client, which other websites cannot send (CSRF).
const COOKIE_REQUEST = {
  withCredentials: true,
  headers: { 'X-Quotes-Client': 'QuoteUI' },
};

// Remembers that this browser has signed in, so other visitors do not cause a
// pointless refresh on every page load. It is not a token and proves nothing.
const SIGNED_IN_HINT = 'quotes.signedIn';

// Replace the access token this long before it expires, so it cannot expire
// on its way to the API.
const REFRESH_EARLY_MS = 60_000;

// Holds the signed-in user's session.
//
// Where the tokens are:
// - Access token (15 minutes): in memory only, never in web storage, where
//   any script on the page could read it.
// - Refresh token (7 days): in an HttpOnly cookie that no script can read,
//   this one included. The browser sends it to /api/auth by itself.
//
// A page reload clears the memory; restoreSession() then uses the cookie to
// get a new access token. Expired access tokens are replaced the same way,
// when a request needs one. There is no timer on purpose: a forgotten tab
// would otherwise keep waking the database.
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly loginUrl = '/api/auth/login';
  private readonly refreshUrl = '/api/auth/refresh';
  private readonly logoutUrl = '/api/auth/logout';
  private readonly registerUrl = '/api/auth/register';

  // The one writable session signal. Everything else is derived from it, so
  // the header, the login page and the interceptor can never disagree.
  private readonly session = signal<AuthSession | null>(null);
  private readonly expired = signal(false);
  private readonly restoringSession = signal(false);

  // The refresh in progress, shared by everyone who needs its result.
  private refreshing: Observable<string | null> | undefined;
  // Goes up when a session starts or ends, so the answer to an older refresh
  // cannot sign a user back in after they signed out.
  private sessionVersion = 0;

  // Read-only views for components (they cannot call .set() on these).
  readonly isAuthenticated = computed(() => this.session() !== null);
  readonly userEmail = computed(() => this.session()?.email ?? null);
  // True after a session ended because the API refused it (not on logout).
  readonly sessionExpired = this.expired.asReadonly();
  // True while a page load is finding out whether the user is signed in.
  readonly restoring = this.restoringSession.asReadonly();

  // POST /api/auth/login. On 200 the session starts; errors are passed on
  // to the caller (see describeLoginError for the messages).
  login(credentials: LoginRequest): Observable<void> {
    return this.http
      .post<LoginResponse>(this.loginUrl, credentials, COOKIE_REQUEST)
      .pipe(map((response) => void this.startSession(response)));
  }

  // POST /api/auth/register. Creates the account only; call login() after it
  // to start a session.
  register(credentials: RegisterRequest): Observable<RegisterResponse> {
    return this.http.post<RegisterResponse>(this.registerUrl, credentials);
  }

  // Called once at startup (app.config.ts). Does not delay the first page.
  restoreSession(): void {
    if (!readHint()) return;
    this.restoringSession.set(true);
    this.refresh()
      .pipe(finalize(() => this.restoringSession.set(false)))
      // Unreachable API: the next request that needs a token tries again.
      .subscribe({ error: () => undefined });
  }

  // A token that is valid now, refreshing first if needed. Emits null when
  // the user is not signed in. Fails when the API cannot be reached, because
  // then we do not know whether the user is still signed in.
  validToken(): Observable<string | null> {
    const current = this.session();
    if (current && Date.now() < current.expiresAt - REFRESH_EARLY_MS) {
      return of(current.accessToken);
    }
    return current || readHint() ? this.refresh() : of(null);
  }

  // A new token after the API rejected this one with 401. If another request
  // has already replaced it, that newer token is used.
  replaceToken(rejectedToken: string): Observable<string | null> {
    const current = this.session();
    return current && current.accessToken !== rejectedToken
      ? of(current.accessToken)
      : this.refresh();
  }

  // Signs out here at once, and tells the API to cancel the refresh token and
  // clear the cookie. If the API cannot be reached, the cookie stays until it
  // expires, but this app no longer uses it.
  logout(): void {
    const wasSignedIn = this.session() !== null || readHint();
    this.endSession(false);
    if (wasSignedIn) {
      this.http
        .post(this.logoutUrl, null, COOKIE_REQUEST)
        .subscribe({ error: () => undefined });
    }
  }

  // Ends the session because the API no longer accepts it.
  expireSession(): void {
    this.endSession(true);
  }

  // POST /api/auth/refresh. The browser adds the cookie. Emits the new access
  // token, or null if the API refused the cookie, which ends the session.
  // Other failures (offline, 429, 5xx) are errors and leave the session as is.
  private refresh(): Observable<string | null> {
    this.refreshing ??= defer(() => {
      const version = this.sessionVersion;
      return oneTabAtATime(
        this.http.post<LoginResponse>(this.refreshUrl, null, COOKIE_REQUEST),
      ).pipe(
        map((response) => {
          if (version === this.sessionVersion) this.startSession(response);
          return this.session()?.accessToken ?? null;
        }),
        catchError((err: unknown) => {
          if (![400, 401, 403].includes(toAppError(err).status)) {
            return throwError(() => err);
          }
          if (version === this.sessionVersion) this.expireSession();
          return of(this.session()?.accessToken ?? null);
        }),
      );
    }).pipe(
      finalize(() => (this.refreshing = undefined)),
      // Not cancelled when a caller leaves: the new cookie must arrive.
      shareReplay(1),
    );
    return this.refreshing;
  }

  private startSession(response: LoginResponse): void {
    this.sessionVersion++;
    this.session.set({
      email: response.email,
      accessToken: response.access_token,
      expiresAt: Date.now() + response.expires_in * 1000,
    });
    this.expired.set(false);
    writeHint(true);
  }

  private endSession(expired: boolean): void {
    this.sessionVersion++;
    this.session.set(null);
    this.expired.set(expired);
    writeHint(false);
  }
}

// Runs the request while no other tab is running one. Each refresh replaces
// the shared cookie, so tabs that refresh together would send an old one.
// The API tolerates that for a short time; this avoids it. Browsers without
// Web Locks just send the request.
function oneTabAtATime<T>(request: Observable<T>): Observable<T> {
  if (typeof navigator === 'undefined' || !navigator.locks) return request;

  return new Observable<T>((subscriber) => {
    const waiting = new AbortController();
    let running: Subscription | undefined;

    navigator.locks
      .request(
        'quotes-refresh',
        { signal: waiting.signal },
        // The lock is held until this promise resolves.
        () =>
          new Promise<void>((release) => {
            running = request.pipe(finalize(release)).subscribe({
              next: (value) => subscriber.next(value),
              error: (err: unknown) => subscriber.error(err),
              complete: () => subscriber.complete(),
            });
          }),
      )
      .catch((err: unknown) => subscriber.error(err));

    return () => {
      waiting.abort();
      running?.unsubscribe();
    };
  });
}

// localStorage throws when the browser blocks it. The app then works as if
// there were no hint: the user signs in again after a reload.
function readHint(): boolean {
  try {
    return localStorage.getItem(SIGNED_IN_HINT) === '1';
  } catch {
    return false;
  }
}

function writeHint(signedIn: boolean): void {
  try {
    if (signedIn) localStorage.setItem(SIGNED_IN_HINT, '1');
    else localStorage.removeItem(SIGNED_IN_HINT);
  } catch {
    // Storage is blocked: see readHint.
  }
}

// A readable message for a failed POST /api/auth/login. Only the cases
// where sign-in needs different wording; the rest use AppError's message.
export function describeLoginError(err: unknown): string {
  const error = toAppError(err);
  switch (error.kind) {
    // 401 has no body. It means an unknown email or a wrong password; the
    // message does not say which, so it cannot be used to find accounts.
    case 'unauthorized':
      return 'Incorrect email or password.';
    case 'server':
      return 'The server could not sign you in right now. Please try again in a moment.';
    default:
      // network; 400 with a JSON-string body such as "Email and password
      // are required." (AppError uses that string as its message).
      return error.message;
  }
}

// A readable message for a failed POST /api/auth/register.
export function describeRegisterError(err: unknown): string {
  const error = toAppError(err);
  switch (error.kind) {
    case 'conflict':
      return 'An account with this email already exists. Sign in instead, or use another email.';
    case 'server':
      return 'The server could not create your account right now. Please try again in a moment.';
    default:
      // network; 400 with a JSON-string body such as "Invalid email format."
      return error.message;
  }
}
