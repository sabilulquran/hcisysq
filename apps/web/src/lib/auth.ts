import type { AuthSession, LoginCredentials } from "@/types/hcis";
import { canAccessAdminPath } from "@/lib/authorization";

interface ErrorPayload {
  code?: string;
  message?: string;
}

export type AuthMode = "local" | "oidc";

export class AuthApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AuthApiError";
  }
}

async function readError(response: Response): Promise<AuthApiError> {
  let payload: ErrorPayload = {};
  try {
    payload = (await response.json()) as ErrorPayload;
  } catch {
    // The fallback below is intentionally generic.
  }

  return new AuthApiError(
    response.status,
    payload.code ?? "AUTH_REQUEST_FAILED",
    payload.message ?? "Permintaan masuk gagal.",
  );
}

export async function getAuthMode(): Promise<AuthMode> {
  const response = await fetch("/api/auth/mode", {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw await readError(response);
  const payload = (await response.json()) as { mode?: string };
  if (payload.mode !== "local" && payload.mode !== "oidc") {
    throw new AuthApiError(500, "INVALID_AUTH_MODE", "Pengaturan masuk HCIS bermasalah. Hubungi pengelola HCIS.");
  }
  return payload.mode;
}

export async function login(credentials: LoginCredentials): Promise<AuthSession> {
  const response = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(credentials),
  });

  if (!response.ok) throw await readError(response);
  return (await response.json()) as AuthSession;
}

/**
 * SQ-GATE §4.4: what /api/auth/me answered.
 *
 * `refused` is a 401 and nothing else, because §4.4 speaks about 401 and nothing else: the code
 * decides between a silent check and an ordinary sign-in. `unavailable` is everything that is not
 * an answer about this session at all — a 500, a 502 from the edge, a dropped Wi-Fi — and it must
 * never be treated as a refusal. Sending it to Akun SQ would take somebody whose API is down out
 * of HCIS entirely, and if Akun SQ is unreachable too they land on raw JSON in a browser window.
 */
export type SessionOutcome =
  | { kind: "session"; session: AuthSession }
  | { kind: "refused"; code: string }
  | { kind: "unavailable" };

export async function getCurrentSessionOutcome(): Promise<SessionOutcome> {
  try {
    const response = await fetch("/api/auth/me", {
      method: "GET",
      headers: { Accept: "application/json" },
    });

    if (response.ok) return { kind: "session", session: (await response.json()) as AuthSession };
    if (response.status !== 401) return { kind: "unavailable" };
    const payload = (await response.json().catch(() => ({}))) as ErrorPayload;
    return { kind: "refused", code: payload.code ?? "UNAUTHENTICATED" };
  } catch {
    return { kind: "unavailable" };
  }
}

export async function getCurrentSession(): Promise<AuthSession | null> {
  const outcome = await getCurrentSessionOutcome();
  return outcome.kind === "session" ? outcome.session : null;
}

/**
 * App-shell rule: who this browser is signed in as, for a refusal screen. Reads only the session
 * cookie on the server side — no access check — and carries no NIP, NIK or e-mail.
 */
export interface SessionIdentity {
  /** For the refusal screen, which is allowed to name the account it refuses. */
  displayName: string;
  username: string | null;
  /**
   * The employee's own name, or null when there is none. SQ-GATE §5 forbids the one-time notice
   * from falling back to a username or an e-mail, so the notice reads this field and no other.
   */
  directoryName: string | null;
}

export async function getSessionIdentity(): Promise<SessionIdentity | null> {
  try {
    const response = await fetch("/api/auth/sesi", { method: "GET", headers: { Accept: "application/json" } });
    if (!response.ok) return null;
    return (await response.json()) as SessionIdentity;
  } catch {
    return null;
  }
}

async function requestLogout(): Promise<string | null> {
  const response = await fetch("/api/auth/logout", {
    method: "POST",
    headers: { Accept: "application/json" },
  });

  if (response.status === 204) return null;
  if (!response.ok) throw await readError(response);

  const payload = (await response.json()) as { logoutUrl?: string | null };
  return payload.logoutUrl ?? null;
}

