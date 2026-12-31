// Body of POST /api/auth/login (QuotesApi LoginRequest record).
export interface LoginRequest {
  email: string;
  password: string;
}

// 200 response of POST /api/auth/login and /api/auth/refresh. expires_in is
// the access-token lifetime in seconds (900 now). The refresh token is not
// here: it comes in an HttpOnly cookie.
export interface LoginResponse {
  access_token: string;
  expires_in: number;
  email: string;
}

// Body of POST /api/auth/register (QuotesApi RegisterUserRequest record).
export interface RegisterRequest {
  email: string;
  password: string;
}

// 201 response of POST /api/auth/register. No tokens: registering does not
// sign the user in.
export interface RegisterResponse {
  id: number;
  email: string;
}

// The API's limits (AuthEndpoints.cs).
export const EMAIL_MAX_LENGTH = 254;
export const PASSWORD_MIN_LENGTH = 8;
// The API hashes passwords with bcrypt, which ignores everything after the
// first 72 bytes, so it refuses longer ones.
export const PASSWORD_MAX_BYTES = 72;

// What the UI keeps in memory while a user is signed in. A page reload clears
// it, and the refresh cookie brings it back.
export interface AuthSession {
  provider: 'password' | 'microsoft'; // who renews the token
  email: string;
  accessToken: string;
  expiresAt: number; // Epoch milliseconds, from Date.now().
}
