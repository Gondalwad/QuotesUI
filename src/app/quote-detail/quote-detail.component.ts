import { Component, computed, inject, input, untracked } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { of } from 'rxjs';
import { AddToCollectionComponent } from '../collections/add-to-collection/add-to-collection.component';
import { toAppError } from '../core/http/app-error';
import { QuoteService } from '../quotes/quote.service';
import { QuotesStore } from '../quotes/quotes.store';

// Text size steps for the featured quote, by character count. Short quotes
// get large type to fill the card; long ones step down to a reading size,
// and past that the card grows instead of shrinking the text further.
const SIZE_STEPS: ReadonlyArray<[maxLength: number, size: string]> = [
  [60, 'xl'],
  [140, 'lg'],
  [260, 'md'],
];

// Page for quotes/:id. Reads the id from the URL and shows that quote.
@Component({
  selector: 'app-quote-detail',
  imports: [RouterLink, AddToCollectionComponent],
  templateUrl: './quote-detail.component.html',
  styleUrl: './quote-detail.component.css',
})
export class QuoteDetailComponent {
  private readonly quoteService = inject(QuoteService);
  // The list page's store: this component renders inside that page.
  private readonly store = inject(QuotesStore);

  // The id from the URL path, set by the router (withComponentInputBinding,
  // see app.routes.ts). Always text, and undefined when missing.
  readonly id = input<string>();

  // The id as a number, or undefined unless it is a positive whole number.
  readonly quoteId = computed(() => {
    const id = this.id() ?? '';
    return /^[1-9]\d*$/.test(id) ? Number(id) : undefined;
  });

  // Gets the quote whenever quoteId changes and cancels the previous request.
  // A quote picked from the list or found by Shuffle is already here, so only
  // other quotes (a bookmark, a shared link) are requested by id. untracked:
  // paging the list must not run this again. While quoteId is undefined it
  // stays idle.
  private readonly request = rxResource({
    params: () => this.quoteId(),
    stream: ({ params: id }) => {
      const loaded = untracked(() => this.store.findLoaded(id));
      return loaded ? of(loaded) : this.quoteService.getQuote(id);
    },
  });

  readonly loading = this.request.isLoading;
  // hasValue() first: value() throws while the request is in error.
  readonly quote = computed(() => (this.request.hasValue() ? this.request.value() : null));
  // An AppError from errorInterceptor; kind 'not-found' means a 404.
  readonly error = computed(() => {
    const err = this.request.error();
    return err ? toAppError(err) : null;
  });

  retry(): void {
    this.request.reload();
  }

  readonly textSize = computed(() => {
    const length = this.quote()?.text.length ?? 0;
    return SIZE_STEPS.find(([max]) => length <= max)?.[1] ?? 'sm';
  });
}
