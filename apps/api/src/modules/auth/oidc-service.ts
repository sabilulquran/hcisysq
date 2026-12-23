import { createHash, randomUUID } from "node:crypto";

import type { Pool } from "pg";

import { activateInvitedAccountOnSignIn, INVITATION_VALID_DAYS } from "./activation-invitation.js";
import { ApplicationAccessError, SqHubApplicationAccessClient } from "./application-access.js";
import { gateMarker } from "./gate.js";
import { OidcProvider, type OidcIdentity } from "./oidc-provider.js";
import { safeReturnTo } from "./return-to.js";
import {
  AuthError,
  AuthService,
  type AccountStatus,
  type AuthSessionResult,
  type PrincipalType,
  type RequestContext,
} from "./service.js";

export const TRANSACTION_TTL_MINUTES = 10;

/** AUTH-012 Rev 2: the audit `reason_code` of `auth.oidc.callback.invalid`. */
export type OidcCallbackRefusal =
  | "MISSING_STATE"
  | "UNBOUND_BROWSER"
  | "TRANSACTION_NOT_FOUND"
  | "PROVIDER_REJECTED"
  /** SQ-GATE §4.2.2: the ID token carried no `sid`. */
  | "SID_MISSING";

interface OidcTransactionRow {
  codeVerifier: string;
  nonce: string;
  returnTo: string | null;
  /** SQ-GATE §4.1: this request went out with `prompt=none`. */
  silent: boolean;
}

/**
 * SQ-GATE §4.2.3: the silent check found no Akun SQ session. Nobody is signed in to this browser
 * any more, so the local session is revoked and the browser goes to the ordinary start route.
 * It is not a failure and never reaches a screen.
 */
export class OidcSilentLoginRequired extends Error {
  constructor(readonly returnTo: string | null) {
    super("the silent gate check found no Akun SQ session");
    this.name = "OidcSilentLoginRequired";
  }
}

/** Akun SQ's answers to `prompt=none` that mean "there is no session here", not "this failed". */
const SILENT_NO_SESSION_ERRORS = new Set(["login_required", "interaction_required"]);

interface MappedAccountRow {
  id: string;
  email: string;
  principalType: PrincipalType;
  status: AccountStatus;
}

export class OidcLoginService {
  constructor(
    private readonly pool: Pool,
    private readonly provider: OidcProvider,
    private readonly applicationAccess: SqHubApplicationAccessClient,
    private readonly auth: AuthService,
  ) {}

  /**
   * `returnTo` is validated again here; an unsafe value is dropped, not stored.
   * SQ-GATE §4.1: `silent` sends `prompt=none` and marks the transaction, so the callback can
   * tell a gate check that found nobody from a sign-in that failed.
   */
  async begin(returnTo?: string | null, options: { silent?: boolean } = {}): Promise<{ url: URL; stateHash: string }> {
    const silent = options.silent === true;
    const { url, transaction } = await this.provider.createAuthorizationRequest({ silent });
    const stateHash = this.hashState(transaction.state);

    await this.pool.query("DELETE FROM auth_oidc_transactions WHERE expires_at <= now()");
    await this.pool.query(
      `
        INSERT INTO auth_oidc_transactions (
          state_hash, code_verifier, nonce, return_to, expires_at, silent
        ) VALUES ($1, $2, $3, $4, now() + ($5 * interval '1 minute'), $6)
      `,
      [
        stateHash,
        transaction.codeVerifier,
        transaction.nonce,
        safeReturnTo(returnTo),
        TRANSACTION_TTL_MINUTES,
        silent,
      ],
    );

    return { url, stateHash };
  }

