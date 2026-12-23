import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";

import { trimCookieText } from "./cookie-text.js";

/**
 * SQ-GATE — satu peramban, satu akun (SQ Hub HUB-IMPL-025, ADR-0019 rev 3).
 *
 * The account Akun SQ holds in a browser is the only truth. A browser holds one account, so an
 * HCIS session that was born from another Akun SQ session must not be usable any more. The marker
 * below is what makes that checkable without naming anybody: it is a digest of the `sid` claim,
 * the identifier of the Akun SQ session, which is random and changes with every new SSO session.
 * It says nothing about who is signed in, and it changes when the same person signs in again.
 */

/**
 * Shared across every SQ Suite application on the registrable domain.
 *
 * The name is configurable (`HCIS_GATE_COOKIE_NAME`) because the marker is shared by **domain**,
 * not by deployment: HCIS staging lives on `hcis-staging.sabilulquran.or.id` with its own realm, so
 * a browser holding staging and production at once would see two unrelated SSO sessions writing
 * the same parent-domain cookie, and the two would revoke each other without end. Every
 * application of one environment must use the same name; two environments that share a parent
 * domain must use different ones (HUB-IMPL-025 §3).
 */
export const DEFAULT_GATE_COOKIE_NAME = "sq_gerbang";

/**
 * §3: a configured marker-cookie name is checked before anything is written with it.
 *
 * `__Host-` and `__Secure-` are refused outright. `__Host-` forbids a `Domain` attribute by
 * definition, and the marker is pinned to the parent domain on purpose — a browser does not
 * complain about the contradiction, it drops the cookie in silence, which in this design reads as
 * "no gate at all" on every single request, for ever. A boot failure is the smaller harm.
 */
export function assertGateCookieName(name: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(name)) {
    throw new Error("Nama cookie penanda gerbang hanya boleh huruf, angka, garis bawah, dan tanda hubung.");
  }
  if (name.startsWith("__Host-") || name.startsWith("__Secure-")) {
    throw new Error("Nama cookie penanda gerbang tidak boleh memakai awalan __Host- atau __Secure-.");
  }
  return name;
}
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
  /**
   * EVERY `sq_gerbang` value the browser sent, in header order, not merely the first.
   *
   * A cookie reader that stops at the first match can be beaten: any sibling subdomain may set
   * `sq_gerbang=rubbish; Domain=sabilulquran.or.id; Path=/api`, and the browser sends a more
   * specific path first. HCIS can never overwrite that cookie — a `Path=/` cookie of the same
   * name is a different cookie — so every member of staff would be dragged through a full OIDC
   * round trip every 120 seconds, for ever. The real marker is in the list too; finding it is
   * enough, and that is all the gate asks.
   */
  gate: string[];
  /**
   * EVERY witness the browser sent under the loop-guard cookie name: the gate as it looked when
   * an OIDC round trip left for Keycloak. Empty when no guard is in force.
   *
   * Read as a list for the same reason `gate` is. The guard cookie is a host cookie, but a
   * sibling subdomain may still set one for `Domain=sabilulquran.or.id; Path=/api/...`, and the
   * browser sends the deeper path first; a reader that stopped at the first value would let a
   * neighbour hide the real guard and send every member of staff round Akun SQ every 120 seconds.
   *
   * TODO (HUB-IMPL-025 §4.3): reading every value does NOT close this on its own. `sq_gerbang` is
   * a parent-domain cookie, so a neighbouring subdomain server sees it, can compute the witness
   * itself and plant a guard that matches. The close is a `__Host-` prefix on the pause cookie,
   * which is being raised as a cross-application change to the specification; it is deliberately
   * not done here, because the four applications must move together or not at all.
   */
  recheckOf: string[];
}

/**
 * §4.3: what the loop guard remembers — the gate exactly as it looked when an OIDC round trip
 * left for Keycloak. A digest rather than the values themselves, for two reasons. The browser can
 * send `sq_gerbang` more than once, since a sibling subdomain may plant one at another `Path`, so
 * what has to be compared is the whole set, order-independent: the browser's send order is not
 * ours to rely on, and a reordering must not look like a gate that moved. And a digest is a fixed
 * 16 characters, so a subdomain that plants a hundred markers cannot grow this cookie until the
 * request header is refused.
 *
 * Same formula as SQ Hub's `gateWitness`, so the seven applications stay readable side by side.
 */
export function encodeGateSnapshot(markers: readonly string[]): string {
  const distinct = [...new Set(markers)].sort();
  return createHash("sha256")
    .update(`sq-gerbang-cek/v1\n${distinct.join("\n")}`, "utf8")
    .digest("base64url")
    .slice(0, 16);
}