/**
 * Compatibility helper for existing shells. OIDC navigation is initiated when
 * the backend returns an Identity end-session URL; local callers may keep their
 * existing local navigation behavior.
 */
export async function logout(): Promise<void> {
  const logoutUrl = await requestLogout();
  if (logoutUrl) window.location.assign(logoutUrl);
}

/**
 * Preferred account-menu flow. One navigation decision owns the transition so
 * a local redirect cannot overwrite Akun SQ (Keycloak) end-session navigation.
 */
export async function logoutFromAccountMenu(): Promise<void> {
  const logoutUrl = await requestLogout();
  window.location.assign(logoutUrl ?? "/");
}

export function oidcLoginFailureMessage(category: string | null): string | null {
  switch (category) {
    case "access_denied":
      return "Anda berhasil masuk dengan Akun SQ, tetapi akun ini belum memiliki akses ke HCIS. Hubungi administrator SQ jika akses diperlukan.";
    case "access_unavailable":
      return "HCIS belum dapat memverifikasi hak akses Anda. Silakan coba lagi beberapa saat.";
    case "account_inactive":
      return "Akun HCIS Anda sedang tidak aktif. Hubungi Human Capital jika status ini perlu diperiksa.";
    case "oidc_failed":
      return "Masuk dengan Akun SQ belum berhasil. Silakan coba lagi.";
    default:
      return null;
  }
}

export const OIDC_START_PATH = "/api/auth/oidc/start";

export interface LoginSearch {
  returnTo?: string;
  authError?: string;
}

/** Keeps only the string query values the login entry understands. */
export function loginSearch(search: Record<string, unknown>): LoginSearch {
  const result: LoginSearch = {};
  if (typeof search.returnTo === "string") result.returnTo = search.returnTo;
  if (typeof search.authError === "string") result.authError = search.authError;
  return result;
}

// eslint-disable-next-line no-control-regex
const RETURN_TO_CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

/**
 * Browser-side pre-check for the page to return to after Akun SQ sign-in. The API
 * applies the authoritative rule again; this only avoids sending values it would drop.
 */
