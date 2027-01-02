import { Injectable, inject, signal } from '@angular/core';
import type { AuthenticationResult, IPublicClientApplication } from '@azure/msal-browser';
import { AuthSession } from '../auth.model';
import { API_SCOPES, MICROSOFT_CLIENT, REDIRECT_PATH } from './microsoft.config';

// Talks to Microsoft. AuthService holds the session and decides when to call
// this; nothing else should, except the button that starts a sign-in.
//
// Sign-in leaves this site: start() goes to Microsoft's page, which sends the
// user back to REDIRECT_PATH with the result in the address. finish() reads it.
@Injectable({ providedIn: 'root' })
export class MicrosoftAuthService {
  private readonly loadClient = inject(MICROSOFT_CLIENT);
  private client: Promise<IPublicClientApplication> | undefined;

  private readonly _busy = signal(false);
  private readonly _error = signal<string | null>(null);
  readonly busy = this._busy.asReadonly();
  readonly error = this._error.asReadonly();

  // Microsoft's answer, read before the router can change the address.
  private readonly answer = readAnswer();

  // True when this page load is the return from Microsoft.
  readonly isReturning = this.answer !== null;

  constructor() {
    if (typeof window === 'undefined') return; // prerendering
    // Back from Microsoft's page can restore this page as it was, still busy.
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) this._busy.set(false);
    });
  }

  async start(returnUrl: string): Promise<void> {
    this._busy.set(true);
    this._error.set(null);
    try {
      const client = await this.getClient();
      // Clears an earlier attempt that the user left with the Back button.
      await client.handleRedirectPromise();
      await client.loginRedirect({
        scopes: API_SCOPES,
        // Lets the user choose, also after signing out here.
        prompt: 'select_account',
        state: returnUrl,
      });
    } catch {
      this._error.set('Microsoft sign-in could not start. Please try again.');
      this._busy.set(false);
    }
  }

  // The new session and the page to open, or null if it failed (see error).
  async finish(): Promise<{ session: AuthSession; returnUrl: string } | null> {
    this._busy.set(true);
    try {
      const client = await this.getClient();
      const result = await client.handleRedirectPromise({
        hash: this.answer!,
        navigateToLoginRequestUrl: false,
      });
      if (!result) throw new Error('No sign-in was in progress.');
      client.setActiveAccount(result.account);
      return { session: toSession(result), returnUrl: result.state || '/' };
    } catch {
      const cancelled = new URLSearchParams(this.answer!.slice(1)).get('error') === 'access_denied';
      this._error.set(
        cancelled
          ? 'Microsoft sign-in was cancelled.'
          : 'Microsoft could not sign you in. Please try again.',
      );
      return null;
    } finally {
      this._busy.set(false);
    }
  }

  // A valid token without showing anything, or null when the user must sign in
  // again. Rejects when Microsoft cannot be reached. `replace` asks for a new
  // token even if the current one has not expired.
  async renew(replace: boolean): Promise<AuthSession | null> {
    const client = await this.getClient();
    const account = client.getActiveAccount();
    if (!account) return null;

    const { CacheLookupPolicy, InteractionRequiredAuthError } = await import('@azure/msal-browser');
    try {
      return toSession(
        await client.acquireTokenSilent({
          scopes: API_SCOPES,
          account,
          forceRefresh: replace,
          // No hidden iframe: browsers that block third-party cookies break it.
          cacheLookupPolicy: replace
            ? CacheLookupPolicy.RefreshToken
            : CacheLookupPolicy.AccessTokenAndRefreshToken,
        }),
      );
    } catch (err) {
      if (err instanceof InteractionRequiredAuthError) return null;
      throw err;
    }
  }

  // Forgets the user in this browser. They stay signed in at Microsoft itself.
  async signOut(): Promise<void> {
    const client = await this.getClient();
    await client.clearCache();
  }

  private getClient(): Promise<IPublicClientApplication> {
    // A failed download is not remembered, so trying again can work.
    this.client ??= this.loadClient().catch((err: unknown) => {
      this.client = undefined;
      throw err;
    });
    return this.client;
  }
}

function readAnswer(): string | null {
  if (typeof window === 'undefined') return null; // prerendering
  const { pathname, hash } = window.location;
  return pathname === REDIRECT_PATH && /[#&](code|error)=/.test(hash) ? hash : null;
}

function toSession(result: AuthenticationResult): AuthSession {
  return {
    provider: 'microsoft',
    email: result.account.username,
    accessToken: result.accessToken,
    expiresAt: result.expiresOn?.getTime() ?? 0,
  };
}