  /**
   * SEC-05: `isBoundToBrowser` must confirm that this browser started the login for this state
   * (a per-state cookie set by /auth/oidc/start); otherwise a victim could be signed in to an
   * attacker's account through a crafted callback link.
   */
  async complete(
    callbackUrl: URL,
    context: RequestContext,
    isBoundToBrowser: (stateHash: string) => boolean,
    // MOBILE-002: the app's sign-in is audited under its own event, so a session handed to the
    // app can be told from one a browser kept.
    auditEvent = "auth.oidc.login.succeeded",
    // AUTH-016: the HCIS session this browser already holds, if any.
    previousToken: string | null = null,
  ): Promise<{
    session: AuthSessionResult;
    setCookie: string;
    token: string;
    idToken: string | null;
    returnTo: string | null;
    /** SQ-GATE §4.2.5: the browser's previous session belonged to another account. */
    accountChanged: boolean;
    /** SQ-GATE §4.2.5: the marker to write into `sq_gerbang`. */
    gateMarker: string;
  }> {
    const state = callbackUrl.searchParams.get("state");
    if (!state) {
      await this.audit("auth.oidc.callback.invalid", context, null, null, "MISSING_STATE");
      throw new AuthError(401, "OIDC_CALLBACK_INVALID", "Respons Akun SQ tidak valid.");
    }

    if (!isBoundToBrowser(this.hashState(state))) {
      // The transaction is left to expire so the browser that started it can still finish.
      await this.audit("auth.oidc.callback.invalid", context, null, null, "UNBOUND_BROWSER");
      throw new AuthError(401, "OIDC_CALLBACK_UNBOUND", "Login Akun SQ harus diselesaikan di browser yang memulainya.");
    }

    const transaction = await this.consumeTransaction(state);
    if (!transaction) {
      // Expired (older than TRANSACTION_TTL_MINUTES), already used, or purged by a later start.
      // The usual cause is an Akun SQ sign-in page left open longer than the transaction lives.
      await this.audit("auth.oidc.callback.invalid", context, null, null, "TRANSACTION_NOT_FOUND");
      throw new AuthError(
        401,
        "OIDC_CALLBACK_INVALID",
        "Respons Akun SQ tidak valid atau sudah digunakan.",
      );
    }

    // SQ-GATE §4.2.3: `prompt=none` with no Akun SQ session behind the browser. Nobody is signed
    // in here any more, which is an answer, not a failure: the caller revokes the local session
    // and starts an ordinary sign-in. Checked before the code exchange, which has nothing to work
    // with anyway.
    const providerError = callbackUrl.searchParams.get("error");
    if (transaction.silent && providerError && SILENT_NO_SESSION_ERRORS.has(providerError)) {
      throw new OidcSilentLoginRequired(safeReturnTo(transaction.returnTo));
    }

    let identity: OidcIdentity;
    try {
      identity = await this.provider.completeAuthorization(callbackUrl, {
        state,
        codeVerifier: transaction.codeVerifier,
        nonce: transaction.nonce,
      });
    } catch {
      await this.audit("auth.oidc.callback.invalid", context, null, null, "PROVIDER_REJECTED");
      throw new AuthError(
        401,
        "OIDC_CALLBACK_INVALID",
        "Respons Akun SQ tidak dapat diverifikasi.",
      );
    }

    // SQ-GATE §4.2.2: without `sid` there is no Akun SQ session to bind this session to, and the
    // one-browser-one-account rule cannot be enforced at all. No session is created.
    // `backchannel.logout.session.required=true` makes Keycloak always send it.
    if (!identity.sid) {
      await this.audit("auth.oidc.callback.invalid", context, null, null, "SID_MISSING");
      throw new AuthError(
        401,
        "OIDC_SID_MISSING",
        "Respons Akun SQ tidak menyertakan sesi, sehingga masuk tidak dapat dilanjutkan.",
      );
    }

    // SQ-GATE §4.2.4: the session this browser already holds ends now, whoever it belonged to —
    // before any check below can refuse the newcomer and send them back to a page that would open
    // somebody else's account. `previous` also says whether the account really changed, which is
    // what decides the one-time notice.
    const previous = previousToken
      ? await this.auth.revokePreviousBrowserSession(previousToken, context)
      : null;
    const accountChanged = previous !== null
      && (previous.issuer !== identity.issuer || previous.subject !== identity.subject);

    const account = await this.findMappedAccount(identity);
    if (!account) {
      await this.audit("auth.oidc.mapping.missing", context, null, null);
      throw new AuthError(
        403,
        "OIDC_ACCOUNT_NOT_MAPPED",
        "Identitas SQ belum dipetakan ke akun HCIS.",
      );
    }
    // AUTH-002-INVITE §5: an `invited` account with an open activation invitation for this exact
    // identity is activated below, after SQ Hub allows HCIS access; any other non-active state stops here.
    const activatesByInvitation = account.status === "invited"
      && await this.hasOpenInvitation(account.id, identity);
    if (account.status !== "active" && !activatesByInvitation) {
      await this.audit("auth.oidc.account.inactive", context, account.id, account.email);
      throw new AuthError(403, "ACCOUNT_INACTIVE", "Akun HCIS tidak aktif.");
    }

    let allowed: boolean;
    try {
      allowed = await this.applicationAccess.isAllowed(identity);
    } catch (error) {
      if (!(error instanceof ApplicationAccessError)) throw error;
      await this.audit(
        "auth.oidc.application_access.unavailable",
        context,
        account.id,
        account.email,
      );
      throw new AuthError(
        503,
        "APPLICATION_ACCESS_UNAVAILABLE",
        "Akses HCIS belum dapat diverifikasi. Coba lagi.",
      );
    }

    if (!allowed) {
      await this.audit(
        "auth.oidc.application_access.denied",
        context,
        account.id,
        account.email,
      );
      throw new AuthError(403, "HCIS_ACCESS_DENIED", "Akses ke HCIS tidak diberikan.");
    }

    if (activatesByInvitation) {
      const activated = await activateInvitedAccountOnSignIn(this.pool, {
        accountId: account.id,
        issuer: identity.issuer,
        subject: identity.subject,
        ipAddress: context.ipAddress,
        userAgent: context.userAgent,
      });
      if (!activated) {
        await this.audit("auth.oidc.account.inactive", context, account.id, account.email);
        throw new AuthError(403, "ACCOUNT_INACTIVE", "Akun HCIS tidak aktif.");
      }
    }

    const result = await this.auth.createSessionForAccountId(
      account.id,
      context,
      auditEvent,
      identity.sid,
      identity.username ?? null,
    );
    return {
      ...result,
      idToken: identity.idToken ?? null,
      // Taken from the server-side transaction only, never from the callback query.
      returnTo: safeReturnTo(transaction.returnTo),
      accountChanged,
      gateMarker: gateMarker(identity.sid),
    };
  }

