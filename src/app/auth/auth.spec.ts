import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, UrlTree, provideRouter } from '@angular/router';
import { Observable, firstValueFrom } from 'rxjs';
import { authGuard } from './auth.guard';
import { authInterceptor } from './auth.interceptor';
import { AuthService } from './auth.service';

const EMAIL = 'reader@example.com';
const UNAUTHORIZED = { status: 401, statusText: 'Unauthorized' };

// Tokens and responses below exist only in these tests.
describe('AuthService, authInterceptor and authGuard', () => {
  let http: HttpTestingController;
  let client: HttpClient;
  let auth: AuthService;

  // A new app, as after a page reload: memory is empty, localStorage is not.
  function loadApp(): void {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    client = TestBed.inject(HttpClient);
    auth = TestBed.inject(AuthService);
  }

  beforeEach(() => {
    localStorage.clear();
    loadApp();
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const tokens = (token: string) => ({ access_token: token, expires_in: 900, email: EMAIL });
  const refresh = () => http.expectOne('/api/auth/refresh');
  const collections = () => http.expectOne('/api/collections');
  const bearer = (req: ReturnType<typeof collections>) =>
    req.request.headers.get('Authorization');

  function signIn(token = 'token-1'): void {
    auth.login({ email: EMAIL, password: 'secret' }).subscribe();
    http.expectOne('/api/auth/login').flush(tokens(token));
  }

  // Sends a request that needs a signed-in user and records the outcome.
  function getCollections() {
    const result: { value?: unknown; error?: { status: number } } = {};
    client.get('/api/collections').subscribe({
      next: (value) => (result.value = value),
      error: (error) => (result.error = error),
    });
    return result;
  }

  // ---------- which requests carry what ----------

  it('sends no token before sign-in', () => {
    getCollections();
    expect(bearer(collections())).toBeNull();
  });

  it('sends the token to protected QuotesAPI requests only', () => {
    signIn();
    expect(auth.isAuthenticated()).toBe(true);
    expect(auth.userEmail()).toBe(EMAIL);

    getCollections();
    expect(bearer(collections())).toBe('Bearer token-1');
    client.post('/api/quotes', {}).subscribe();
    expect(bearer(http.expectOne('/api/quotes'))).toBe('Bearer token-1');

    // Public, or another host.
    for (const url of ['/api/quotes', '/api/quotes/1', 'https://example.com/data']) {
      client.get(url).subscribe();
      expect(bearer(http.expectOne(url))).toBeNull();
    }
  });

  it('uses the cookie and the CSRF header on auth requests only', () => {
    auth.login({ email: EMAIL, password: 'secret' }).subscribe();
    const login = http.expectOne('/api/auth/login');
    expect(login.request.withCredentials).toBe(true);
    expect(login.request.headers.get('X-Quotes-Client')).toBe('QuoteUI');
    login.flush(tokens('token-1'));

    client.get('/api/quotes').subscribe();
    expect(http.expectOne('/api/quotes').request.withCredentials).toBe(false);
  });

  it('stores no token in localStorage', () => {
    signIn('secret-token');
    expect(JSON.stringify({ ...localStorage })).not.toContain('secret-token');
  });

  // ---------- page reload ----------

  it('restores the session after a page reload', () => {
    signIn();
    loadApp();
    expect(auth.isAuthenticated()).toBe(false);

    auth.restoreSession();
    expect(auth.restoring()).toBe(true);
    const req = refresh();
    expect(req.request.withCredentials).toBe(true);
    expect(req.request.headers.get('X-Quotes-Client')).toBe('QuoteUI');
    req.flush(tokens('token-2'));

    expect(auth.restoring()).toBe(false);
    expect(auth.userEmail()).toBe(EMAIL);
    getCollections();
    expect(bearer(collections())).toBe('Bearer token-2');
  });

  it('sends no refresh for a visitor who never signed in', () => {
    auth.restoreSession();
    expect(auth.restoring()).toBe(false);
    http.expectNone('/api/auth/refresh');
  });

  it('shows the session as expired when the cookie is refused, and stops asking', () => {
    signIn();
    loadApp();
    auth.restoreSession();
    refresh().flush(null, UNAUTHORIZED);

    expect(auth.isAuthenticated()).toBe(false);
    expect(auth.sessionExpired()).toBe(true);
    loadApp();
    auth.restoreSession();
    http.expectNone('/api/auth/refresh');
  });

  it.each([0, 429, 503])('does not sign out when the refresh fails with %i', (status) => {
    signIn();
    loadApp();
    auth.restoreSession();
    if (status) refresh().flush(null, { status, statusText: 'Error' });
    else refresh().error(new ProgressEvent('error'));

    expect(auth.restoring()).toBe(false);
    expect(auth.sessionExpired()).toBe(false);

    // The next request that needs a token tries again.
    getCollections();
    refresh().flush(tokens('token-2'));
    expect(bearer(collections())).toBe('Bearer token-2');
  });

  it('makes protected requests wait for the restore, but not the public list', () => {
    signIn();
    loadApp();
    auth.restoreSession();

    client.get('/api/quotes').subscribe();
    http.expectOne('/api/quotes');
    getCollections();
    http.expectNone('/api/collections');

    refresh().flush(tokens('token-2')); // one refresh for both
    expect(bearer(collections())).toBe('Bearer token-2');
  });

  // ---------- expired and rejected tokens ----------

  it('refreshes an expired token before the request, once for all requests', () => {
    vi.useFakeTimers();
    signIn();
    vi.advanceTimersByTime(900_000);
    expect(auth.isAuthenticated()).toBe(true); // still signed in

    getCollections();
    client.post('/api/quotes', {}).subscribe();
    refresh().flush(tokens('token-2'));

    expect(bearer(collections())).toBe('Bearer token-2');
    expect(bearer(http.expectOne('/api/quotes'))).toBe('Bearer token-2');
  });

  it('on 401, refreshes and repeats the request once', () => {
    signIn();
    const result = getCollections();
    collections().flush(null, UNAUTHORIZED);
    refresh().flush(tokens('token-2'));

    const repeated = collections();
    expect(bearer(repeated)).toBe('Bearer token-2');
    repeated.flush([1]);
    expect(result).toEqual({ value: [1] });
  });

  it('a late 401 for an old token uses the newer one without another refresh', () => {
    signIn();
    client.get('/api/collections/1').subscribe();
    client.get('/api/collections/2').subscribe();
    http.expectOne('/api/collections/1').flush(null, UNAUTHORIZED);
    refresh().flush(tokens('token-2'));
    http.expectOne('/api/collections/1').flush({});

    http.expectOne('/api/collections/2').flush(null, UNAUTHORIZED);
    expect(bearer(http.expectOne('/api/collections/2'))).toBe('Bearer token-2');
  });

  it('ends the session when the refresh is refused too', () => {
    signIn();
    const result = getCollections();
    collections().flush(null, UNAUTHORIZED);
    refresh().flush(null, UNAUTHORIZED);

    expect(result.error?.status).toBe(401);
    expect(auth.isAuthenticated()).toBe(false);
    expect(auth.sessionExpired()).toBe(true);
  });

  it('does not loop when even the new token is refused', () => {
    signIn();
    const result = getCollections();
    collections().flush(null, UNAUTHORIZED);
    refresh().flush(tokens('token-2'));
    collections().flush(null, UNAUTHORIZED);

    expect(result.error?.status).toBe(401);
    expect(auth.sessionExpired()).toBe(true);
  });

  // ---------- logout ----------

  it('logout ends the session here and on the server', () => {
    signIn();
    auth.logout();

    expect(auth.isAuthenticated()).toBe(false);
    expect(auth.sessionExpired()).toBe(false);
    const req = http.expectOne('/api/auth/logout');
    expect(req.request.withCredentials).toBe(true);
    expect(req.request.headers.get('X-Quotes-Client')).toBe('QuoteUI');
    req.error(new ProgressEvent('error')); // offline: still signed out here

    loadApp();
    auth.restoreSession();
    http.expectNone('/api/auth/refresh');
  });

  it('a refresh that finishes after logout does not sign the user back in', () => {
    signIn();
    loadApp();
    auth.restoreSession();
    auth.logout();
    http.expectOne('/api/auth/logout').flush(null);
    refresh().flush(tokens('token-2'));

    expect(auth.isAuthenticated()).toBe(false);
  });

  // ---------- route guard ----------

  it('the guard waits for the restore, and sends signed-out users to login', async () => {
    const open = () =>
      firstValueFrom(
        TestBed.runInInjectionContext(() =>
          authGuard({} as never, { url: '/quotes/new' } as never),
        ) as Observable<boolean | UrlTree>,
      );

    const signedOut = await open();
    expect(TestBed.inject(Router).serializeUrl(signedOut as UrlTree)).toBe(
      '/login?returnUrl=%2Fquotes%2Fnew',
    );

    signIn();
    loadApp();
    auth.restoreSession();
    const afterReload = open();
    refresh().flush(tokens('token-2'));
    expect(await afterReload).toBe(true);
  });

  // ---------- several tabs ----------

  it('waits for its turn when another tab is refreshing', async () => {
    let grant!: () => Promise<void>;
    vi.stubGlobal('navigator', {
      locks: {
        request: (_name: string, _options: unknown, run: () => Promise<void>) =>
          new Promise<void>((resolve) => {
            grant = () => run().then(resolve);
          }),
      },
    });
    signIn();
    loadApp();
    auth.restoreSession();
    http.expectNone('/api/auth/refresh'); // the other tab has the lock

    const released = grant();
    refresh().flush(tokens('token-2'));
    await released; // lets the next tab go
    expect(auth.isAuthenticated()).toBe(true);
  });
});
