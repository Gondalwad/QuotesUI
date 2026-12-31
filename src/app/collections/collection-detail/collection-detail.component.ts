import { Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { toAppError } from '../../core/http/app-error';
import { MAX_QUOTES } from '../collection.model';
import { CollectionService } from '../collection.service';

// Page for /collections/:id: one collection, where its owner can remove
// quotes or delete it. Quotes are added from the quote itself
// (AddToCollectionComponent).
@Component({
  selector: 'app-collection-detail',
  imports: [RouterLink],
  templateUrl: './collection-detail.component.html',
})
export class CollectionDetailComponent {
  private readonly service = inject(CollectionService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  // From the URL, always text (see collections.routes.ts).
  readonly id = input<string>();

  // The id as a number, or undefined unless it is a positive whole number.
  protected readonly collectionId = computed(() => {
    const id = this.id() ?? '';
    return /^[1-9]\d*$/.test(id) ? Number(id) : undefined;
  });

  // Stays idle while collectionId is undefined.
  private readonly request = rxResource({
    params: () => this.collectionId(),
    stream: ({ params: id }) => this.service.getCollection(id),
  });

  protected readonly maxQuotes = MAX_QUOTES;
  protected readonly loading = this.request.isLoading;
  // hasValue() first: value() throws while the request is in error.
  protected readonly collection = computed(() =>
    this.request.hasValue() ? this.request.value() : null,
  );
  protected readonly loadError = computed(() => {
    const err = this.request.error();
    return err ? toAppError(err) : null;
  });

  // Changes: one at a time, with one message for the last failure. They are
  // not cancelled when the user leaves the page.
  protected readonly busy = signal(false);
  protected readonly actionError = signal<string | null>(null);
  protected readonly confirmingDelete = signal(false);

  protected retry(): void {
    this.request.reload();
  }

  protected removeQuote(collectionId: number, quoteId: number): void {
    this.start();
    this.service
      .removeQuote(collectionId, quoteId)
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: () => this.dropQuote(quoteId),
        error: (err: unknown) => {
          const error = toAppError(err);
          // Already removed, for example in another tab: show what is left.
          if (error.kind === 'not-found') this.request.reload();
          else this.actionError.set(error.message);
        },
      });
  }

  protected deleteCollection(id: number): void {
    this.start();
    this.service
      .deleteCollection(id)
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: () => this.leave(),
        error: (err: unknown) => {
          const error = toAppError(err);
          if (error.kind === 'not-found')
            this.leave(); // already deleted
          else this.actionError.set(error.message);
        },
      });
  }

  private start(): void {
    this.busy.set(true);
    this.actionError.set(null);
  }

  private leave(): void {
    // The user may already have gone somewhere else.
    if (this.destroyRef.destroyed) return;
    void this.router.navigateByUrl('/collections');
  }

  // Updates the page without loading the collection again.
  private dropQuote(quoteId: number): void {
    this.request.update((collection) => {
      if (!collection) return collection;
      const quotes = collection.quotes.filter((quote) => quote.quoteId !== quoteId);
      return { ...collection, quotes, quoteCount: quotes.length };
    });
  }
}