/**
 * HUB-IMPL-025 §4.3.
 *
 * Read the order carefully — it is the whole security property of this function.
 *
 * 1. A session that cannot be shown to belong to this gate is never used, not even inside the
 *    guard window. That is a session with no `oidc_sid`: one from before this release, or one
 *    the gate simply cannot speak about. It cannot loop, because a single silent check always
 *    replaces it with a session that does carry a `sid`.
 * 2. A matching marker passes.
 * 3. Only then does the loop guard get a say, and only while the gate has not moved: the guard
 *    cookie records the `sq_gerbang` seen when the round trip began, and it is honoured only if
 *    `sq_gerbang` is still exactly that. A forged constant marker therefore stays suppressed —
 *    which is why the guard exists — while a gate that has genuinely moved to another account
 *    is revoked at once, with no 120-second window in which the old account is still served.
 *
 * The window was the bug the owner reported: sign in at 10:00:00, somebody else signs in
 * elsewhere at 10:00:40, and until 10:02:00 the still-open tab answered as the first account.
 */
export function gateOutcome(cookies: GateCookies, sessionSid: string | null): GateOutcome {
  if (!sessionSid) return { kind: "needs_check" };

  const marker = gateMarker(sessionSid);
  if (cookies.gate.includes(marker)) return { kind: "pass", recheckSuppressed: false };

  const witness = encodeGateSnapshot(cookies.gate);
  if (cookies.recheckOf.includes(witness)) return { kind: "pass", recheckSuppressed: true };

  if (cookies.gate.length > 0) return { kind: "changed" };
  return { kind: "needs_check" };
}

export const GATE_CHANGED_CODE = "GERBANG_BERUBAH";
export const GATE_NEEDS_CHECK_CODE = "GERBANG_PERLU_DIPERIKSA";

/**
 * What a request carries into the gate check. One of these is bound to every HTTP request, before
 * the bearer-session hook rewrites the cookie header, so `browserSessionToken` is the token a real
 * browser sent in its session cookie and nothing else. A session resolved from any other credential —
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

/** Every value the header carries under `name`, in the order the browser sent them. */
export function readCookieValues(cookieHeader: string | undefined, name: string): string[] {
  if (!cookieHeader) return [];
  const values: string[] = [];
  for (const chunk of cookieHeader.split(";")) {
    const separator = chunk.indexOf("=");
    if (separator < 0) continue;
    if (trimCookieText(chunk.slice(0, separator)) !== name) continue;
    const value = trimCookieText(chunk.slice(separator + 1));
    if (value) values.push(value);
  }
  return values;
}

export function readGateCookies(cookieHeader: string | undefined, gateCookieName: string): GateCookies {
  return {
    gate: readCookieValues(cookieHeader, gateCookieName),
    recheckOf: readCookieValues(cookieHeader, GATE_RECHECK_COOKIE_NAME),
  };
}

/**
 * The four cookies of HUB-IMPL-025 §3. `secure` is the same flag the session cookie uses, so a
 * development host gets neither `Secure` nor `Domain` and `sq_gerbang` becomes an ordinary
 * host cookie.
 */
export class GateCookieWriter {
  private readonly gateCookieName: string;

  constructor(
    private readonly secure: boolean,
    gateCookieName: string = DEFAULT_GATE_COOKIE_NAME,
  ) {
    this.gateCookieName = assertGateCookieName(gateCookieName);
  }

  /** The configured marker-cookie name, so a caller reads back exactly what this will write. */
  get markerCookieName(): string {
    return this.gateCookieName;
  }

  private suffix(domain = false): string {
    if (!this.secure) return "";
    return `${domain ? `; Domain=${GATE_COOKIE_DOMAIN}` : ""}; Secure`;
  }

  /** Shared, no Max-Age: it dies with the browser session, like the Keycloak identity cookie. */
  gate(marker: string): string {
    return `${this.gateCookieName}=${marker}; Path=/; HttpOnly; SameSite=Lax${this.suffix(true)}`;
  }

  clearGate(): string {
    return `${this.gateCookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${this.suffix(true)}`;
  }

  /**
   * The loop guard, bound to what it saw. It carries the `sq_gerbang` of the moment the round
   * trip began, never a bare `1`: a guard that stands for "a check ran recently" would keep
   * serving the old account for two minutes after the gate had already moved on.
   */
  recheck(seen: string[]): string {
    return `${GATE_RECHECK_COOKIE_NAME}=${encodeGateSnapshot(seen)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${GATE_RECHECK_MAX_AGE_SECONDS}${this.suffix()}`;
  }

  /** Read by the page, so not HttpOnly. It carries `1` and never a name. */
  accountNotice(): string {
    return `${ACCOUNT_NOTICE_COOKIE_NAME}=1; Path=/; SameSite=Lax; Max-Age=${ACCOUNT_NOTICE_MAX_AGE_SECONDS}${this.suffix()}`;
  }
}
