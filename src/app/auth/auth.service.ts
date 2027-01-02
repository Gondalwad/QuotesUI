import { HttpClient } from '@angular/common/http';
import { isPlatformServer } from '@angular/common';
import { Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  Observable,
  Subscription,
  catchError,
  defer,
  finalize,
  from,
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
import { MicrosoftAuthService } from './microsoft/microsoft-auth.service';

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
// Its value: how the user signed in.
const HINT_VALUES: Record<AuthSession['provider'], string> = {
  password: '1',
  microsoft: 'microsoft',
};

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
//
// Users of "Sign in with Microsoft" have a token from Microsoft instead. Its
// library keeps and renews it (see microsoft/); the rest works the same.
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly microsoft = inject(MicrosoftAuthService);
  private readonly loginUrl = '/api/auth/login';
  private readonly refreshUrl = '/api/auth/refresh';
  private readonly logoutUrl = '/api/auth/logout';
  private readonly registerUrl = '/api/auth/register';

  // The one writable session signal. Everything else is derived from it, so
  // the header, the login page and the interceptor can never disagree.
  private readonly session = signal<AuthSession | null>(null);
  private readonly expired = signal(false);
  // Starts true while prerendering: the saved HTML is the same for everyone, so
  // it must not say "Sign in" to a user who is signed in.
  private readonly restoringSession = signal(isPlatformServer(inject(PLATFORM_ID)));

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
      .pipe(map((response) => void this.startSession(toSession(response))));
  }

  // POST /api/auth/register. Creates the account only; call login() after it
  // to start a session.
  register(credentials: RegisterRequest): Observable<RegisterResponse> {
    return this.http.post<RegisterResponse>(this.registerUrl, credentials);
  }

  // Called once at startup (app.config.ts). Does not delay the first page.
  restoreSession(): void {
    if (this.microsoft.isReturning) return this.finishMicrosoftSignIn();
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
      : this.refresh(true);
  }

  // Signs out here at once, and tells the API to cancel the refresh token and
  // clear the cookie. If the API cannot be reached, the cookie stays until it
  // expires, but this app no longer uses it.
  logout(): void {
    const provider = this.provider();
    this.endSession(false);
    if (provider === 'microsoft') {
      this.microsoft.signOut().catch(() => undefined);
    } else if (provider) {
      this.http
        .post(this.logoutUrl, null, COOKIE_REQUEST)
        .subscribe({ error: () => undefined });
    }
  }

  // Ends the session because the API no longer accepts it.
  expireSession(): void {
    this.endSession(true);
  }

  private finishMicrosoftSignIn(): void {
    this.restoringSession.set(true);
    from(this.microsoft.finish())
      .pipe(finalize(() => this.restoringSession.set(false)))
      .subscribe((result) => {
        if (result) this.startSession(result.session);
        // Also takes Microsoft's answer out of the address and the history.
        void this.router.navigateByUrl(result?.returnUrl ?? '/login', { replaceUrl: true });
      });
  }

  // How the user is signed in, or was before the page was reloaded.
  private provider(): AuthSession['provider'] | null {
    return this.session()?.provider ?? readHint();
  }

  // Emits a new access token, or null if the session is over, which ends it
  // here too. `replace`: the current token was refused, so get another one.
  private refresh(replace = false): Observable<string | null> {
    this.refreshing ??= defer(() =>
      this.provider() === 'microsoft' ? this.refreshMicrosoft(replace) : this.refreshCookie(),
    ).pipe(
      finalize(() => (this.refreshing = undefined)),
      // Not cancelled when a caller leaves: the new cookie must arrive.
      shareReplay(1),
    );
    return this.refreshing;
  }

  private refreshMicrosoft(replace: boolean): Observable<string | null> {
    const version = this.sessionVersion;
    return from(this.microsoft.renew(replace)).pipe(
      map((session) => {
        if (version === this.sessionVersion) {
          if (session) this.startSession(session);
          else this.expireSession();
        }
        return this.session()?.accessToken ?? null;
      }),
    );
  }

  // POST /api/auth/refresh. The browser adds the cookie. Emits the new access
  // token, or null if the API refused the cookie, which ends the session.
  // Other failures (offline, 429, 5xx) are errors and leave the session as is.
  private refreshCookie(): Observable<string | null> {
    const version = this.sessionVersion;
    return oneTabAtATime(
      this.http.post<LoginResponse>(this.refreshUrl, null, COOKIE_REQUEST),
    ).pipe(
      map((response) => {
        if (version === this.sessionVersion) this.startSession(toSession(response));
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
  }

  private startSession(session: AuthSession): void {
    this.sessionVersion++;
    this.session.set(session);
    this.expired.set(false);
    writeHint(session.provider);
  }

  private endSession(expired: boolean): void {
    this.sessionVersion++;
    this.session.set(null);
    this.expired.set(expired);
    writeHint(null);
  }
}

function toSession(response: LoginResponse): AuthSession {
  return {
    provider: 'password',
    email: response.email,
    accessToken: response.access_token,
    expiresAt: Date.now() + response.expires_in * 1000,
  };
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
function readHint(): AuthSession['provider'] | null {
  try {
    const value = localStorage.getItem(SIGNED_IN_HINT);
    if (value === HINT_VALUES.microsoft) return 'microsoft';
    return value === HINT_VALUES.password ? 'password' : null;
  } catch {
    return null;
  }
}

function writeHint(provider: AuthSession['provider'] | null): void {
  try {
    if (provider) localStorage.setItem(SIGNED_IN_HINT, HINT_VALUES[provider]);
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
