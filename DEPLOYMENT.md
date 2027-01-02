# Deployment

```
Browser -> Azure Static Web Apps (Free): the Angular build
   \-----> gateway/ (Azure Function, managed identity) -> QuotesAPI -> Azure SQL
```

- **Site:** https://mango-bush-05c169900.8.azurestaticapps.net
- **Gateway:** https://func-quotes-gateway-5317.azurewebsites.net
- **Resource group:** `rg-quotes-ui`. QuotesAPI is in `rg-quote-api-env-21`.

## Tokens

| Header | Set by | Proves |
|---|---|---|
| `Authorization` | The UI, after sign-in | Who the user is |
| `X-Gateway-Authorization` | The gateway, with its managed identity | The call came through the gateway |
| `X-Gateway-Client-IP` | The gateway, from Azure's `X-Forwarded-For` | The user's IP address, for rate limiting. Trusted only with a valid gateway token |

The gateway sets both `X-Gateway-*` headers itself; values sent by a client are dropped. QuotesAPI checks it when `Gateway__Required` is `true`.

## Refresh cookie

QuotesAPI keeps the refresh token in the `quotes_refresh` cookie. The gateway passes this one cookie through, on `/api/auth/*` only.

The site and the gateway are on different domains, so the browser sends the cookie only if CORS allows credentials. Without this setting, signing in fails:

`az functionapp cors credentials -n func-quotes-gateway-5317 -g rg-quotes-ui --enable true`

## Sign in with Microsoft

Before releasing it, add `https://mango-bush-05c169900.8.azurestaticapps.net/login` as a single-page application redirect URI of the `QuotesUI` app registration. Without it, the button leads to a Microsoft error page. A custom domain needs its own redirect URI.

Release the API version with `Entra:AllowAnyAccount` first. An older one refuses accounts from other directories.

## CI/CD

`.github/workflows/deploy.yml` tests and builds every pull request. A push to `main` also deploys, then runs a smoke test and Lighthouse (performance must be at least 95).

GitHub signs in to Azure with OIDC as `id-quotesui-deploy`, which is trusted only for the `main` branch of this repository. No secret is stored: the repository variables are IDs, and the Static Web Apps token is read during the run.

## Prerendered quotes page

`npm run build` reads the first 10 quotes from the live API and saves them in `quotes/index.html`. This happens only during the build: Azure serves static files, so the Free plan is enough. All other pages are drawn in the browser.

- **New first quotes** reach the HTML at the next build. Until then the page shows the saved ones and replaces them after loading.
- **If the API is down, the build fails** instead of saving an error page. The live site keeps its last version.
- There is no scheduled rebuild on purpose: each build wakes the database and uses its free monthly vCore-seconds. If the first quotes change for good, re-run the latest `main` workflow to save them in the page.

## Custom domain

1. Add a CNAME record pointing to `mango-bush-05c169900.8.azurestaticapps.net`.
2. `az staticwebapp hostname set -n swa-quotes-ui -g rg-quotes-ui --hostname <domain>`
3. `az functionapp cors add -n func-quotes-gateway-5317 -g rg-quotes-ui --allowed-origins https://<domain>`
4. Give the gateway a name under the same domain, and use it in `src/environments/environment.production.ts`, `src/index.html` and `.github/workflows/deploy.yml`.
5. In QuotesAPI, set `RefreshCookie__SameSite=Strict` and `RefreshCookie__Partitioned=false`.

## Rollback

- **UI or gateway:** revert the commit on `main`.
- **Gateway check:** `az containerapp update -n quotes-api -g rg-quote-api-env-21 --set-env-vars Gateway__Required=false`

Do not run `azd up` or `azd provision` in QuotesAPI without setting `SQL_CONNECTION_STRING` and comparing its Bicep with the live setup first.
