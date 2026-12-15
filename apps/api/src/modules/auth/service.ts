import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { loadEmploymentAccessState } from "./employment-access.js";
import { resolveAuthorizationContext, resolveSessionAuthorization } from "./permissions.js";

import {
  decryptSecret,
  generateSessionToken,
  hashPassword,
  hashRecoveryCode,
  hashSessionToken,
  verifyPassword,
  verifyTotp,
} from "./crypto.js";

/**
 * The name every reader in the API uses. With Secure cookies the wire name carries a `__Host-`
 * prefix (see sessionCookieName); app.ts canonicalizes an incoming request's cookie header back to
 * this bare name on the way in, so the 40-odd route guards that read it need no knowledge of the
 * prefix. Never build a Set-Cookie from this constant — use sessionCookieName.
 */
export const AUTH_COOKIE_NAME = "hcis_session";
/**
 * HttpOnly cookie holding the Akun SQ ID token, used only as id_token_hint on logout. Canonicalized
 * on the way in exactly like AUTH_COOKIE_NAME; write it with oidcIdTokenCookieName.
 */
export const OIDC_ID_TOKEN_COOKIE_NAME = "hcis_oidc_id_token";
/**
 * SEC-05: one short-lived cookie per login attempt, named by the state hash, so several tabs can sign in
 * at once. With Secure cookies the `__Host-` prefix stops sibling subdomains from planting one.
 */
export function oidcStateCookieName(stateHash: string, secure: boolean): string {
  return `${secure ? "__Host-" : ""}hcis_oidc_state_${stateHash.slice(0, 32)}`;
}
/**
 * SEC-11: the wire name of the session cookie. Every SQ Suite application shares one registered
 * domain, so without the prefix a sibling application — or a subdomain somebody takes over — can
 * plant a domain-wide `hcis_session` in the browser and choose the session HCIS then trusts. That
 * matters more since MOBILE-001 made "a real session cookie always beats Authorization: Bearer" a
 * security property: the property only holds if the cookie itself cannot be planted. The prefix
 * requires Secure, Path=/ and no Domain, which buildSessionCookie already satisfies, so it is only
 * applied where cookies are Secure — local development runs over plain HTTP, exactly as
 * oidcStateCookieName does it.
 */
export function sessionCookieName(secure: boolean): string {
  return `${secure ? "__Host-" : ""}${AUTH_COOKIE_NAME}`;
}
/** The wire name of the ID-token cookie; prefixed for the same reason as sessionCookieName. */
export function oidcIdTokenCookieName(secure: boolean): string {
  return `${secure ? "__Host-" : ""}${OIDC_ID_TOKEN_COOKIE_NAME}`;
}
const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/** Returns the cookie value only when it has the compact JWS shape of an ID token. */
export function readOidcIdTokenCookie(cookieHeader: string | undefined): string | null {
  const value = readCookie(cookieHeader, OIDC_ID_TOKEN_COOKIE_NAME);
  return value && value.length <= 8192 && JWT_SHAPE.test(value) ? value : null;
}

export type PrincipalType = "EMPLOYEE" | "FOUNDATION_BOARD" | "SUPER_ADMIN";
export type AccountStatus = "invited" | "active" | "suspended" | "inactive";

interface AccountRow {
  id: string;
  email: string;
  principalType: PrincipalType;
  status: AccountStatus;
  passwordHash: string | null;
  mfaSecretCiphertext: string | null;
  mfaSecretIv: string | null;
  mfaSecretTag: string | null;
  mfaEnabledAt: Date | null;
}

interface SessionRow {
  sessionId: string;
  accountId: string;
  email: string;
  principalType: PrincipalType;
  expiresAt: Date;
}

interface RateState {
  count: number;
  resetAt: number;
}

export interface RequestContext {
  ipAddress: string | null;
  userAgent: string | null;
}

export interface AuthPrincipal {
  id: string;
  email: string;
  principalType: PrincipalType;
}

export interface AuthSessionResult {
  principal: AuthPrincipal;
  expiresAt: string;
}

export interface LoginInput {
  email: string;
  password: string;
  mfaCode?: string | undefined;
}

export class AuthError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

export class AuthService {
  private readonly attempts = new Map<string, RateState>();
  private readonly sessionTtlSeconds: number;

  getAuthorizationContext(principal: AuthPrincipal) {
    return resolveAuthorizationContext(this.pool, principal);
  }

