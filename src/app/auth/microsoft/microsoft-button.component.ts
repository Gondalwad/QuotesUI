import { Component, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { safeReturnUrl } from '../return-url';
import { MicrosoftAuthService } from './microsoft-auth.service';

// "Sign in with Microsoft", on the login page.
@Component({
  selector: 'app-microsoft-button',
  template: `
    <div class="stack">
      <p class="text-muted" style="text-align: center">or</p>
      @if (microsoft.error(); as message) {
        <div class="alert alert--error" role="alert">{{ message }}</div>
      }
      <button
        class="btn btn--secondary btn--block"
        type="button"
        [disabled]="microsoft.busy()"
        (click)="start()"
      >
        <!-- Microsoft's logo, in its own colours. -->
        <svg width="18" height="18" viewBox="0 0 21 21" aria-hidden="true">
          <path fill="#f25022" d="M0 0h10v10H0z" />
          <path fill="#7fba00" d="M11 0h10v10H11z" />
          <path fill="#00a4ef" d="M0 11h10v10H0z" />
          <path fill="#ffb900" d="M11 11h10v10H11z" />
        </svg>
        {{ microsoft.busy() ? 'Signing in…' : 'Sign in with Microsoft' }}
      </button>
    </div>
  `,
})
export class MicrosoftButtonComponent {
  protected readonly microsoft = inject(MicrosoftAuthService);
  private readonly route = inject(ActivatedRoute);

  protected start(): void {
    void this.microsoft.start(safeReturnUrl(this.route));
  }
}
