import { Component, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { toAppError } from '../../core/http/app-error';
import { CollectionSummary } from '../collection.model';
import { CollectionService } from '../collection.service';
import { CreateCollectionComponent } from '../create-collection/create-collection.component';

// Page for /collections: the user's collections, and a form for a new one.
@Component({
  selector: 'app-my-collections',
  imports: [RouterLink, CreateCollectionComponent],
  templateUrl: './my-collections.component.html',
})
export class MyCollectionsComponent {
  private readonly service = inject(CollectionService);

  private readonly request = rxResource({ stream: () => this.service.getCollections() });

  protected readonly loading = this.request.isLoading;
  // hasValue() first: value() throws while the request is in error.
  protected readonly collections = computed(() =>
    this.request.hasValue() ? this.request.value() : [],
  );
  protected readonly error = computed(() => {
    const err = this.request.error();
    return err ? toAppError(err).message : null;
  });

  protected retry(): void {
    this.request.reload();
  }

  protected add(collection: CollectionSummary): void {
    // If the list is not on screen, load it: it then includes the new one.
    if (this.request.status() === 'resolved' || this.request.status() === 'local') {
      this.request.set([...this.collections(), collection]);
    } else {
      this.request.reload();
    }
  }
}
