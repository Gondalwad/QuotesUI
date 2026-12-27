# Recent changes

Newest first. For how the app works now, see the [README](README.md).

## 27 December 2026

### Quotes page

- **Close button on phones:** an open or shuffled quote now has a ✕, which stays visible while a long quote scrolls.
- **Author filter:** a new box shows one author's quotes. It needs the full name, in upper or lower case, and works together with the search. There are no suggestions yet, because the API has no list of authors.
- **Fewer requests:** opening a quote from the list, or shuffling, no longer loads the same quote again by id. Only a direct link such as `/quotes/12` does.

### Look and feel

- Everything is 15% smaller, except that button and header link text is slightly larger than before.
- On touch screens, buttons stay at least 40px tall, and text boxes keep 16px text so that iPhones do not zoom in.
- New tagline: "Unimaginable experiences, put into words." It is on the quotes page, in the footer of every page, and in the browser tab title and description.

### Users stay signed in after a page reload

- **Before:** the only token was in memory, so reloading the page signed the user out. So did the end of the 15-minute access token.
- **Now:** the API keeps a refresh token in an HttpOnly cookie, and the app uses it to get a new access token when needed. Users stay signed in for up to 7 days after their last visit.
- Reloading `/quotes/new` waits for the session instead of sending the user to the login page.
- If the API answers 401, the app refreshes the token and repeats the request once.
- A lost connection no longer counts as signed out.
- Several open tabs take turns refreshing.
- **Sign out** now also cancels the refresh token on the server.
- Reading quotes never sends a token or waits for one, so the list stays fast.

### Gateway

- Passes the `quotes_refresh` cookie and the `X-Quotes-Client` header, for `/api/auth/*`. All other cookies are still dropped.
- Needs CORS credentials turned on in Azure: see [DEPLOYMENT.md](DEPLOYMENT.md#refresh-cookie).

### Documentation

- New README, written for this project instead of the Angular template.

## 26 December 2026

- The gateway sends the user's IP address to the API, so rate limits apply to each user and not to everyone together.
- `main` is protected: changes need a pull request with passing tests.