  /** RPT-001 D-15: what /auth/me and login return; route guards keep using getAuthorizationContext. */
  getSessionAuthorization(principal: AuthPrincipal) {
    return resolveSessionAuthorization(this.pool, principal);
  }

  constructor(
    private readonly pool: Pool,
    private readonly encryptionKey: string,
    sessionTtlHours: number,
    private readonly secureCookies: boolean,
  ) {
    this.sessionTtlSeconds = sessionTtlHours * 60 * 60;
  }

  async login(input: LoginInput, context: RequestContext): Promise<{
    session: AuthSessionResult;
    setCookie: string;
  }> {
    const email = input.email.trim().toLowerCase();
    const rateKey = `${context.ipAddress ?? "unknown"}|${email}`;
    this.assertRateLimit(rateKey);

    const account = await this.findAccountByEmail(email);
    const passwordOk = account?.passwordHash
      ? await verifyPassword(input.password, account.passwordHash)
      : await this.consumeDummyPasswordWork(input.password);

    // EMP-005 §8.5: an ended employment closes the account even if the
    // deactivation job has not run yet. Checked after the password so a wrong
    // password still answers the same way to everyone.
    if (!account || account.status !== "active" || !account.passwordHash || !passwordOk) {
      this.recordFailure(rateKey);
      await this.audit("auth.login.failed", context, account?.id ?? null, email);
      throw new AuthError(401, "INVALID_CREDENTIALS", "Email atau kata sandi tidak valid.");
    }

    if (account.mfaEnabledAt) {
      if (!input.mfaCode?.trim()) {
        throw new AuthError(401, "MFA_REQUIRED", "Kode autentikator diperlukan.");
      }

      const mfaOk = await this.verifyMfa(account, input.mfaCode, context);
      if (!mfaOk) {
        this.recordFailure(rateKey);
        await this.audit("auth.login.mfa_failed", context, account.id, email);
        throw new AuthError(401, "INVALID_CREDENTIALS", "Kode autentikator tidak valid.");
      }
    } else if (account.principalType === "SUPER_ADMIN") {
      await this.audit("auth.login.mfa_missing", context, account.id, email);
      throw new AuthError(403, "MFA_NOT_CONFIGURED", "MFA Super Admin belum dikonfigurasi.");
    }

    const access = await loadEmploymentAccessState(this.pool, account.id);
    if (access.employmentEnded && !access.reactivationExpiresAt) {
      await this.audit("auth.login.employment_ended", context, account.id, email);
      throw new AuthError(403, "EMPLOYMENT_ENDED", "Hubungan kerja sudah berakhir, sehingga akun HCIS tidak aktif.");
    }

    this.attempts.delete(rateKey);
    return this.createSession(account, context, "auth.login.succeeded");
  }

  async createSessionForAccountId(
    accountId: string,
    context: RequestContext,
    auditEvent = "auth.session.created",
  ): Promise<{ session: AuthSessionResult; setCookie: string }> {
    const account = await this.findAccountById(accountId);
    if (!account || account.status !== "active") {
      throw new AuthError(403, "ACCOUNT_INACTIVE", "Akun HCIS tidak aktif.");
    }
    // The OIDC path lands here, so it is guarded exactly like a password login.
    const access = await loadEmploymentAccessState(this.pool, account.id);
    if (access.employmentEnded && !access.reactivationExpiresAt) {
      await this.audit("auth.login.employment_ended", context, account.id, account.email);
      throw new AuthError(403, "EMPLOYMENT_ENDED", "Hubungan kerja sudah berakhir, sehingga akun HCIS tidak aktif.");
    }
    return this.createSession(account, context, auditEvent);
  }

  async getSession(token: string | null): Promise<AuthSessionResult | null> {
    if (!token) return null;

    const result = await this.pool.query<SessionRow>(
      `
        SELECT
          s.id AS "sessionId",
          a.id AS "accountId",
          a.email,
          a.principal_type AS "principalType",
          s.expires_at AS "expiresAt"
        FROM auth_sessions s
        JOIN accounts a ON a.id = s.account_id
        WHERE s.token_hash = $1
          AND s.revoked_at IS NULL
          AND s.expires_at > now()
          AND a.status = 'active'
          AND (a.password_changed_at IS NULL OR s.created_at >= a.password_changed_at)
        LIMIT 1
      `,
      [hashSessionToken(token)],
    );

    const row = result.rows[0];
    if (!row) return null;

    await this.pool.query(
      `UPDATE auth_sessions SET last_seen_at = now() WHERE id = $1`,
      [row.sessionId],
    );

    return {
      principal: {
        id: row.accountId,
        email: row.email,
        principalType: row.principalType,
      },
      expiresAt: row.expiresAt.toISOString(),
    };
  }

