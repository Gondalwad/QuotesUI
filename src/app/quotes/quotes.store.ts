import { isPlatformServer } from '@angular/common';
import {
  ApplicationRef,
  Injectable,
  PLATFORM_ID,
  TransferState,
  computed,
  effect,
  inject,
  makeStateKey,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  EMPTY,
  Observable,
  Subject,
  catchError,
  debounceTime,
  filter,
  forkJoin,
  from,
  map,
  of,
  switchMap,
  tap,
} from 'rxjs';
import { toAppError } from '../core/http/app-error';
import { Quote } from './quote.model';
import { QuoteService } from './quote.service';

// Outcome of one request, so stale requests never touch the signals.
export type Result<T> = { data: T; error: null } | { data: null; error: string };

// One loaded slice of the table: its quotes, the 0-based row offset of the
// first one, and whether it ends at the last row.
interface Range {
  quotes: Quote[];
  offset: number;
  isLast: boolean;
}

// What the list should load: 10 rows from `offset` of the whole table, or
// of the quotes matching `search` and `author` ('' = no filter).
interface ListQuery {
  offset: number;
  search: string;
  author: string;
}

// Wait this long after the last keystroke before searching, so typing
// "wisdom" sends one request instead of six. Enter searches at once.
export const SEARCH_DEBOUNCE_MS = 300;

// Saved in the prerendered page, so the browser knows its quotes date from the
// last build.
export const PRERENDERED = makeStateKey<boolean>('quotes.prerendered');

// Approximate number of rows in the Quotes table. Random rows are drawn
// uniformly from 1..RANDOM_ROW_MAX, so two draws repeat with a chance of
// about 1 in 39,000. Nothing is stored to avoid repeats.
export const RANDOM_ROW_MAX = 39000;

// A uniformly random row number in 1..RANDOM_ROW_MAX.
export function randomRow(): number {
  return Math.floor(Math.random() * RANDOM_ROW_MAX) + 1;
}

// State of the quotes list: the quotes on screen, loading, error, paging and
// search. QuoteService makes the HTTP calls; this store decides when to call
// it and holds the result; QuotesComponent only displays it.
//
// Not providedIn 'root': QuotesComponent provides it, so every visit to the
// list starts fresh, and leaving the page cancels its requests.
@Injectable()
export class QuotesStore {
  private readonly quoteService = inject(QuoteService);
  readonly pageSize = 10;

  // Writable state is private: it changes only through the methods below.
  private readonly _quotes = signal<Quote[]>([]);
  private readonly _loading = signal(false);
  private readonly _error = signal<string | null>(null);
  private readonly _offset = signal(0);
  private readonly _isLastRange = signal(false);
  private readonly _searchTerm = signal('');
  private readonly _activeSearch = signal('');
  private readonly _activeAuthor = signal('');

  // Read-only views for components (they cannot call .set() on these).
  readonly quotes = this._quotes.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly error = this._error.asReadonly();
  readonly offset = this._offset.asReadonly(); // 0-based row offset of the first quote shown

  // Search. searchTerm is what is typed in the box; activeSearch is the
  // trimmed term the list was last asked for (the API filters all quotes,
  // not just this page). They differ for a moment while the user types.
  readonly searchTerm = this._searchTerm.asReadonly();
  readonly activeSearch = this._activeSearch.asReadonly();

  // Derived from both search signals: true while the box holds a term the
  // list has not been loaded for yet (debounce pending).
  readonly searchPending = computed(() => this.searchTerm().trim() !== this.activeSearch());

  // The author the list is filtered by ('' = any). The API matches the whole
  // name, so it is applied when the user finishes typing, not on every pause.
  readonly activeAuthor = this._activeAuthor.asReadonly();

  // True while a search or an author filter narrows the list.
  readonly isFiltered = computed(() => this.activeSearch() !== '' || this.activeAuthor() !== '');

  readonly hasNextPage = computed(() => !this._isLastRange() && this.quotes().length > 0);

  // Where the user was browsing before filtering; clearing returns there.
  private browseOffset = 0;
  private lastQuery: ListQuery = { offset: 0, search: '', author: '' };

  // The quote Shuffle found last. It is usually not in the list.
  private shuffled: Quote | null = null;

  private readonly query$ = new Subject<ListQuery>();
  private readonly searchInput$ = new Subject<string>();

