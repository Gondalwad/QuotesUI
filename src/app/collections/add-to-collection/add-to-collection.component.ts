import {
  Component,
  ElementRef,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Observable, catchError, finalize, map, throwError } from 'rxjs';
import { AuthService } from '../../auth/auth.service';
import { toAppError } from '../../core/http/app-error';
import { CollectionSummary, MAX_QUOTES } from '../collection.model';
import { CollectionService } from '../collection.service';

// The save icon on an open quote, and the popup where the user picks a
// collection for it. Signed-in users only. The collections are loaded when the
// popup opens, not with every quote.
@Component({
  selector: 'app-add-to-collection',
  imports: [RouterLink],
  templateUrl: './add-to-collection.component.html',
  styleUrl: './add-to-collection.component.css',
})
export class AddToCollectionComponent {
  protected readonly auth = inject(AuthService);
  private readonly service = inject(CollectionService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  readonly quoteId = input.required<number>();

  protected readonly open = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  // Ids of the collections known to hold this quote. The API's list does not
  // say which ones do, so one saved on an earlier visit is found on a click.
  protected readonly savedIn = linkedSignal<number, readonly number[]>({
    source: this.quoteId,
    computation: () => [],
  });

  // After a save the popup fades out by itself (.popup--leaving in the CSS),
  // unless the user touches it after choosing: then it stays until they close it.
  protected readonly leaving = signal(false);
  private chosen = false;
  private touched = false;

  private readonly request = rxResource({
    params: () => (this.open() ? true : undefined),
    stream: () => this.service.getCollections(),
  });

  protected readonly maxQuotes = MAX_QUOTES;
  protected readonly loading = this.request.isLoading;
  // hasValue() first: value() throws while the request is in error.
  protected readonly collections = computed(() =>
    this.request.hasValue() ? this.request.value() : [],
  );
  protected readonly loadError = computed(() => {
    const err = this.request.error();
    return err ? toAppError(err).message : null;
  });

  protected show(): void {
    this.error.set(null);
    this.leaving.set(false);
    this.chosen = false;
    this.touched = false;
    this.open.set(true);
    this.dialog().nativeElement.showModal();
  }

  // Esc closes the popup by itself; both ways end in its close event.
  protected hide(): void {
    this.dialog().nativeElement.close();
  }

  // Any press, tap or key inside the popup.
  protected keepOpen(): void {
    if (!this.chosen) return; // still choosing the first collection
    this.touched = true;
    this.leaving.set(false);
  }

  protected retry(): void {
    this.request.reload();
  }

  // A click on a box: puts the quote in, or takes it out again.
  protected toggle(collection: CollectionSummary): void {
    if (this.saving()) return;
    if (this.savedIn().includes(collection.id)) this.remove(collection);
    else this.add(collection);
  }

  private add(collection: CollectionSummary): void {
    this.chosen = true;
    this.send(this.addOrFind(collection.id), collection, (isNew) => {
      this.savedIn.update((ids) => [...ids, collection.id]);
      if (isNew) this.changeCount(collection.id, 1);
      if (!this.touched) this.leaving.set(true);
    });
  }

  private remove(collection: CollectionSummary): void {
    this.send(this.service.removeQuote(collection.id, this.quoteId()), collection, () => {
      this.savedIn.update((ids) => ids.filter((id) => id !== collection.id));
      this.changeCount(collection.id, -1);
    });
  }

  // Emits true when the quote was added, false when it was already there. The
  // API answers 409 for that and for a full collection, so a 409 is checked.
  private addOrFind(id: number): Observable<boolean> {
    const quoteId = this.quoteId();
    return this.service.addQuote(id, quoteId).pipe(
      map(() => true),
      catchError((err: unknown) => {
        if (toAppError(err).kind !== 'conflict') return throwError(() => err);
        return this.service.getCollection(id).pipe(
          map(({ quotes }) => {
            if (quotes.some((quote) => quote.quoteId === quoteId)) return false;
            throw err;
          }),
        );
      }),
    );
  }

  // One change at a time. Not cancelled when the user moves on to another
  // quote: it must still reach the API.
  private send<T>(
    request: Observable<T>,
    collection: CollectionSummary,
    done: (result: T) => void,
  ): void {
    const quoteId = this.quoteId();
    this.saving.set(true);
    this.error.set(null);
    request.pipe(finalize(() => this.saving.set(false))).subscribe({
      next: (result) => {
        if (quoteId === this.quoteId()) done(result);
      },
      error: (err: unknown) => {
        this.error.set(`${collection.name}: ${toAppError(err).message}`);
        this.chosen = this.touched; // nothing changed: the user is choosing again
      },
    });
  }

  private changeCount(id: number, by: number): void {
    // Closed meanwhile: the list is loaded again when the popup opens.
    if (!this.request.hasValue()) return;
    this.request.update((collections) =>
      collections?.map((c) => (c.id === id ? { ...c, quoteCount: c.quoteCount + by } : c)),
    );
  }
}
