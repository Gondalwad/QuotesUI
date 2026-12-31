import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { InteractionRequiredAuthError } from '@azure/msal-browser';
import { firstValueFrom } from 'rxjs';
import { routes } from '../../app.routes';
import { apiInterceptors } from '../../core/http';
import { AuthService } from '../auth.service';
import { MICROSOFT_CLIENT } from './microsoft.config';

const HINT = 'quotes.signedIn';

// Microsoft's library is replaced by a fake; everything else is real.
describe('Sign in with Microsoft', () => {
  const account = { username: 'reader@outlook.com' };
  const result = (accessToken: string, state?: string) => ({
    account,
    accessToken,
    state,
    expiresOn: new Date(Date.now() + 3_600_000),
  });
  const msal = {
    handleRedirectPromise: vi.fn(),
    loginRedirect: vi.fn(),
    setActiveAccount: vi.fn(),
    getActiveAccount: vi.fn(),
    acquireTokenSilent: vi.fn(),
    clearCache: vi.fn(),
  };
  const load = vi.fn(async () => msal);

  let http: HttpTestingController;
  let auth: AuthService;

  // A new page load at `address`.
  function loadApp(address = '/'): void {
    window.history.replaceState(null, '', address);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes, withComponentInputBinding()),
        provideHttpClient(withInterceptors(apiInterceptors)),
        provideHttpClientTesting(),
        { provide: MICROSOFT_CLIENT, useValue: load },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
  }

  beforeEach(() => {
    localStorage.clear();
    vi.resetAllMocks();
    load.mockResolvedValue(msal);
    msal.handleRedirectPromise.mockResolvedValue(null);
    msal.clearCache.mockResolvedValue(undefined);
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  const url = () => TestBed.inject(Router).url;
  const wait = () => new Promise((resolve) => setTimeout(resolve));

  async function openLogin(address = '/login') {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(address);
    const page = harness.routeNativeElement!;
    const button = () => page.querySelector<HTMLButtonElement>('app-microsoft-button button');
    return { harness, page, button };
  }

  async function signIn(): Promise<void> {
    loadApp('/login#code=abc&state=xyz');
    msal.handleRedirectPromise.mockResolvedValue(result('ms-1', '/login'));
    msal.getActiveAccount.mockReturnValue(account);
    auth.restoreSession();
    await vi.waitFor(() => expect(auth.isAuthenticated()).toBe(true));
  }

  it('goes to Microsoft and remembers the page to return to', async () => {
    loadApp();
    const { harness, button } = await openLogin('/login?returnUrl=%2Fcollections');
    button()!.click();
    await wait();
    harness.detectChanges();
    expect(msal.loginRedirect).toHaveBeenCalledWith(
      expect.objectContaining({ state: '/collections', prompt: 'select_account' }),
    );
    expect(button()!.disabled).toBe(true); // the page is about to be left
  });

  it('lets the user try again when it cannot start', async () => {
    loadApp();
    load.mockRejectedValueOnce(new Error('offline'));
    const { harness, page, button } = await openLogin();
    button()!.click();
    await wait();
    harness.detectChanges();
    expect(page.querySelector('[role=alert]')!.textContent).toContain('could not start');
    button()!.click();
    await wait();
    expect(msal.loginRedirect).toHaveBeenCalledOnce();
  });

  it('starts the session on return and opens the page the user wanted', async () => {
    loadApp('/login#code=abc&state=xyz');
    msal.handleRedirectPromise.mockResolvedValue(result('ms-1', '/collections'));
    auth.restoreSession();
    expect(auth.restoring()).toBe(true);
    await vi.waitFor(() => expect(url()).toBe('/collections'));

    expect(auth.userEmail()).toBe('reader@outlook.com');
    expect(auth.restoring()).toBe(false);
    expect(localStorage.getItem(HINT)).toBe('microsoft');
    expect(JSON.stringify({ ...localStorage })).not.toContain('ms-1');
  });

  it.each([
    ['access_denied', 'was cancelled'],
    ['server_error', 'could not sign you in'],
  ])('explains the answer %s on the login page', async (code, message) => {
    loadApp(`/login#error=${code}&state=xyz`);
    msal.handleRedirectPromise.mockRejectedValue(new Error(code));
    auth.restoreSession();
    await vi.waitFor(() => expect(url()).toBe('/login'));
    const { page, button } = await openLogin();
    expect(page.querySelector('[role=alert]')!.textContent).toContain(message);
    expect(button()!.disabled).toBe(false);
    expect(auth.isAuthenticated()).toBe(false);
  });

  it('gets the token from Microsoft after a reload, not from the cookie', async () => {
    localStorage.setItem(HINT, 'microsoft');
    loadApp();
    msal.getActiveAccount.mockReturnValue(account);
    msal.acquireTokenSilent.mockResolvedValue(result('ms-2'));
    auth.restoreSession();
    await vi.waitFor(() => expect(auth.isAuthenticated()).toBe(true));
    expect(await firstValueFrom(auth.validToken())).toBe('ms-2');
  });

  it('asks for a new token when the API refuses the current one', async () => {
    await signIn();
    msal.acquireTokenSilent.mockResolvedValue(result('ms-2'));
    expect(await firstValueFrom(auth.replaceToken('ms-1'))).toBe('ms-2');
    expect(msal.acquireTokenSilent).toHaveBeenCalledWith(
      expect.objectContaining({ forceRefresh: true }),
    );
  });

  it('ends the session when Microsoft wants the user to sign in again', async () => {
    await signIn();
    msal.acquireTokenSilent.mockRejectedValue(
      new InteractionRequiredAuthError('login_required', 'id'),
    );
    expect(await firstValueFrom(auth.replaceToken('ms-1'))).toBeNull();
    expect(auth.sessionExpired()).toBe(true);
  });

  it('keeps the session when Microsoft cannot be reached', async () => {
    await signIn();
    msal.acquireTokenSilent.mockRejectedValue(new Error('offline'));
    await expect(firstValueFrom(auth.replaceToken('ms-1'))).rejects.toThrow('offline');
    expect(auth.isAuthenticated()).toBe(true);
  });

  it('signs out here without calling the API', async () => {
    await signIn();
    auth.logout();
    await wait();
    expect(auth.isAuthenticated()).toBe(false);
    expect(localStorage.getItem(HINT)).toBeNull();
    expect(msal.clearCache).toHaveBeenCalled(); // http.verify(): no /api/auth/logout
  });
});
