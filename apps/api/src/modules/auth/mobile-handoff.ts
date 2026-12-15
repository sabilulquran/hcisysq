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
 * Codes live in memory only. Writing them to the database would mean storing a live session token
 * in plaintext beside them for the sake of a handoff that lasts seconds; a restart in that window
 * only costs the person one more tap on "masuk".
 */
const CODE_TTL_MS = 120_000;
const MAX_PENDING = 256;

/** The marker cookie that tells the callback this sign-in was started by the app. */
export function mobileFlowCookieName(stateHash: string, secure: boolean): string {
  return `${secure ? "__Host-" : ""}hcis_oidc_mobile_${stateHash.slice(0, 32)}`;
}

interface PendingHandoff {
  codeHash: string;
  token: string;
  expiresAt: string;
  issuedAt: number;
}

export interface HandoffResult {
  token: string;
  expiresAt: string;
}

export class MobileHandoffStore {
  private readonly pending = new Map<string, PendingHandoff>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Mints a single-use code for a session that has just been created. */
  issue(token: string, expiresAt: string): string {
    this.sweep();
    // Under flood, the oldest pending handoff is dropped rather than letting the map grow.
    if (this.pending.size >= MAX_PENDING) {
      const oldest = [...this.pending.entries()].sort((a, b) => a[1].issuedAt - b[1].issuedAt)[0];
      if (oldest) this.pending.delete(oldest[0]);
    }
    const code = randomBytes(32).toString("base64url");
    const codeHash = hashCode(code);
    this.pending.set(codeHash, { codeHash, token, expiresAt, issuedAt: this.now() });
    return code;
  }

  /**
   * Redeems a code, once. An unknown, spent or expired code is indistinguishable in the answer, so
   * a caller cannot learn which of the three it hit.
   */
  redeem(code: unknown): HandoffResult | null {
    this.sweep();
    if (typeof code !== "string" || code.length === 0 || code.length > 512) return null;
    const codeHash = hashCode(code);
    const entry = this.pending.get(codeHash);
    if (!entry) return null;
    this.pending.delete(codeHash);
    if (!equalHashes(entry.codeHash, codeHash)) return null;
    return { token: entry.token, expiresAt: entry.expiresAt };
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

function equalHashes(left: string, right: string): boolean {
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
