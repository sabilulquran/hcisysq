import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";

/**
 * SQ-GATE — satu peramban, satu akun (SQ Hub HUB-IMPL-025, ADR-0019 rev 3).
 *
 * The account Akun SQ holds in a browser is the only truth. A browser holds one account, so an
 * HCIS session that was born from another Akun SQ session must not be usable any more. The marker
 * below is what makes that checkable without naming anybody: it is a digest of the `sid` claim,
 * the identifier of the Akun SQ session, which is random and changes with every new SSO session.
 * It says nothing about who is signed in, and it changes when the same person signs in again.
 */

/** Shared across every SQ Suite application on the registrable domain. */
export const GATE_COOKIE_NAME = "sq_gerbang";
/** HCIS cookie prefix of HUB-IMPL-025 §7. */
export const GATE_RECHECK_COOKIE_NAME = "hcis_gerbang_cek";
export const ACCOUNT_NOTICE_COOKIE_NAME = "hcis_kabar_akun";
/** §4.3 loop guard: one silent check calms the browser for this long. */
export const GATE_RECHECK_MAX_AGE_SECONDS = 120;
export const ACCOUNT_NOTICE_MAX_AGE_SECONDS = 60;
/** The cookie is shared, so it is pinned to the registrable domain in production. */
export const GATE_COOKIE_DOMAIN = "sabilulquran.or.id";

/** HUB-IMPL-025 §3. The test vectors in that section are reproduced in auth-gate.test.ts. */
export function gateMarker(sid: string): string {
  return createHash("sha256").update(`sq-gerbang/v1\n${sid}`, "utf8").digest("base64url").slice(0, 16);
}

export type GateOutcome =
  /** The marker matches, or the loop guard is in force: the session is used as usual. */
  | { kind: "pass"; recheckSuppressed: boolean }
  /** `sq_gerbang` names another Akun SQ session: the HCIS session is revoked. */
  | { kind: "changed" }
  /** No marker to compare: the browser is sent through one silent check. The session survives. */
  | { kind: "needs_check" };

export interface GateCookies {
  /** Value of `sq_gerbang`, or null when the browser sent none. */
  gate: string | null;
  /** Whether `hcis_gerbang_cek` is present. */
  recheck: boolean;
}

/**
 * HUB-IMPL-025 §4.3, in the order the table has to be read: a matching marker passes, and only
 * then does the loop guard decide, because without it a forged `sq_gerbang` from a sibling
 * subdomain would bounce the browser between HCIS and Akun SQ forever.
 */
export function gateOutcome(cookies: GateCookies, sessionSid: string | null): GateOutcome {
  if (cookies.gate && sessionSid && cookies.gate === gateMarker(sessionSid)) {
    return { kind: "pass", recheckSuppressed: false };
  }
  if (cookies.recheck) return { kind: "pass", recheckSuppressed: true };
  if (cookies.gate && sessionSid) return { kind: "changed" };
  return { kind: "needs_check" };
}

export const GATE_CHANGED_CODE = "GERBANG_BERUBAH";
export const GATE_NEEDS_CHECK_CODE = "GERBANG_PERLU_DIPERIKSA";

/**
 * What a request carries into the gate check. One of these is bound to every HTTP request, before
 * the bearer-session hook rewrites the cookie header, so `browserSessionToken` is the token a real
 * browser sent in `hcis_session` and nothing else. A session resolved from any other credential —
 * the native app's bearer token (MOBILE-001/002), a device, a background job — is never matched
 * against a browser marker, because there is no browser behind it to hold one.
 */
export interface GateRequestContext {
  cookies: GateCookies;
  browserSessionToken: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  onRecheckSuppressed?: (() => void) | undefined;
}

const storage = new AsyncLocalStorage<GateRequestContext>();

/** Runs `run` with this request's gate context; everything it awaits sees the same context. */
export function withGateContext<T>(context: GateRequestContext, run: () => T): T {
  return storage.run(context, run);
}

export function currentGateContext(): GateRequestContext | undefined {
  return storage.getStore();
}

export function readGateCookies(cookieHeader: string | undefined, readCookie: (header: string | undefined, name: string) => string | null): GateCookies {
  return {
    gate: readCookie(cookieHeader, GATE_COOKIE_NAME),
    recheck: readCookie(cookieHeader, GATE_RECHECK_COOKIE_NAME) !== null,
  };
}

/**
 * The four cookies of HUB-IMPL-025 §3. `secure` is the same flag the session cookie uses, so a
 * development host gets neither `Secure` nor `Domain` and `sq_gerbang` becomes an ordinary
 * host cookie.
 */
export class GateCookieWriter {
  constructor(private readonly secure: boolean) {}

  private suffix(domain = false): string {
    if (!this.secure) return "";
    return `${domain ? `; Domain=${GATE_COOKIE_DOMAIN}` : ""}; Secure`;
  }

  /** Shared, no Max-Age: it dies with the browser session, like the Keycloak identity cookie. */
  gate(marker: string): string {
    return `${GATE_COOKIE_NAME}=${marker}; Path=/; HttpOnly; SameSite=Lax${this.suffix(true)}`;
  }

  clearGate(): string {
    return `${GATE_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${this.suffix(true)}`;
  }

  recheck(): string {
    return `${GATE_RECHECK_COOKIE_NAME}=1; Path=/; HttpOnly; SameSite=Lax; Max-Age=${GATE_RECHECK_MAX_AGE_SECONDS}${this.suffix()}`;
  }

  /** Read by the page, so not HttpOnly. It carries `1` and never a name. */
  accountNotice(): string {
    return `${ACCOUNT_NOTICE_COOKIE_NAME}=1; Path=/; SameSite=Lax; Max-Age=${ACCOUNT_NOTICE_MAX_AGE_SECONDS}${this.suffix()}`;
  }
}