  async logout(token: string | null, context: RequestContext): Promise<void> {
    if (!token) return;

    const result = await this.pool.query<{ accountId: string; email: string }>(
      `
        UPDATE auth_sessions s
        SET revoked_at = now()
        FROM accounts a
        WHERE s.token_hash = $1
          AND s.account_id = a.id
          AND s.revoked_at IS NULL
        RETURNING a.id AS "accountId", a.email
      `,
      [hashSessionToken(token)],
    );

    const row = result.rows[0];
    if (row) await this.audit("auth.logout", context, row.accountId, row.email);
  }

  /**
   * SEC-11 transition: expire the unprefixed cookies every browser still holds from before this
   * change. The server already refuses to read them, so they authenticate nobody — but they must
   * still be deleted, or someone who signs out keeps a live session token and an ID token carrying
   * their identity claims in the jar for the rest of the TTL, which is exactly what logout
   * prevents. Sent alongside the real cookies on login, callback and logout, so a browser is tidy
   * again after its first visit. Clearing them reopens nothing: the read path drops those names
   * unconditionally. Removable once every live session predates nothing older than this release.
   */
  clearLegacyCookies(): string[] {
    if (!this.secureCookies) return [];
    return [AUTH_COOKIE_NAME, OIDC_ID_TOKEN_COOKIE_NAME].map(
      (name) => `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure`,
    );
  }

