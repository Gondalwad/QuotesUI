import {
  ApplicationConfig,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import {
  UrlSerializer,
  provideRouter,
  withComponentInputBinding,
  withViewTransitions,
} from '@angular/router';
import { provideClientHydration } from '@angular/platform-browser';
import { AuthService } from './auth/auth.service';
import { apiInterceptors } from './core/http';
import { routes } from './app.routes';
import { QuoteUrlSerializer } from './quotes/quote-url-serializer';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // Keeps the HTML of a prerendered page (app.config.server.ts) and reuses the
    // API answers saved in it, instead of drawing the page again. npm start does
    // not prerender, so there it logs a harmless NG0505 warning.
    provideClientHydration(),
    provideRouter(
      routes,
      // Route parameters are passed to component inputs of the same name
      // (:id -> QuoteDetailComponent.id).
      withComponentInputBinding(),
      // Cross-fades between routes with the browser's View Transitions API.
      // Browsers without it simply switch. Timing is in styles/base.css.
      withViewTransitions({ skipInitialTransition: true }),
    ),
    // Unparseable /quotes/... addresses show a message, not the list.
    { provide: UrlSerializer, useClass: QuoteUrlSerializer },
    // Every HttpClient request goes through apiInterceptors: errors become
    // AppError, transient GET failures are retried, the Bearer token is added.
    provideHttpClient(withFetch(), withInterceptors(apiInterceptors)),
    // Sign the user back in after a page reload. It returns nothing, so
    // Angular does not wait for it before showing the page.
    provideAppInitializer(() => inject(AuthService).restoreSession()),
  ],
};
