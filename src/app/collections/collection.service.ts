import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { CollectionDetails, CollectionSummary } from './collection.model';

// Every /api/collections call. All of them need a signed-in user, and the API
// lets only the owner read or change a collection. authInterceptor adds the
// token; failed calls error with an AppError (see core/http).
@Injectable({ providedIn: 'root' })
export class CollectionService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = '/api/collections';

  // The signed-in user's collections.
  getCollections(): Observable<CollectionSummary[]> {
    return this.http.get<CollectionSummary[]>(this.baseUrl);
  }

  // 404 if it does not exist, 403 if it belongs to someone else.
  getCollection(id: number): Observable<CollectionDetails> {
    return this.http.get<CollectionDetails>(`${this.baseUrl}/${id}`);
  }

  // The API answers with the whole collection; a new one is always empty.
  createCollection(name: string): Observable<CollectionSummary> {
    return this.http
      .post<{ id: number; name: string }>(this.baseUrl, { name })
      .pipe(map((created) => ({ id: created.id, name: created.name, quoteCount: 0 })));
  }

  // The quotes themselves are not deleted.
  deleteCollection(id: number): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/${id}`);
  }

  // 409 if the quote is already in it, or if it is full (MAX_QUOTES).
  addQuote(id: number, quoteId: number): Observable<void> {
    return this.http.post(`${this.baseUrl}/${id}/items`, { quoteId }).pipe(map(() => undefined));
  }

  removeQuote(id: number, quoteId: number): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/${id}/items/${quoteId}`);
  }
}