export function isSafeReturnTo(value: string | null | undefined): value is string {
  if (!value || value.length > 512) return false;
  if (!value.startsWith("/") || value.startsWith("//")) return false;
  if (value.includes("\\") || RETURN_TO_CONTROL_CHARACTERS.test(value)) return false;
  return !/^\/(api|auth)(\/|[?#]|$)/i.test(value);
}

/**
 * SQ-GATE §4.1: the start route takes `returnTo` and, for the silent check, `periksa=1`.
 * There is no third parameter, and none of them ends a session.
 */
export function oidcStartHref(returnTo?: string | null, options: { periksa?: boolean } = {}): string {
  const query = new URLSearchParams();
  if (options.periksa) query.set("periksa", "1");
  if (isSafeReturnTo(returnTo) && returnTo !== "/") query.set("returnTo", returnTo);
  const search = query.toString();
  return search ? `${OIDC_START_PATH}?${search}` : OIDC_START_PATH;
}

/** SQ-GATE §4.3 / §4.4: the refusal that is settled by one silent check rather than a sign-in. */
export const GATE_NEEDS_CHECK_CODE = "GERBANG_PERLU_DIPERIKSA";

/**
 * SQ-GATE §4.4: what the browser does with a refused session route.
 *
 * `failure` only when the browser has just come back from Akun SQ carrying a failure marker —
 * then the existing failure screen is shown and nothing is started again, which is the guard
 * that keeps a broken sign-in from looping. Everything else goes straight to the start route,
 * so there is no screen with a "Masuk dengan Akun SQ" button on the ordinary path.
 */
export type SessionRefusalAction = { kind: "start"; href: string } | { kind: "failure" };

export function sessionRefusalAction(
  code: string,
  returnTo: string,
  currentSearch: string,
): SessionRefusalAction {
  const search = new URLSearchParams(currentSearch.startsWith("?") ? currentSearch.slice(1) : currentSearch);
  if (search.has("authError") || search.get("masuk") === "gagal") return { kind: "failure" };
  return { kind: "start", href: oidcStartHref(returnTo, { periksa: code === GATE_NEEDS_CHECK_CODE }) };
}

/**
 * Akun SQ passes through silently when its session is still active, so the login entry
 * goes straight to the authorization start. A callback failure (`authError`) stops this
 * automatic start; `claimOidcRetry` decides whether one automatic retry is still allowed.
 */
export function shouldStartOidcAutomatically(mode: AuthMode | null, search: LoginSearch): boolean {
  return mode === "oidc" && search.authError === undefined;
}

/** AUTH-012 Rev 2: per-tab marker of the last automatic retry (a timestamp, never a token). */
export const OIDC_RETRY_STORAGE_KEY = "hcis.oidcRetryAt";
/** A second `oidc_failed` within this window shows the button instead of retrying again. */
export const OIDC_RETRY_WINDOW_MS = 2 * 60 * 1000;

/**
 * AUTH-012 Rev 2: only the generic callback failure may be retried automatically. Its usual
 * cause is an Akun SQ sign-in page left open longer than the 10-minute HCIS transaction:
 * Akun SQ accepted the sign-in, so a fresh start passes straight through. Access outcomes
 * (`access_denied`, `access_unavailable`, `account_inactive`) would only fail the same way.
 */
export function isOidcRetryCandidate(search: LoginSearch): boolean {
  return search.authError === "oidc_failed";
}

type RetryStorage = Pick<Storage, "getItem" | "setItem">;

/**
 * Claims the one automatic retry for this tab. It returns true only when no retry happened
 * within `OIDC_RETRY_WINDOW_MS` and the new marker was written and reads back; a missing or
 * failing storage returns false, so the page falls back to the button and can never loop.
 */
export function claimOidcRetry(storage: RetryStorage | undefined, now: number): boolean {
  if (!storage) return false;
  try {
    const previous = storage.getItem(OIDC_RETRY_STORAGE_KEY);
    const previousAt = previous === null ? Number.NaN : Number(previous);
    // A timestamp in the future (clock moved back) counts as recent, never as expired.
    if (Number.isFinite(previousAt) && now - previousAt < OIDC_RETRY_WINDOW_MS) return false;
    const marker = String(now);
    storage.setItem(OIDC_RETRY_STORAGE_KEY, marker);
    return storage.getItem(OIDC_RETRY_STORAGE_KEY) === marker;
  } catch {
    return false;
  }
}

export type OidcRetryStep = "wait" | "retry" | "decline";

/**
 * AUTH-012 Rev 2: what the login entry does about a callback failure once per mount.
 * `wait` while the mode loads, `retry` only in OIDC mode when the one retry is claimed,
 * `decline` otherwise (local mode, a non-retryable category, or no claim): the page then
 * shows the message and the button. `claim` is called at most once, and only in OIDC mode.
 */
export function oidcRetryStep(
  mode: AuthMode | null,
  modeError: boolean,
  search: LoginSearch,
  claim: () => boolean,
): OidcRetryStep {
  if (!isOidcRetryCandidate(search)) return "decline";
  if (modeError) return "decline";
  if (mode === null) return "wait";
  if (mode !== "oidc") return "decline";
  return claim() ? "retry" : "decline";
}

/** `window.sessionStorage` throws in some privacy modes; treat that as no storage. */
export function sessionRetryStorage(): RetryStorage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

export function landingPath(
  session: AuthSession,
): "/app" | "/admin" | "/board" {
  if (session.principal.principalType === "FOUNDATION_BOARD") return "/board";
  if (session.principal.principalType === "EMPLOYEE") return "/app";
  if (canAccessAdminPath(session, "/admin")) return "/admin";
  return "/app";
}
