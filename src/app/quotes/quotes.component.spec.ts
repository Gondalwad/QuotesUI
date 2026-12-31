import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { Router, provideRouter } from '@angular/router';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { QuotesComponent } from './quotes.component';
import { RANDOM_ROW_MAX } from './quotes.store';

// Responses below exist only in these tests, to drive the page. The list
// logic itself is tested in quotes.store.spec.ts.
describe('QuotesComponent', () => {
  let http: HttpTestingController;
  let component: QuotesComponent;
  let fixture: ComponentFixture<QuotesComponent>;

  // Landing picks a random row; pin Math.random so the first row is row 1.
  // Math.random() = (row - 1) / RANDOM_ROW_MAX selects a given row.
  const pickRow = (row: number) => vi.spyOn(Math, 'random').mockReturnValue((row - 1) / RANDOM_ROW_MAX);
  const quotesFrom = (firstId: number, count: number) =>
    Array.from({ length: count }, (_, i) => ({ id: firstId + i, author: 'A' + (firstId + i), text: 'T' + (firstId + i) }));

  beforeEach(() => {
    pickRow(1);
    TestBed.configureTestingModule({
      imports: [QuotesComponent],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(QuotesComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    http.verify();
    vi.restoreAllMocks();
  });

  const list = () => http.expectOne((r) => r.url === '/api/quotes');

  // Renders the current state and returns the page.
  function render(): HTMLElement {
    fixture.detectChanges();
    return fixture.nativeElement;
  }
  const button = (page: HTMLElement, label: string) =>
    [...page.querySelectorAll('button')].find((b) => b.textContent?.includes(label))!;

  it('shows skeletons, then the quotes, then dims them while paging', () => {
    expect(render().querySelector('[aria-label="Loading quotes"]')).not.toBeNull();

    list().flush(quotesFrom(1, 10));
    expect(render().querySelectorAll('.quote-list a').length).toBe(10);
    expect(render().textContent).toContain('Quotes 1–10');

    button(render(), 'Next').click();
    expect(render().querySelector('.quote-list')!.classList).toContain('is-refreshing');
    list().flush(quotesFrom(11, 10));
    expect(render().textContent).toContain('Quotes 11–20');
  });

  it('shows the error and loads again on Try again', () => {
    list().flush(null, { status: 500, statusText: 'Server Error' });
    expect(render().querySelector('[role="alert"]')!.textContent).toContain("Couldn't load quotes");

    button(render(), 'Try again').click();
    list().flush(quotesFrom(1, 10));
    expect(render().querySelector('[role="alert"]')).toBeNull();
    expect(render().querySelectorAll('.quote-list a').length).toBe(10);
  });

  it('shows separate messages for an empty list and an empty search', () => {
    list().flush([]);
    expect(render().textContent).toContain('No quotes here');

    const box = render().querySelector<HTMLInputElement>('#quote-search')!;
    box.value = 'zzzz';
    box.dispatchEvent(new Event('input'));
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    list().flush([]);
    expect(render().textContent).toContain('No matches');
  });

  it('shows the author box with the switch, and clears the filter when turned off', () => {
    list().flush(quotesFrom(1, 10));
    const toggle = render().querySelector<HTMLElement>('[role="switch"]')!;
    const box = render().querySelector<HTMLInputElement>('#quote-author')!;
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(box.hasAttribute('inert')).toBe(true);

    toggle.click();
    render();
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(box.hasAttribute('inert')).toBe(false);
    box.value = 'Ada';
    box.dispatchEvent(new Event('change'));
    http.expectOne((r) => r.params.get('author') === 'Ada').flush(quotesFrom(1, 2));

    toggle.click();
    render();
    expect(box.value).toBe('');
    expect(box.hasAttribute('inert')).toBe(true);
    const request = list();
    expect(request.request.params.has('author')).toBe(false);
    request.flush(quotesFrom(1, 10));
  });

  it('filters by author on Enter, not while typing, and clears at once', () => {
    list().flush(quotesFrom(1, 10));
    const box = render().querySelector<HTMLInputElement>('#quote-author')!;
    const type = (value: string) => {
      box.value = value;
      box.dispatchEvent(new Event('input'));
    };
    type('Ada'); // http.verify() proves typing sends nothing
    http.expectNone((r) => r.url === '/api/quotes');
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    box.dispatchEvent(new Event('change')); // browsers send this too
    const req = list();
    expect(req.request.params.get('author')).toBe('Ada');
    req.flush([]);
    expect(render().textContent).toContain('No quotes by “Ada”');
    expect(render().textContent).toContain('full name');

    type('');
    list().flush(quotesFrom(1, 10));
    expect(render().querySelectorAll('.quote-list a').length).toBe(10);
  });

  it('shuffle opens one random quote and the latest shuffle wins', () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    list().flush([]);
    pickRow(777);
    component.shuffle();
    const first = http.expectOne((r) => r.url === '/api/quotes' && r.params.get('size') === '1');
    expect(first.request.params.get('page')).toBe('777');

    pickRow(30001);
    component.shuffle();
    expect(first.cancelled).toBe(true);
    http.expectOne((r) => r.params.get('page') === '30001').flush(quotesFrom(30001, 1));

    expect(navigate).toHaveBeenCalledExactlyOnceWith(['/quotes', 30001]);
    expect(component.shuffling()).toBe(false);
  });

  it('reports a failed shuffle and does not navigate', () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    list().flush([]);
    component.shuffle();
    http
      .expectOne((r) => r.params.get('size') === '1')
      .flush(null, { status: 500, statusText: 'Server Error' });

    expect(component.shuffleError()).toContain('The server ran into a problem');
    expect(component.shuffling()).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });
});
