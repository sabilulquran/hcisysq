import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { loadEmploymentAccessState } from "./employment-access.js";
import { trimCookieText } from "./cookie-text.js";
import {
  currentGateContext,
  GATE_CHANGED_CODE,
  GATE_NEEDS_CHECK_CODE,
  GateCookieWriter,
  gateOutcome,
} from "./gate.js";
import { mobileFlowCookieName } from "./mobile-handoff.js";
import { resolveAuthorizationContext, resolveSessionAuthorization } from "./permissions.js";

import {
  decryptSecret,
  encryptSecret,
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
  /** SQ-GATE: the Akun SQ session this one was born from; NULL before AUTH-016 and for local logins. */
  oidcSid: string | null;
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
  /** SQ-GATE §3: the gate's four cookies, written with this service's own `Secure` decision. */
  readonly gateCookies: GateCookieWriter;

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
    /** SQ-GATE §3: `HCIS_GATE_COOKIE_NAME`; one name per environment, never `__Host-`. */
    gateCookieName?: string,
  ) {
    this.sessionTtlSeconds = sessionTtlHours * 60 * 60;
    this.gateCookies = new GateCookieWriter(secureCookies, gateCookieName);
  }

  async login(input: LoginInput, context: RequestContext): Promise<{
    session: AuthSessionResult;
    setCookie: string;
    token: string;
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
    /** AUTH-016: the Akun SQ session this sign-in came from; null when there is none. */
    oidcSid: string | null = null,
    /** The Akun SQ username, shown on the refusal screen beside the display name. */
    oidcUsername: string | null = null,
  ): Promise<{ session: AuthSessionResult; setCookie: string; token: string }> {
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
    return this.createSession(account, context, auditEvent, oidcSid, oidcUsername);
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
          s.expires_at AS "expiresAt",
          s.oidc_sid AS "oidcSid"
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

    await this.assertGate(token, row.oidcSid);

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

  /**
   * SQ-GATE (HUB-IMPL-025 §4.3). Every route in HCIS resolves its session through getSession, so
   * this is the one place the check lives: no route can forget it, and none has to remember it.
   *
   * It applies to cookie-borne browser sessions alone. A session resolved from anything else —
   * the native app's bearer token (MOBILE-001/002), an ADMS device, the CLI, a background runner —
   * has no browser behind it, therefore no `sq_gerbang` cookie to compare against, and is left
   * exactly as it was.
   */
  private async assertGate(token: string, sessionSid: string | null): Promise<void> {
    const gate = currentGateContext();
    if (!gate || gate.browserSessionToken === null || gate.browserSessionToken !== token) return;

    const outcome = gateOutcome(gate.cookies, sessionSid);
    if (outcome.kind === "pass") {
      if (outcome.recheckSuppressed) gate.onRecheckSuppressed?.();
      return;
    }

    if (outcome.kind === "changed") {
      // The browser holds another Akun SQ session now. This row is of no use to anyone again.
      await this.revokeAndAudit(
        "s.token_hash = $1",
        [hashSessionToken(token)],
        "auth.gate.session_revoked",
        { ipAddress: gate.ipAddress, userAgent: gate.userAgent },
      );
      throw new AuthError(
        401,
        GATE_CHANGED_CODE,
        "Akun SQ di peramban ini sudah berganti, sehingga sesi HCIS ini berakhir.",
      );
    }

    // Nothing to compare yet: a session from before this release, or a browser that lost the
    // shared cookie. The row is left alone; one silent check settles it.
    throw new AuthError(
      401,
      GATE_NEEDS_CHECK_CODE,
      "Sesi HCIS perlu dicocokkan dengan Akun SQ di peramban ini.",
    );
  }

  /**
   * SQ-GATE §4.2.4 and §4.2.5: the session this browser already held ends at every successful
   * callback, whoever it belonged to, and its account identity is returned so the callback can
   * tell whether the account actually changed (§5, the one-time notice). Returns null only when
   * the token names no session row at all.
   *
   * **The row is matched without a "still alive" filter, deliberately.** On the ordinary path the
   * gate check has already revoked this very row moments earlier — `GERBANG_BERUBAH` revokes, then
   * sends the browser to the start route, and the callback arrives here afterwards. A filter on
   * `revoked_at IS NULL AND expires_at > now()` would find nothing on exactly the journey §5
   * exists for, and the person would silently become somebody else with no word of explanation.
   * `revoked_at` keeps its first value, so the audit trail still says when the session really
   * ended; only issuer and subject are read — never a name, an e-mail or a token.
   */
  async revokePreviousBrowserSession(
    token: string,
    context: RequestContext,
  ): Promise<{ issuer: string | null; subject: string | null } | null> {
    const result = await this.pool.query<{
      accountId: string;
      email: string;
      issuer: string | null;
      subject: string | null;
    }>(
      `
        UPDATE auth_sessions s
        SET revoked_at = COALESCE(s.revoked_at, now()),
          oidc_id_token_ciphertext = NULL, oidc_id_token_iv = NULL, oidc_id_token_tag = NULL
        FROM accounts a
        WHERE s.account_id = a.id
          AND s.token_hash = $1
        RETURNING a.id AS "accountId", a.email,
          a.identity_issuer AS "issuer", a.identity_subject AS "subject"
      `,
      [hashSessionToken(token)],
    );
    const row = result.rows[0];
    if (!row) return null;
    await this.audit("auth.session.replaced_by_gate", context, row.accountId, row.email);
    return { issuer: row.issuer, subject: row.subject };
  }

  /**
   * SQ-GATE / app-shell rule: who this browser is signed in as, for the refusal screen. Display
   * name and Akun SQ username only — never NIP or NIK, which the refusal screen must not show.
   */
  async getSessionIdentity(
    token: string | null,
  ): Promise<{ displayName: string; username: string | null; directoryName: string | null } | null> {
    if (!token) return null;
    const result = await this.pool.query<{ fullName: string | null; email: string; username: string | null }>(
      `
        SELECT e.full_name AS "fullName", a.email, s.oidc_username AS "username"
        FROM auth_sessions s
        JOIN accounts a ON a.id = s.account_id
        LEFT JOIN employees e ON e.id = a.employee_id
        WHERE s.token_hash = $1
          AND s.revoked_at IS NULL
          AND s.expires_at > now()
          AND a.status = 'active'
        LIMIT 1
      `,
      [hashSessionToken(token)],
    );
    const row = result.rows[0];
    if (!row) return null;
    // Two different names, because two screens are allowed two different things.
    //
    // `displayName` is for the refusal screen, which exists to tell somebody which account is
    // being refused: the app-shell rule lets it carry the username beside the name, and an
    // account with no employee record (a board member, a super admin) still has to be named
    // somehow, so the local part of the e-mail is the least revealing fallback left.
    //
    // `directoryName` is the employee's own name and nothing derived from anything else. It is
    // null when there is none, because SQ-GATE §5 forbids the one-time notice from showing a
    // username, an e-mail, a NIP or a NIK — so the notice would rather say nothing than
    // substitute one of those.
    const directoryName = row.fullName?.trim() || null;
    return {
      displayName: directoryName ?? (row.email.split("@")[0] || "Pengguna HCIS"),
      username: row.username,
      directoryName,
    };
  }

  /**
   * Ends a session, and returns the ID token it was created with, if it kept one. MOBILE-002 M-08:
   * a session with no browser behind it stores that token here, because RP-initiated logout needs
   * it and there is no cookie to carry it back.
   */
  async logout(token: string | null, context: RequestContext): Promise<string | null> {
    if (!token) return null;

    const result = await this.pool.query<{
      accountId: string;
      email: string;
      ciphertext: string | null;
      iv: string | null;
      tag: string | null;
    }>(
      `
        UPDATE auth_sessions s
        SET revoked_at = now()
        FROM accounts a
        WHERE s.token_hash = $1
          AND s.account_id = a.id
          AND s.revoked_at IS NULL
        RETURNING a.id AS "accountId", a.email,
          s.oidc_id_token_ciphertext AS "ciphertext",
          s.oidc_id_token_iv AS "iv",
          s.oidc_id_token_tag AS "tag"
      `,
      [hashSessionToken(token)],
    );

    const row = result.rows[0];
    if (!row) return null;
    await this.audit("auth.logout", context, row.accountId, row.email);
    if (!row.ciphertext || !row.iv || !row.tag) return null;

    // Spent: the hint is worth nothing once the session is revoked, so it does not sit in the
    // table — and in every backup of it — for the rest of the row's life. A separate statement,
    // because UPDATE ... RETURNING hands back the new values, not the ones being replaced, and
    // PostgreSQL 16 has no way to ask for the old ones.
    try {
      await this.pool.query(
        `
          UPDATE auth_sessions
          SET oidc_id_token_ciphertext = NULL, oidc_id_token_iv = NULL, oidc_id_token_tag = NULL
          WHERE token_hash = $1
        `,
        [hashSessionToken(token)],
      );
    } catch {
      // Best effort, and deliberately silent. The session is already revoked; throwing here would
      // answer the sign-out with a 500, so the caller never receives the logout URL and the Akun
      // SQ session lives on — the very failure this hint exists to prevent. A hint left behind is
      // dead data; a sign-out that half happened is not.
    }

    try {
      return decryptSecret(
        { ciphertext: row.ciphertext, iv: row.iv, tag: row.tag },
        this.encryptionKey,
      );
    } catch {
      // A key rotation leaves the old hint unreadable. The session is revoked either way; losing
      // the hint only means Akun SQ is asked to end its own session without one.
      return null;
    }
  }

  /**
   * AUTH-016: Akun SQ ended one of its sessions, so every HCIS session that came from it ends too.
   * Only an exact `sid` matches: the same person's sessions on other devices, and sessions older
   * than the column, are left alone. Repeating the call changes nothing.
   */
  async endSessionsOfOidcSid(sid: string, context: RequestContext): Promise<number> {
    return this.revokeAndAudit("s.oidc_sid = $1", [sid], "auth.backchannel_logout", context);
  }

  /** `condition` is always one of the literals written above, never anything from a request. */
  private async revokeAndAudit(
    condition: string,
    params: string[],
    eventType: string,
    context: RequestContext,
  ): Promise<number> {
    const result = await this.pool.query<{ accountId: string; email: string }>(
      `
        UPDATE auth_sessions s
        SET revoked_at = now(),
          oidc_id_token_ciphertext = NULL, oidc_id_token_iv = NULL, oidc_id_token_tag = NULL
        FROM accounts a
        WHERE s.account_id = a.id
          AND s.revoked_at IS NULL
          AND s.expires_at > now()
          AND ${condition}
        RETURNING a.id AS "accountId", a.email
      `,
      params,
    );
    for (const row of result.rows) await this.audit(eventType, context, row.accountId, row.email);
    return result.rows.length;
  }

  /**
   * MOBILE-002 M-08: keeps the ID token of a session that has no browser to hold it, encrypted
   * like the MFA secret. What this buys is narrow and worth stating exactly: the token is not
   * stored on the device BETWEEN sign-in and sign-out. It does reach the app at sign-out, inside
   * the logout URL, exactly as it reaches a browser.
   */
  async rememberOidcIdToken(token: string, idToken: string): Promise<void> {
    const encrypted = encryptSecret(idToken, this.encryptionKey);
    await this.pool.query(
      `
        UPDATE auth_sessions
        SET oidc_id_token_ciphertext = $2, oidc_id_token_iv = $3, oidc_id_token_tag = $4
        WHERE token_hash = $1
          AND revoked_at IS NULL
      `,
      [hashSessionToken(token), encrypted.ciphertext, encrypted.iv, encrypted.tag],
    );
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
    oidcSid: string | null = null,
    oidcUsername: string | null = null,
  ): Promise<{ session: AuthSessionResult; setCookie: string; token: string }> {
    const { token, hash } = generateSessionToken();
    const sessionId = randomUUID();
    const expiresAt = new Date(Date.now() + this.sessionTtlSeconds * 1000);

    await this.pool.query(
      `
        INSERT INTO auth_sessions (
          id, account_id, token_hash, expires_at, ip_address, user_agent, oidc_sid, oidc_username
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      `,
      [sessionId, account.id, hash, expiresAt, context.ipAddress, context.userAgent, oidcSid, oidcUsername],
    );

    await this.audit(auditEvent, context, account.id, account.email);

    return {
      session: {
        principal: this.toPrincipal(account),
        expiresAt: expiresAt.toISOString(),
      },
      setCookie: this.buildSessionCookie(token),
      // MOBILE-002: the mobile handoff needs the token itself; every other caller sends the cookie.
      token,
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

  /**
   * SQ-GATE §3 `<prefix>_idt`: no Max-Age, so it lives and dies with the browser session like the
   * session cookie it belongs to. HCIS keeps the name it has always had.
   */
  buildOidcIdTokenCookie(idToken: string): string {
    const secure = this.secureCookies ? "; Secure" : "";
    return `${oidcIdTokenCookieName(this.secureCookies)}=${idToken}; Path=/; HttpOnly; SameSite=Lax${secure}`;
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

  /**
   * MOBILE-002: marks a sign-in that the native app started, so the callback hands back a one-time
   * code instead of a session cookie. Bound to the state hash exactly like the SEC-05 cookie, so it
   * cannot leak from one sign-in into another.
   */
  buildMobileFlowCookie(stateHash: string, challenge: string, maxAgeSeconds: number): string {
    const secure = this.secureCookies ? "; Secure" : "";
    return `${mobileFlowCookieName(stateHash, this.secureCookies)}=${challenge}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
  }

  clearMobileFlowCookie(stateHash: string): string {
    const secure = this.secureCookies ? "; Secure" : "";
    return `${mobileFlowCookieName(stateHash, this.secureCookies)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
  }

  /**
   * The app's PKCE challenge, parked in the marker cookie so the callback needs no server state.
   * A challenge is public in OAuth — it is the digest, never the verifier — so the cookie gives
   * away nothing. Returns the raw value, cookie present but malformed included, so the callback
   * can clear whatever is there.
   */
  readMobileFlowCookie(cookieHeader: string | undefined, stateHash: string): string | null {
    return readCookie(cookieHeader, mobileFlowCookieName(stateHash, this.secureCookies)) ?? null;
  }

  clearOidcIdTokenCookie(): string {
    const secure = this.secureCookies ? "; Secure" : "";
    return `${oidcIdTokenCookieName(this.secureCookies)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
  }

  /**
   * SQ-GATE §3: a browser-session cookie, with no Max-Age, exactly like the Keycloak identity
   * cookie. Closing the browser drops both together, so the pair can no longer fall out of step —
   * which is how one browser came to hold two live accounts on 18 December 2026. The server-side
   * idle and maximum lifetimes are unchanged: `expires_at` still rules.
   */
  private buildSessionCookie(token: string): string {
    const secure = this.secureCookies ? "; Secure" : "";
    return `${sessionCookieName(this.secureCookies)}=${token}; Path=/; HttpOnly; SameSite=Lax${secure}`;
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
    const key = trimCookieText(chunk.slice(0, separator));
    if (key !== name) continue;
    return trimCookieText(chunk.slice(separator + 1)) || null;
  }

  return null;
}
