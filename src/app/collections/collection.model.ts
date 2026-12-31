import { Quote } from '../quotes/quote.model';

// One row of GET /api/collections.
export interface CollectionSummary {
  id: number;
  name: string;
  quoteCount: number;
}

// A quote inside a collection. The API calls its id quoteId.
export interface CollectionQuote {
  quoteId: Quote['id'];
  author: string;
  text: string;
  addedAt: string;
}

// GET /api/collections/{id}.
export interface CollectionDetails extends CollectionSummary {
  quotes: CollectionQuote[];
}

// The API's limits (Collection.cs and InputRules.cs), checked here first.
export const NAME_MIN_LENGTH = 3;
export const NAME_MAX_LENGTH = 80;
export const MAX_QUOTES = 50;
// Letters and digits of any language, spaces and common name punctuation.
export const NAME_PATTERN = /^[\p{L}\p{Nd}\p{Mn}\p{Mc}\u200C\u200D .,'’\-&()]*$/u;
