import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { AuthService } from '../auth/auth.service';
import { apiInterceptors } from '../core/http';

// Drives the real routes and interceptors. Responses exist only in these tests.
describe('collections', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    localStorage.clear();
    vi.spyOn(Math, 'random').mockReturnValue(0); // the quotes list lands on row 1
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes, withComponentInputBinding()),
        provideHttpClient(withInterceptors(apiInterceptors)),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    http.verify();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  const page = () => harness.routeNativeElement!;
  const url = () => TestBed.inject(Router).url;
  const button = (label: string) =>
    [...page().querySelectorAll('button')].find((b) => b.textContent!.includes(label))!;

  const summary = (id: number, name: string, quoteCount = 0) => ({ id, name, quoteCount });
  const quote = (quoteId: number) => ({
    quoteId,
    author: `A${quoteId}`,
    text: `T${quoteId}`,
    addedAt: '2026-12-30T00:00:00Z',
  });

  function signIn(): void {
    TestBed.inject(AuthService).login({ email: 'a@example.com', password: 'secret' }).subscribe();
    http
      .expectOne('/api/auth/login')
      .flush({ access_token: 'token-1', expires_in: 900, email: 'a@example.com' });
  }

  async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
  }

  async function click(label: string): Promise<void> {
    button(label).click();
    await settle();
  }

  it.each(['/collections', '/collections/5'])('sends visitors of %s to sign in', async (path) => {
    await harness.navigateByUrl(path);
    expect(url()).toBe(`/login?returnUrl=${encodeURIComponent(path)}`);
  });

  describe('/collections', () => {
    async function open(collections: unknown[]): Promise<void> {
      signIn();
      await harness.navigateByUrl('/collections');
      const request = http.expectOne('/api/collections');
      expect(request.request.headers.get('Authorization')).toBe('Bearer token-1');
      request.flush(collections);
      await settle();
    }

    async function create(name: string): Promise<void> {
      const input = page().querySelector<HTMLInputElement>('#collection-name')!;
      input.value = name;
      input.dispatchEvent(new Event('input'));
      page()
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { cancelable: true }));
      await settle();
    }

    it('lists the collections with links and counts', async () => {
      await open([summary(1, 'Stoics', 1), summary(2, 'Poets', 3)]);
      const links = [...page().querySelectorAll('a.card')];
      expect(links.map((a) => a.getAttribute('href'))).toEqual([
        '/collections/1',
        '/collections/2',
      ]);
      expect(links[0].textContent).toMatch(/Stoics\s+1 quote\s*$/);
      expect(links[1].textContent).toMatch(/Poets\s+3 quotes\s*$/);
    });

    it('adds a new collection to the list, with its name trimmed', async () => {
      await open([]);
      expect(page().textContent).toContain('No collections yet');
      await create('  My list  ');
      const request = http.expectOne({ method: 'POST', url: '/api/collections' });
      expect(request.request.body).toEqual({ name: 'My list' });
      request.flush({ id: 7, name: 'My list', ownerId: 'x', items: [] });
      await settle();
      expect(page().querySelector('a.card')!.getAttribute('href')).toBe('/collections/7');
      expect(page().querySelector<HTMLInputElement>('#collection-name')!.value).toBe('');
      expect(page().querySelector('.error-text')).toBeNull();
    });

    it.each([
      ['  ab  ', 'at least 3'],
      ['x'.repeat(81), 'at most 80'],
      ['<script>', 'Use only letters'],
    ])('refuses the name "%s" without a request', async (name, message) => {
      await open([]);
      await create(name);
      expect(page().querySelector('.error-text')!.textContent).toContain(message);
    });

    it('accepts names in any language', async () => {
      await open([]);
      await create("विचार & O’Brien's (2)");
      http.expectOne({ method: 'POST', url: '/api/collections' }).flush({ id: 1, name: 'x' });
      await settle();
    });

    it("shows the API's own name error on the field", async () => {
      await open([]);
      await create('Fine here');
      http
        .expectOne({ method: 'POST', url: '/api/collections' })
        .flush({ errors: { name: ['Not allowed.'] } }, { status: 400, statusText: 'Bad Request' });
      await settle();
      expect(page().querySelector('.error-text')!.textContent).toContain('Not allowed.');
    });

    it('loads again on Try again', async () => {
      signIn();
      await harness.navigateByUrl('/collections');
      http.expectOne('/api/collections').flush(null, { status: 403, statusText: 'Forbidden' });
      await settle();
      await click('Try again');
      http.expectOne('/api/collections').flush([summary(1, 'Stoics')]);
      await settle();
      expect(page().textContent).toContain('Stoics');
    });
  });

  describe('/collections/:id', () => {
    async function open(quotes = [quote(1), quote(2)]): Promise<void> {
      signIn();
      await harness.navigateByUrl('/collections/5');
      http
        .expectOne('/api/collections/5')
        .flush({ ...summary(5, 'Stoics', quotes.length), quotes });
      await settle();
    }

    it('removes a quote without loading the collection again', async () => {
      await open();
      expect(page().textContent).toContain('2 of 50 quotes');
      await click('Remove');
      http.expectOne({ method: 'DELETE', url: '/api/collections/5/items/1' }).flush(null);
      await settle();
      expect(page().textContent).not.toContain('T1');
      expect(page().textContent).toContain('T2');
      expect(page().textContent).toContain('1 of 50 quotes');
    });

    it('keeps the quote and says why when removing fails', async () => {
      await open();
      await click('Remove');
      http
        .expectOne({ method: 'DELETE', url: '/api/collections/5/items/1' })
        .flush(null, { status: 500, statusText: 'Error' });
      await settle();
      expect(page().querySelector('[role=alert]')!.textContent).toContain('server ran into');
      expect(page().textContent).toContain('T1');
      expect(button('Remove').disabled).toBe(false);
    });

    it('deletes only after a confirmation, then goes back to the list', async () => {
      await open();
      await click('Delete collection'); // http.verify() proves nothing was sent yet
      await click('Cancel');
      await click('Delete collection');
      await click('Yes, delete');
      http.expectOne({ method: 'DELETE', url: '/api/collections/5' }).flush(null);
      await vi.waitFor(() => expect(url()).toBe('/collections'));
      await settle();
      http.expectOne('/api/collections').flush([]);
    });

    it('finishes a deletion after the user leaves, and does not move them', async () => {
      await open();
      await click('Delete collection');
      await click('Yes, delete');
      const request = http.expectOne({ method: 'DELETE', url: '/api/collections/5' });
      await harness.navigateByUrl('/quotes/new');
      expect(request.cancelled).toBe(false);
      request.flush(null);
      await settle();
      expect(url()).toBe('/quotes/new');
    });

    it.each([
      [403, "This collection isn't yours"],
      [404, 'Collection not found'],
    ])('explains a %i', async (status, message) => {
      signIn();
      await harness.navigateByUrl('/collections/5');
      http.expectOne('/api/collections/5').flush(null, { status, statusText: 'Refused' });
      await settle();
      expect(page().textContent).toContain(message);
      expect(button('Delete collection')).toBeUndefined();
    });

    it('rejects a malformed id without a request', async () => {
      signIn();
      await harness.navigateByUrl('/collections/abc;id=5');
      await settle();
      expect(page().textContent).toContain('Invalid collection link');
    });
  });

  describe('Save to collection', () => {
    // jsdom has <dialog>, but not these two methods.
    beforeEach(() => {
      const dialog = HTMLDialogElement.prototype;
      dialog.showModal = function () {
        this.open = true;
      };
      dialog.close = function () {
        this.open = false;
        this.dispatchEvent(new Event('close'));
      };
    });

    const saveIcon = () =>
      page().querySelector<HTMLElement>('button[aria-label="Save to collection"]');

    async function openQuote(): Promise<void> {
      await harness.navigateByUrl('/quotes/1');
      http
        .expectOne((r) => r.url === '/api/quotes')
        .flush([1, 2].map((id) => ({ id, author: `A${id}`, text: `T${id}` })));
      const direct = http.match('/api/quotes/1');
      direct.forEach((r) => r.flush({ id: 1, author: 'A1', text: 'T1' }));
      await settle();
    }

    async function choose(name: string): Promise<void> {
      saveIcon()!.click();
      await settle();
      http.expectOne('/api/collections').flush([summary(5, 'Stoics'), summary(6, 'Big', 50)]);
      await settle();
      await click(name);
    }

    const add = () => http.expectOne({ method: 'POST', url: '/api/collections/5/items' });

    it('is hidden from visitors who are not signed in', async () => {
      await openQuote();
      expect(saveIcon()).toBeNull();
    });

    it('saves the quote, and offers no full collection', async () => {
      signIn();
      await openQuote();
      await choose('Stoics');
      expect(button('Big').disabled).toBe(true);
      expect(button('Big').textContent).toContain('Full');
      const request = add();
      expect(request.request.body).toEqual({ quoteId: 1 });
      request.flush({});
      await settle();
      expect(button('Stoics').textContent).toContain('Saved');

      page().querySelector<HTMLElement>('button[aria-label="Close"]')!.click();
      await settle();
      expect(page().querySelector('dialog')!.open).toBe(false);
      expect(button('Stoics')).toBeUndefined();
    });

    it('closes by itself after a save, unless the user touches it', async () => {
      const popup = () => page().querySelector('dialog')!;
      const fadeEnds = () => popup().dispatchEvent(new Event('animationend'));
      signIn();
      await openQuote();
      await choose('Stoics');
      add().flush({});
      await settle();
      expect(popup().classList).toContain('popup--leaving');
      fadeEnds();
      expect(popup().open).toBe(false);

      saveIcon()!.click();
      await settle();
      http.expectOne('/api/collections').flush([summary(7, 'Poets'), summary(8, 'Letters')]);
      await settle();
      popup().dispatchEvent(new Event('pointerdown')); // before choosing: does not count
      await click('Poets');
      http.expectOne({ method: 'POST', url: '/api/collections/7/items' }).flush({});
      await settle();
      expect(popup().classList).toContain('popup--leaving');
      popup().dispatchEvent(new Event('pointerdown'));
      await click('Letters');
      http.expectOne({ method: 'POST', url: '/api/collections/8/items' }).flush({});
      await settle();
      expect(popup().classList).not.toContain('popup--leaving');
      expect(popup().open).toBe(true);
    });

    it('takes the quote out again on a second click', async () => {
      signIn();
      await openQuote();
      await choose('Stoics');
      add().flush({});
      await settle();
      await click('Stoics');
      const remove = () => http.expectOne({ method: 'DELETE', url: '/api/collections/5/items/1' });
      remove().flush(null, { status: 500, statusText: 'Error' });
      await settle();
      expect(button('Stoics').getAttribute('aria-pressed')).toBe('true');
      expect(page().querySelector('[role=alert]')!.textContent).toContain('server ran into');

      await click('Stoics');
      remove().flush(null);
      await settle();
      expect(button('Stoics').getAttribute('aria-pressed')).toBe('false');
      expect(button('Stoics').textContent).toContain('0 quotes');

      await click('Stoics'); // and in again
      add().flush({});
      await settle();
      expect(button('Stoics').textContent).toContain('Saved');
    });

    describe('when the API answers 409', () => {
      async function refuse(quotes: unknown[]): Promise<void> {
        signIn();
        await openQuote();
        await choose('Stoics');
        add().flush({ message: 'The reason.' }, { status: 409, statusText: 'Conflict' });
        http.expectOne('/api/collections/5').flush({ ...summary(5, 'Stoics'), quotes });
        await settle();
      }

      it('ticks the collection if the quote was already there', async () => {
        await refuse([quote(1)]);
        expect(button('Stoics').textContent).toContain('Saved');
        expect(page().querySelector('[role=alert]')).toBeNull();
      });

      it("shows the API's reason otherwise", async () => {
        await refuse([]);
        expect(button('Stoics').getAttribute('aria-pressed')).toBe('false');
        expect(page().querySelector('[role=alert]')!.textContent).toContain('The reason.');
      });
    });

    it('still saves when another quote is opened meanwhile, without a message there', async () => {
      signIn();
      await openQuote();
      await choose('Stoics');
      const request = add();
      await harness.navigateByUrl('/quotes/2');
      await settle();
      expect(request.cancelled).toBe(false);
      request.flush({});
      await settle();
      expect(page().textContent).toContain('T2');
      expect(page().textContent).not.toContain('Saved');
    });
  });
});