  clearSessionCookie(): string {
    const secure = this.secureCookies ? "; Secure" : "";
    return `${sessionCookieName(this.secureCookies)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
  }

  private async createSession(
    account: AccountRow,
    context: RequestContext,
    auditEvent: string,
  ): Promise<{ session: AuthSessionResult; setCookie: string }> {
    const { token, hash } = generateSessionToken();
    const sessionId = randomUUID();
    const expiresAt = new Date(Date.now() + this.sessionTtlSeconds * 1000);

    await this.pool.query(
      `
        INSERT INTO auth_sessions (
          id, account_id, token_hash, expires_at, ip_address, user_agent
        ) VALUES ($1, $2, $3, $4, $5, $6)
      `,
      [sessionId, account.id, hash, expiresAt, context.ipAddress, context.userAgent],
    );

    await this.audit(auditEvent, context, account.id, account.email);

    return {
      session: {
        principal: this.toPrincipal(account),
        expiresAt: expiresAt.toISOString(),
      },
      setCookie: this.buildSessionCookie(token),
    };
  }

  private async findAccountByEmail(email: string): Promise<AccountRow | null> {
    const result = await this.pool.query<AccountRow>(
      `
        SELECT
          id,
          email,
          principal_type AS "principalType",
          status,
          password_hash AS "passwordHash",
          mfa_secret_ciphertext AS "mfaSecretCiphertext",
          mfa_secret_iv AS "mfaSecretIv",
          mfa_secret_tag AS "mfaSecretTag",
          mfa_enabled_at AS "mfaEnabledAt"
        FROM accounts
        WHERE lower(email) = lower($1)
        LIMIT 1
      `,
      [email],
    );

    return result.rows[0] ?? null;
  }

  private async findAccountById(accountId: string): Promise<AccountRow | null> {
    const result = await this.pool.query<AccountRow>(
      `
        SELECT
          id,
          email,
          principal_type AS "principalType",
          status,
          password_hash AS "passwordHash",
          mfa_secret_ciphertext AS "mfaSecretCiphertext",
          mfa_secret_iv AS "mfaSecretIv",
          mfa_secret_tag AS "mfaSecretTag",
          mfa_enabled_at AS "mfaEnabledAt"
        FROM accounts
        WHERE id = $1
        LIMIT 1
      `,
      [accountId],
    );

    return result.rows[0] ?? null;
  }

  private async verifyMfa(
    account: AccountRow,
    code: string,
    context: RequestContext,
  ): Promise<boolean> {
    if (!account.mfaSecretCiphertext || !account.mfaSecretIv || !account.mfaSecretTag) {
      return false;
    }

    const normalized = code.trim().replace(/\s+/g, "");
    const secret = decryptSecret(
      {
        ciphertext: account.mfaSecretCiphertext,
        iv: account.mfaSecretIv,
        tag: account.mfaSecretTag,
      },
      this.encryptionKey,
    );

    if (/^\d{6}$/.test(normalized) && verifyTotp(secret, normalized)) return true;

    const recoveryHash = hashRecoveryCode(normalized);
    const recovery = await this.pool.query<{ id: string }>(
      `
        UPDATE auth_recovery_codes
        SET used_at = now()
        WHERE account_id = $1
          AND code_hash = $2
          AND used_at IS NULL
        RETURNING id
      `,
      [account.id, recoveryHash],
    );

    if (recovery.rowCount && recovery.rowCount > 0) {
      await this.audit("auth.recovery_code.used", context, account.id, account.email);
      return true;
    }

    return false;
  }

  private toPrincipal(account: AccountRow): AuthPrincipal {
    return {
      id: account.id,
      email: account.email,
      principalType: account.principalType,
    };
  }

  buildOidcIdTokenCookie(idToken: string): string {
    const secure = this.secureCookies ? "; Secure" : "";
    return `${oidcIdTokenCookieName(this.secureCookies)}=${idToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${this.sessionTtlSeconds}${secure}`;
  }

  buildOidcStateCookie(stateHash: string, maxAgeSeconds: number): string {
    const secure = this.secureCookies ? "; Secure" : "";
    return `${oidcStateCookieName(stateHash, this.secureCookies)}=1; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
  }

  clearOidcStateCookie(stateHash: string): string {
    const secure = this.secureCookies ? "; Secure" : "";
    return `${oidcStateCookieName(stateHash, this.secureCookies)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
  }

  hasOidcStateCookie(cookieHeader: string | undefined, stateHash: string): boolean {
    return readCookie(cookieHeader, oidcStateCookieName(stateHash, this.secureCookies)) === "1";
  }

  clearOidcIdTokenCookie(): string {
    const secure = this.secureCookies ? "; Secure" : "";
    return `${oidcIdTokenCookieName(this.secureCookies)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
  }

  private buildSessionCookie(token: string): string {
    const secure = this.secureCookies ? "; Secure" : "";
    return `${sessionCookieName(this.secureCookies)}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${this.sessionTtlSeconds}${secure}`;
  }

  private assertRateLimit(key: string): void {
    const now = Date.now();
    const state = this.attempts.get(key);
    if (!state) return;

    if (state.resetAt <= now) {
      this.attempts.delete(key);
      return;
    }

    if (state.count >= 5) {
      const retryAfterSeconds = Math.max(1, Math.ceil((state.resetAt - now) / 1000));
      throw new AuthError(
        429,
        "TOO_MANY_ATTEMPTS",
        `Terlalu banyak percobaan masuk. Coba lagi dalam ${retryAfterSeconds} detik.`,
      );
    }
  }

  private recordFailure(key: string): void {
    const now = Date.now();
    this.pruneRateLimitState(now);
    const current = this.attempts.get(key);
    if (!current || current.resetAt <= now) {
      this.attempts.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
      return;
    }

    current.count += 1;
    this.attempts.set(key, current);
  }

  private pruneRateLimitState(now: number): void {
    if (this.attempts.size < 5_000) return;

    for (const [key, state] of this.attempts) {
      if (state.resetAt <= now) this.attempts.delete(key);
    }

    while (this.attempts.size >= 5_000) {
      const oldestKey = this.attempts.keys().next().value as string | undefined;
      if (!oldestKey) break;
      this.attempts.delete(oldestKey);
    }
  }

  private async consumeDummyPasswordWork(password: string): Promise<false> {
    await hashPassword(password);
    return false;
  }

  private async audit(
    eventType: string,
    context: RequestContext,
    accountId: string | null,
    email: string | null,
  ): Promise<void> {
    await this.pool.query(
      `
        INSERT INTO auth_audit_events (
          id, account_id, event_type, email, ip_address, user_agent
        ) VALUES ($1, $2, $3, $4, $5, $6)
      `,
      [randomUUID(), accountId, eventType, email, context.ipAddress, context.userAgent],
    );
  }
}

export function readCookie(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;

  for (const chunk of cookieHeader.split(";")) {
    const separator = chunk.indexOf("=");
    if (separator < 0) continue;
    const key = chunk.slice(0, separator).trim();
    if (key !== name) continue;
    return chunk.slice(separator + 1).trim() || null;
  }

  return null;
}