  buildLogoutUrl(idTokenHint?: string | null): Promise<URL> {
    return this.provider.buildLogoutUrl(idTokenHint);
  }

  private async consumeTransaction(state: string): Promise<OidcTransactionRow | null> {
    const result = await this.pool.query<OidcTransactionRow>(
      `
        DELETE FROM auth_oidc_transactions
        WHERE state_hash = $1
          AND expires_at > now()
        RETURNING code_verifier AS "codeVerifier", nonce, return_to AS "returnTo", silent
      `,
      [this.hashState(state)],
    );
    return result.rows[0] ?? null;
  }

  private async findMappedAccount(identity: OidcIdentity): Promise<MappedAccountRow | null> {
    const result = await this.pool.query<MappedAccountRow>(
      `
        SELECT id, email, principal_type AS "principalType", status
        FROM accounts
        WHERE identity_issuer = $1
          AND identity_subject = $2
        LIMIT 2
      `,
      [identity.issuer, identity.subject],
    );

    if (result.rows.length !== 1) return null;
    return result.rows[0] ?? null;
  }

  private async hasOpenInvitation(accountId: string, identity: OidcIdentity): Promise<boolean> {
    const result = await this.pool.query(
      `SELECT 1 FROM account_activation_invitations
        WHERE account_id = $1 AND identity_issuer = $2 AND identity_subject = $3
          AND state = 'issued' AND completed_at IS NULL AND revoked_at IS NULL
          AND created_at > now() - make_interval(days => $4)
        LIMIT 1`,
      [accountId, identity.issuer, identity.subject, INVITATION_VALID_DAYS],
    );
    return (result.rowCount ?? 0) > 0;
  }

  hashState(state: string): string {
    return createHash("sha256").update(state, "utf8").digest("hex");
  }

  /**
   * `reasonCode` says which check refused a callback (AUTH-012 Rev 2). It is a fixed upper-case
   * code (migration 0059 enforces the format), never a state, code, token, claim, or free text.
   */
  private async audit(
    eventType: string,
    context: RequestContext,
    accountId: string | null,
    email: string | null,
    reasonCode: OidcCallbackRefusal | null = null,
  ): Promise<void> {
    await this.pool.query(
      `
        INSERT INTO auth_audit_events (
          id, account_id, event_type, email, ip_address, user_agent, reason_code
        ) VALUES ($1, $2, $3, $4, $5, $6, $7)
      `,
      [randomUUID(), accountId, eventType, email, context.ipAddress, context.userAgent, reasonCode],
    );
  }
}
