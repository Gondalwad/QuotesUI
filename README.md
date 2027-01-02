# Quote UI

The website for reading, searching and collecting quotes. Built with Angular 21 and hosted on Azure Static Web Apps. It uses the [Quotes API](https://github.com/Gondalwad/Quotes-API).

**Live site:** https://mango-bush-05c169900.8.azurestaticapps.net

**What changed lately:** see [recentchanges.md](recentchanges.md).

## What you can do

| Page | Address | Who |
|---|---|---|
| Browse and search quotes, or filter by author | `/quotes` | Anyone |
| Read one quote | `/quotes/12` | Anyone |
| Create an account | `/register` | Anyone |
| Sign in | `/login` | Anyone |
| Add a quote | `/quotes/new` | Signed-in users |
| See and create collections | `/collections` | Signed-in users, their own only |
| Read, change or delete a collection | `/collections/12` | Its owner |

To add a quote to a collection, open the quote and press the save icon in its corner.

## How it fits together

```
Browser -> this site (Azure Static Web Apps)
   \----> gateway/ (Azure Function) -> Quotes API -> Azure SQL
```

This repository holds two things: the Angular app in `src/`, and the small gateway in `gateway/`. The gateway forwards `/api` requests to the Quotes API and proves that they came through it. See [DEPLOYMENT.md](DEPLOYMENT.md).

## Run it locally

You need Node.js 24.

```bash
npm ci
npm start
```

Start the [Quotes API](https://github.com/Gondalwad/Quotes-API) on http://localhost:5012 first, then open http://localhost:4200.

The development server sends `/api` requests to that local API. The address is `target` in `proxy.conf.json`; restart `npm start` after changing it. The live site does not use this file.

### Sign in with Microsoft

The login page has a **Sign in with Microsoft** button for work, school and personal accounts. Locally it works only on port 4200: Microsoft sends users back to registered addresses only, and http://localhost:4200/login is the registered one.

## Test and build

```bash
npx ng test --watch=false        # the app
npm run build                    # production build, in dist/ (needs the live API)

cd gateway && npm ci && npm test # the gateway
```

## Staying signed in

| Token | Lifetime | Where it is |
|---|---|---|
| Access token | 15 minutes | In memory. A page reload clears it. |
| Refresh token | 7 days | In an HttpOnly cookie, which scripts cannot read. |

- **After a reload**, the app uses the cookie to get a new access token, so the user stays signed in.
- **When the access token expires**, the next request that needs one gets a new one first.
- **Users who signed in with Microsoft** have a token from Microsoft instead. Microsoft's library (MSAL) keeps it, encrypted, in `localStorage` and renews it. Signing out removes it here, but they stay signed in at Microsoft.
- **Signing out** cancels the refresh token on the server and removes the cookie.
- Otherwise, the only thing in `localStorage` is a "has signed in before" flag. It is not a token. It saves other visitors a pointless request.

**Known limit:** the site and the gateway are on different domains, so a browser that blocks third-party cookies may still sign users out on a reload. A custom domain fixes this: see [DEPLOYMENT.md](DEPLOYMENT.md#custom-domain).

## Where things are

| Path | Contents |
|---|---|
| `src/app/quotes/`, `quote-detail/`, `create-quote/` | Quote pages |
| `src/app/collections/` | Everything about collections: pages, form, "Save to collection", API calls and routes |
| `src/app/login/`, `register/` | Account pages |
| `src/app/auth/` | Session, route guard and access token |
| `src/app/auth/microsoft/` | "Sign in with Microsoft": IDs, button, calls to Microsoft |
| `src/app/core/http/` | Errors, retries and the API address |
| `src/styles/` | Design system. Read [DESIGN.md](DESIGN.md) before styling a page. |
| `src/environments/` | The gateway address used in production |
| `gateway/` | The Azure Function between this site and the API |

## Deployment

Changes reach `main` through a pull request, with the `check-ui` and `check-gateway` tests passing. **Merging to `main` deploys the site and the gateway straight away.** Details, settings and rollback are in [DEPLOYMENT.md](DEPLOYMENT.md).
