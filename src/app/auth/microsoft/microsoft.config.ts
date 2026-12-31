import { InjectionToken } from '@angular/core';
import type { IPublicClientApplication } from '@azure/msal-browser';

// The page Microsoft sends the user back to. This exact address must be a
// "single-page application" redirect URI of the QuotesUI app registration.
export const REDIRECT_PATH = '/login';

// App registrations in Microsoft Entra ID. These IDs are public, not secrets.
const QUOTES_UI = '7dfe195a-ab40-4ed6-8c29-48d683423d7f';
const QUOTES_API = '41e3ea43-a679-49b4-870b-c579f6d40cf1';

// Every permission that QuotesUI is registered for on QuotesAPI.
export const API_SCOPES = [`api://${QUOTES_API}/.default`];

// Microsoft's own library (MSAL). Downloaded only when it is needed.
export const MICROSOFT_CLIENT = new InjectionToken<() => Promise<IPublicClientApplication>>(
  'MICROSOFT_CLIENT',
  {
    factory: () => async () => {
      const { PublicClientApplication } = await import('@azure/msal-browser');
      const client = new PublicClientApplication({
        auth: {
          clientId: QUOTES_UI,
          // Work, school and personal accounts.
          authority: 'https://login.microsoftonline.com/common',
          redirectUri: location.origin + REDIRECT_PATH,
        },
        // Shared by all tabs, and encrypted by MSAL.
        cache: { cacheLocation: 'localStorage' },
      });
      await client.initialize();
      return client;
    },
  },
);
