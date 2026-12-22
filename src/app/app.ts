import { Component } from '@angular/core';
import { QuotesComponent } from './quotes/quotes.component';

// App shell: header / main / footer. Future pages (Login, Profile, Settings)
// render inside <main> and inherit the layout; their links go in .app-nav.
@Component({
  selector: 'app-root',
  imports: [QuotesComponent],
  template: `
    <div class="app-shell">
      <header class="app-header">
        <div class="container app-header__inner">
          <a class="brand" href="/" aria-label="Quotes, home">
            <span class="brand__mark" aria-hidden="true"></span>
            Quotes
          </a>
          <nav class="app-nav" aria-label="Main"></nav>
        </div>
      </header>

      <main class="app-main container">
        <app-quotes />
      </main>

      <footer class="app-footer">
        <div class="container">Words worth keeping.</div>
      </footer>
    </div>
  `,
})
export class App {}