  constructor() {
    // switchMap cancels the in-flight request when a new query arrives (new
    // page or new search term), so only the latest one can update the list.
    this.query$
      .pipe(
        tap((query) => {
          this.lastQuery = query;
          this._loading.set(true);
          this._error.set(null);
        }),
        switchMap((query) =>
          this.loadRange(query).pipe(
            map((data): Result<Range> => ({ data, error: null })),
            catchError((err: unknown) =>
              of<Result<Range>>({ data: null, error: toAppError(err).message }),
            ),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((result) => {
        if (result.data) {
          this._quotes.set(result.data.quotes);
          this._offset.set(result.data.offset);
          this._isLastRange.set(result.data.isLast);
        } else {
          this._quotes.set([]);
        }
        this._error.set(result.error);
        this._loading.set(false);
      });

    // Typing: search once the user pauses. applySearch ignores a term that
    // is already active, so "ada" -> "ada " sends nothing new.
    this.searchInput$
      .pipe(debounceTime(SEARCH_DEBOUNCE_MS), takeUntilDestroyed())
      .subscribe((term) => this.applySearch(term));

    // Logging only: never writes to a signal.
    effect(() => {
      const term = this.activeSearch();
      if (term && !this._loading()) {
        console.log(`Search "${term}": ${this.quotes().length} result(s) on this page`);
      }
    });

    // Landing: the first page, which everyone shares, so the API can answer it
    // from its cache. index.html requests the same URL early.
    this.loadAt(0);

    const transferState = inject(TransferState);
    if (isPlatformServer(inject(PLATFORM_ID))) {
      transferState.set(PRERENDERED, true);
    } else if (transferState.get(PRERENDERED, false)) {
      transferState.remove(PRERENDERED); // later visits load the list as usual
      // Until the app is stable, requests get the answers saved in the page.
      from(inject(ApplicationRef).whenStable())
        .pipe(
          switchMap(() => this.newerFirstPage()),
          takeUntilDestroyed(),
        )
        .subscribe((quotes) => this._quotes.set(quotes));
    }
  }

  // The first page, if the API now has other quotes than the prerendered ones.
  // Emits nothing when it fails or when the user has moved on: the quotes on
  // screen are still good.
  private newerFirstPage(): Observable<Quote[]> {
    return this.quoteService.getQuotes(1, this.pageSize).pipe(
      filter(
        (quotes) =>
          quotes.length === this.pageSize &&
          this.offset() === 0 &&
          !this.isFiltered() &&
          !this.loading() &&
          JSON.stringify(quotes) !== JSON.stringify(this.quotes()),
      ),
      catchError(() => EMPTY),
    );
  }

  // Load 10 quotes starting at a 0-based offset, within the active filters.
  loadAt(offset: number): void {
    if (!Number.isInteger(offset) || offset < 0) { // Ignore invalid offsets.
      return;
    }
    this.query$.next({ offset, search: this.activeSearch(), author: this.activeAuthor() });
  }

  // "Try again" repeats exactly the request that failed.
  retry(): void {
    this.query$.next(this.lastQuery);
  }

  // Every keystroke in the search box.
  onSearchInput(value: string): void {
    this._searchTerm.set(value);
    this.searchInput$.next(value);
  }

  // Run a search now (Enter, or after the debounce).
  applySearch(value: string): void {
    this.applyFilters(value.trim(), this.activeAuthor());
  }

  // Filter by an author's whole name (Enter, or leaving the box).
  applyAuthor(value: string): void {
    this.applyFilters(this.activeSearch(), value.trim());
  }

  // A new filter starts at its first result; clearing the last one goes back
  // to where browsing was.
  private applyFilters(search: string, author: string): void {
    if (search === this.activeSearch() && author === this.activeAuthor()) {
      return;
    }
    if (!this.isFiltered()) {
      this.browseOffset = this.offset();
    }
    this._activeSearch.set(search);
    this._activeAuthor.set(author);
    this.loadAt(this.isFiltered() ? 0 : this.browseOffset);
  }

  // Shuffle has already loaded this quote; keep it for the details panel.
  rememberShuffled(quote: Quote): void {
    this.shuffled = quote;
  }

  // A quote this page has already loaded, so opening it needs no request.
  findLoaded(id: number): Quote | undefined {
    return this.shuffled?.id === id ? this.shuffled : this.quotes().find((q) => q.id === id);
  }

  previous(): void {
    this.loadAt(Math.max(0, this.offset() - this.pageSize));
  }

  next(): void {
    this.loadAt(this.offset() + this.pageSize);
  }

  // 10 quotes from `offset`. Browsing: if the table ends before 10 rows, the
  // end is now known (offset + rows found), so load the last 10 rows
  // instead. If those are empty too, the offset was far past the end
  // (RANDOM_ROW_MAX is only a guess), so load the first page.
  // Filtering: a short page is simply the last page of results.
  // Each search request scans the table, so it is not repeated just to fill
  // the page; only an empty page after a full one (results were an exact
  // multiple of 10) steps back to the previous page.
  private loadRange({ offset, search, author }: ListQuery): Observable<Range> {
    const filtered = search !== '' || author !== '';
    return this.fetchRows(offset, search, author).pipe(
      switchMap((quotes) => {
        const isLast = quotes.length < this.pageSize;
        if (!isLast || offset === 0 || (filtered && quotes.length > 0)) {
          return of({ quotes, offset, isLast });
        }
        const lastOffset = filtered
          ? offset - this.pageSize
          : Math.max(0, offset + quotes.length - this.pageSize);
        return this.fetchRows(lastOffset, search, author).pipe(
          switchMap((last) => {
            if (last.length > 0 || filtered || lastOffset === 0) {
              return of({ quotes: last, offset: lastOffset, isLast: true });
            }
            return this.fetchRows(0, search, author).pipe(
              map((first) => ({
                quotes: first,
                offset: 0,
                isLast: first.length < this.pageSize,
              })),
            );
          }),
        );
      }),
    );
  }

  // The API pages in fixed blocks (offset = (page - 1) * size), so a range
  // that starts mid-block is read from the one or two size-10 pages that
  // cover it. Filtered lists always start at 0 and move by 10: one request.
  private fetchRows(offset: number, search: string, author: string): Observable<Quote[]> {
    const firstPage = Math.floor(offset / this.pageSize) + 1;
    const skip = offset % this.pageSize;
    const pages = skip === 0 ? [firstPage] : [firstPage, firstPage + 1];
    return forkJoin(
      pages.map((page) => this.quoteService.getQuotes(page, this.pageSize, search, author)),
    ).pipe(map((results) => results.flat().slice(skip, skip + this.pageSize)));
  }
}
