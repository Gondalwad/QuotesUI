// Fields of GET /api/quotes used by the UI. The API also returns createdAt.
export interface Quote {
  id: number;
  author: string;
  text: string;
}

// Body of POST /api/quotes (QuotesApi CreateQuoteRequest record).
export interface CreateQuoteRequest {
  author: string;
  text: string;
}

// The API's author limit, checked here first. The API also allows at most 1000
// characters of text and only name characters in the author; the form shows
// those errors when the API reports them.
export const AUTHOR_MAX_LENGTH = 100;
