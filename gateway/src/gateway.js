import { isIP } from 'node:net';

// Forwards /api requests to QuotesAPI and proves that they came through this
// gateway, with a managed identity token. The user's own token travels in
// Authorization, unchanged; QuotesAPI still decides what that user may do.

export const GATEWAY_HEADER = 'x-gateway-authorization';

// The user's IP address, so QuotesAPI can rate limit each user instead of
// everyone behind this gateway together. QuotesAPI trusts it only next to a
// valid GATEWAY_HEADER token.
export const CLIENT_IP_HEADER = 'x-gateway-client-ip';

// Only these API areas are reachable. The host is fixed by configuration, so
// a request can never choose where it is sent.
const ALLOWED_PATH = /^\/api\/(auth|quotes|collections)(\/|$)/;

// QuotesAPI keeps the refresh token in this cookie. It is the only cookie that
// passes through, and only on the auth endpoints. Keep the name in step with
// RefreshTokenCookie.cs in QuotesAPI.
const REFRESH_COOKIE = 'quotes_refresh';
const AUTH_PATH = /^\/api\/auth\//;

// Allowlists. Everything else is dropped, including any x-gateway-* header
// the client sent: those are only ever set below.
const REQUEST_HEADERS = ['accept', 'authorization', 'content-type', 'x-quotes-client'];
const RESPONSE_HEADERS = ['content-type', 'location', 'retry-after', 'www-authenticate'];

// The database pauses when idle and can take most of a minute to wake up.
const TIMEOUT_MS = 90_000;

/**
 * @param {{ upstream: string, getToken: () => Promise<string>, fetch?: typeof fetch }} options
 */
export function createGateway({ upstream, getToken, fetch = globalThis.fetch }) {
  const base = new URL(upstream);
  if (base.protocol !== 'https:') throw new Error('The QuotesAPI URL must use https.');

  return async function handle(request, context) {
    const { pathname, search } = new URL(request.url);
    if (!ALLOWED_PATH.test(pathname)) return problem(404, 'Not Found');

    const headers = new Headers();
    for (const name of REQUEST_HEADERS) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }

    const isAuthPath = AUTH_PATH.test(pathname);
    const refreshCookie = isAuthPath && getRefreshCookie(request.headers.get('cookie'));
    if (refreshCookie) headers.set('cookie', refreshCookie);

    try {
      headers.set(GATEWAY_HEADER, `Bearer ${await getToken()}`);
    } catch (err) {
      context.error('Could not get a managed identity token', err);
      return problem(502, 'Bad Gateway');
    }

    const clientIp = getClientIp(request.headers.get('x-forwarded-for'));
    if (clientIp) headers.set(CLIENT_IP_HEADER, clientIp);

    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    try {
      const response = await fetch(new URL(pathname + search, base), {
        method: request.method,
        headers,
        body: hasBody ? await request.arrayBuffer() : undefined,
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });

      const responseHeaders = {};
      for (const name of RESPONSE_HEADERS) {
        const value = response.headers.get(name);
        if (value) responseHeaders[name] = value;
      }
      if (isAuthPath) {
        const setCookie = response.headers
          .getSetCookie()
          .find((cookie) => cookie.startsWith(`${REFRESH_COOKIE}=`));
        // As a plain header, because the Functions `cookies` option cannot
        // express the Partitioned attribute.
        if (setCookie) responseHeaders['set-cookie'] = setCookie;
      }
      const body = new Uint8Array(await response.arrayBuffer());
      return {
        status: response.status,
        headers: responseHeaders,
        // 204 and 304 must not carry a body.
        body: body.length ? body : undefined,
      };
    } catch (err) {
      context.error('QuotesAPI request failed', err);
      return err?.name === 'TimeoutError'
        ? problem(504, 'Gateway Timeout')
        : problem(502, 'Bad Gateway');
    }
  };
}

// Azure appends the caller's address to x-forwarded-for, so only the last
// entry can be trusted: a client can send the earlier ones itself. The entry
// may include a port ("203.0.113.7:50123" or "[2001:db8::1]:50123").
// Returns null when there is no valid address.
function getClientIp(forwardedFor) {
  const last = forwardedFor?.split(',').at(-1).trim() ?? '';
  if (isIP(last)) return last;

  const withoutPort = last.replace(/:\d+$/, '').replace(/^\[(.*)\]$/, '$1');
  return isIP(withoutPort) ? withoutPort : null;
}

// Picks the refresh cookie ("quotes_refresh=...") out of the browser's Cookie
// header, or returns undefined.
function getRefreshCookie(cookieHeader) {
  return cookieHeader
    ?.split(';')
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(`${REFRESH_COOKIE}=`));
}

function problem(status, title) {
  return {
    status,
    headers: { 'content-type': 'application/problem+json' },
    body: JSON.stringify({ status, title }),
  };
}
