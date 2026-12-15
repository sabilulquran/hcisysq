import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * MOBILE-002: the native app finishes sign-in in the system browser, which holds no session the
 * app can read. The callback therefore hands the browser a one-time code, and the app exchanges
 * that code for its session token over its own TLS connection.
 *
 * The code, not the session token, is what travels in a redirect URL: redirect targets reach the
 * browser's history and the operating system's logs, so what lands there must be useless a second
 * time and useless a minute later.
 *
 * A code alone is not enough to redeem. A custom scheme belongs to nobody — any app on the device
 * may declare the same one and receive the redirect — so the code is bound to a PKCE challenge the
 * app chose before sign-in started (RFC 8252 §8.1). An app that intercepts the redirect holds the
 * code but not the verifier, and the exchange refuses it.
 *
 * Codes live in memory only. Writing them to the database would mean storing a live session token
 * in plaintext beside them for the sake of a handoff that lasts seconds; a restart in that window
 * only costs the person one more tap on "masuk".
 */
const CODE_TTL_MS = 120_000;
const MAX_PENDING = 4_096;

/** A base64url SHA-256 digest: what S256 makes of a verifier. */
export const CODE_CHALLENGE_SHAPE = /^[A-Za-z0-9_-]{43}$/;
/** RFC 7636 §4.1: 43–128 unreserved characters. */
const CODE_VERIFIER_SHAPE = /^[A-Za-z0-9\-._~]{43,128}$/;

/** The marker cookie that tells the callback this sign-in was started by the app. */
export function mobileFlowCookieName(stateHash: string, secure: boolean): string {
  return `${secure ? "__Host-" : ""}hcis_oidc_mobile_${stateHash.slice(0, 32)}`;
}

export function challengeFor(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

interface PendingHandoff {
  token: string;
  challenge: string;
  issuedAt: number;
}

export class MobileHandoffStore {
  private readonly pending = new Map<string, PendingHandoff>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Mints a single-use code, bound to the challenge the app sent when sign-in started. */
  issue(token: string, challenge: string): string {
    this.sweep();
    // Under flood the oldest pending handoff is dropped rather than letting the map grow. Every
    // entry here cost an attacker a completed sign-in of their own, so the bar is already high.
    if (this.pending.size >= MAX_PENDING) {
      const oldest = [...this.pending.entries()].sort((a, b) => a[1].issuedAt - b[1].issuedAt)[0];
      if (oldest) this.pending.delete(oldest[0]);
    }
    const code = randomBytes(32).toString("base64url");
    this.pending.set(hashCode(code), { token, challenge, issuedAt: this.now() });
    return code;
  }

  /**
   * Redeems a code, once, for whoever holds the verifier behind its challenge. An unknown, spent,
   * expired or wrongly-verified code is indistinguishable in the answer, so a caller cannot learn
   * which of the four it hit — and a wrong verifier spends the code either way, so an interceptor
   * gets no second attempt.
   */
  redeem(code: unknown, verifier: unknown): string | null {
    this.sweep();
    if (typeof code !== "string" || code.length === 0 || code.length > 512) return null;
    const entry = this.pending.get(hashCode(code));
    if (!entry) return null;
    this.pending.delete(hashCode(code));
    if (typeof verifier !== "string" || !CODE_VERIFIER_SHAPE.test(verifier)) return null;
    return equalStrings(challengeFor(verifier), entry.challenge) ? entry.token : null;
  }

  private sweep(): void {
    const cutoff = this.now() - CODE_TTL_MS;
    for (const [key, entry] of this.pending) {
      if (entry.issuedAt <= cutoff) this.pending.delete(key);
    }
  }
}

function hashCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

function equalStrings(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
