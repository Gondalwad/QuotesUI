import { Component, DestroyRef, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  FormField,
  FormRoot,
  TreeValidationResult,
  form,
  maxLengthError,
  minLengthError,
  patternError,
  validate,
} from '@angular/forms/signals';
import { firstValueFrom } from 'rxjs';
import { toAppError } from '../../core/http/app-error';
import {
  CollectionSummary,
  NAME_MAX_LENGTH,
  NAME_MIN_LENGTH,
  NAME_PATTERN,
} from '../collection.model';
import { CollectionService } from '../collection.service';

// The form for POST /api/collections. It only creates the collection; the
// parent decides what happens next through (created).
@Component({
  selector: 'app-create-collection',
  imports: [FormRoot, FormField],
  templateUrl: './create-collection.component.html',
})
export class CreateCollectionComponent {
  private readonly collections = inject(CollectionService);
  private readonly destroyRef = inject(DestroyRef);

  readonly created = output<CollectionSummary>();

  protected readonly nameMaxLength = NAME_MAX_LENGTH;
  protected readonly error = signal<string | null>(null);

  private readonly draft = signal({ name: '' });

  // The API's own rules, on the trimmed name, which is what it saves.
  readonly collectionForm = form(
    this.draft,
    (collection) => {
      validate(collection.name, ({ value }) => {
        const name = value().trim();
        if (name.length < NAME_MIN_LENGTH) {
          return minLengthError(NAME_MIN_LENGTH, {
            message: `Enter a name of at least ${NAME_MIN_LENGTH} characters.`,
          });
        }
        if (name.length > NAME_MAX_LENGTH) {
          return maxLengthError(NAME_MAX_LENGTH, {
            message: `The name can have at most ${NAME_MAX_LENGTH} characters.`,
          });
        }
        return NAME_PATTERN.test(name)
          ? undefined
          : patternError(NAME_PATTERN, {
              message: "Use only letters, digits, spaces and . , ' - & ( )",
            });
      });
    },
    {
      submission: {
        action: () => this.save(),
        onInvalid: () => this.collectionForm.name().focusBoundControl(),
      },
    },
  );

  protected showErrors(): boolean {
    const name = this.collectionForm.name();
    return name.invalid() && name.touched();
  }

  // Returns errors for the name field, or undefined.
  private async save(): Promise<TreeValidationResult> {
    this.error.set(null);
    try {
      // null when the user leaves the page first.
      const collection = await firstValueFrom(
        this.collections
          .createCollection(this.draft().name.trim())
          .pipe(takeUntilDestroyed(this.destroyRef)),
        { defaultValue: null },
      );
      if (collection) {
        this.collectionForm().reset({ name: '' });
        this.created.emit(collection);
      }
      return undefined;
    } catch (err) {
      const error = toAppError(err);
      const nameErrors = error.fieldErrors['name'];
      if (nameErrors?.length) {
        return {
          fieldTree: this.collectionForm.name,
          kind: 'server',
          message: nameErrors.join(' '),
        };
      }
      this.error.set(error.message);
      return undefined;
    }
  }
}
