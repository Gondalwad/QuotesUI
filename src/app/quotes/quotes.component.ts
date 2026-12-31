import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Subject, catchError, filter, finalize, map, of, switchMap, takeUntil } from 'rxjs';
import { toAppError } from '../core/http/app-error';
import { AUTHOR_MAX_LENGTH, Quote } from './quote.model';
import { QuoteService } from './quote.service';
import { QuotesStore, Result, randomRow } from './quotes.store';

// The quotes list page. List state (quotes, loading, error, paging, search)
// lives in QuotesStore; this class keeps only what belongs to the view:
// scrolling, the details outlet and shuffle, which ends in a navigation.
@Component({
  selector: 'app-quotes',
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  providers: [QuotesStore], // one store per visit; destroyed with the page
  templateUrl: './quotes.component.html',
  styleUrl: './quotes.component.css',
})
export class QuotesComponent {
  protected readonly store = inject(QuotesStore);
  protected readonly authorMaxLength = AUTHOR_MAX_LENGTH;
  private readonly quoteService = inject(QuoteService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);

  // viewChild() is a signal that holds the element marked #listTop in the
  // template (undefined until Angular has rendered it). We only use it to
  // scroll; it plays no part in loading data.
  private readonly listTop = viewChild<ElementRef<HTMLElement>>('listTop');

  // Details live in the child route quotes/:id, so the URL decides which
  // quote is open. True while that route is active; the template's
  // <router-outlet> sets it.
  readonly hasDetail = signal(false);

  // The author box is hidden until the user turns it on.
  private readonly authorInput = viewChild.required<ElementRef<HTMLInputElement>>('author');
  protected readonly authorFilterOn = signal(false);

  // Shuffle state.
  readonly shuffling = signal(false);
  readonly shuffleError = signal<string | null>(null);

  private readonly shuffle$ = new Subject<void>();

  constructor() {
    // Shuffle: read one random row, then open that quote's route. The latest
    // action wins: switchMap drops an older shuffle, and takeUntil drops it
    // when the user navigates (e.g. picks a quote) before it answers.
    this.shuffle$
      .pipe(
        switchMap(() => {
          this.shuffling.set(true);
          this.shuffleError.set(null);
          // page=n&size=1 returns exactly row n, so gaps in ids never matter.
          return this.quoteService.getQuotes(randomRow(), 1).pipe(
            map(
              ([quote]): Result<Quote> =>
                quote
                  ? { data: quote, error: null }
                  : { data: null, error: 'No quote came up. Please shuffle again.' },
            ),
            catchError((err: unknown) =>
              of<Result<Quote>>({ data: null, error: toAppError(err).message }),
            ),
            takeUntil(this.router.events.pipe(filter((e) => e instanceof NavigationStart))),
            finalize(() => this.shuffling.set(false)),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe((result) => {
        if (result.data) {
          this.store.rememberShuffled(result.data);
          this.router.navigate(['/quotes', result.data.id]);
        } else {
          this.shuffleError.set(result.error);
        }
      });
  }

  // Next / Previous are at the bottom of the list. Without scrolling, the
  // user would be left looking at the pager while new quotes load above.
  // The browser has no full page reload here: only the list data changes.
  previous(): void {
    this.store.previous();
    this.scrollToListTop();
  }

  next(): void {
    this.store.next();
    this.scrollToListTop();
  }

  // Smoothly scroll the start of the list into view, but only if it is above
  // the screen. Users who ask their OS for less motion get an instant jump.
  private scrollToListTop(): void {
    const element = this.listTop()?.nativeElement;
    if (!element || element.getBoundingClientRect().top >= 0) {
      return;
    }
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // ?. because test environments (jsdom) do not implement scrolling.
    element.scrollIntoView?.({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
  }

  // Turning it off also clears the filter: a hidden filter would be confusing.
  protected toggleAuthorFilter(): void {
    const input = this.authorInput().nativeElement;
    this.authorFilterOn.update((on) => !on);
    if (this.authorFilterOn()) {
      // After rendering: a hidden box cannot take focus.
      afterNextRender(() => input.focus({ preventScroll: true }), { injector: this.injector });
    } else {
      input.value = '';
      this.store.applyAuthor('');
    }
  }

  // Open a random quote from the whole table.
  shuffle(): void {
    this.shuffle$.next();
  }
}
