import { createRemoteJWKSet, customFetch, errors, jwtVerify, type JWTVerifyGetKey } from "jose";

/**
 * AUTH-016: verifies the logout token Akun SQ (Keycloak) posts when one of its sessions ends
 * (OpenID Connect Back-Channel Logout 1.0, section 2.6). Errors never carry the token or its claims.
 */
const BACKCHANNEL_LOGOUT_EVENT = "http://schemas.openid.net/event/backchannel-logout";
const VERIFICATION_DEADLINE_MS = 3_000;
const JWKS_TRANSPORT_TIMEOUT_MS = 2_500;
const CLOCK_SKEW_SECONDS = 30;
/**
 * Sign-outs can be hours apart and each is announced once, so a key set that expired in between
 * must not make one depend on a fresh fetch. A rotated key has a new `kid`, which still refetches.
 */
const JWKS_CACHE_MAX_AGE_MS = 12 * 60 * 60 * 1000;
/** Akun SQ posts the token the moment it is made, so an old one is a replay or a broken clock. */
const MAX_TOKEN_AGE_SECONDS = 120;
/** Asymmetric only: an HMAC or unsigned token must never pass. */
const ALGORITHMS = ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512"];

export class LogoutTokenError extends Error {
  constructor(public readonly code: "INVALID_LOGOUT_TOKEN" | "JWKS_UNAVAILABLE") {
    super(code);
    this.name = "LogoutTokenError";
  }
}

/** Resolves to the `sid` of the Akun SQ session that ended. */
export type VerifyLogoutToken = (token: string) => Promise<string>;

/**
 * Mengambil JWKS yang gagal dibungkus kelas sendiri supaya ia tidak tertukar dengan galat lain.
 * Sebelumnya setiap `TypeError` dianggap "kunci tidak terjangkau". Itu menelan juga galat yang
 * justru harus dijawab 400: `jose` melaporkan ketidakcocokan jenis kunci dengan `alg` -- kunci EC
 * dipakai di bawah `alg` RSA, misalnya -- sebagai `TypeError`. Token palsu jadi terjawab 503:
 * pemalsuan yang menyamar sebagai gangguan dan tidak pernah tercatat sebagai penolakan.
 */
class JwksFetchFailed extends Error {
  constructor(cause: unknown) {
    super("JWKS tidak dapat diambil");
    this.name = "JwksFetchFailed";
    this.cause = cause;
  }
}

function isKeySetUnavailable(error: unknown): boolean {
  return error instanceof errors.JWKSTimeout
    || error instanceof errors.JWKSInvalid
    /*
     * `JWKSNoMatchingKey` sengaja TIDAK ada di sini, jadi ia jatuh ke 400. `createRemoteJWKSet`
     * sudah membaca ulang kunci realm dan mencoba sekali lagi sebelum melepas galat ini, kecuali
     * ia baru saja membacanya dalam 30 detik terakhir (jose 6.2.10, `remote.js`). Jadi kumpulan
     * kunci yang dipakai paling lama berumur 30 detik, dan `kid` yang tidak ada di dalamnya
     * hampir selalu pemalsuan -- bukan gangguan. Menjawab 503 di sini akan mengembalikan persis
     * cacat yang perbaikan ini tutup: pemalsuan tercatat sebagai gangguan.
     *
     * Harganya: bila kunci realm berotasi tepat di dalam jendela 30 detik itu, satu pemberitahuan
     * keluar yang sah bisa ditolak dan sesinya bertahan sampai batas diam 8 jam. Rotasi kunci
     * jarang dan jendelanya sempit, sementara pemalsuan bisa dikirim tanpa henti; memaksa baca
     * ulang sendiri di luar jeda itu justru membuka jalan menghantam JWKS Keycloak.
     */
    || (error instanceof errors.JOSEError && error.code === "ERR_JOSE_GENERIC")
    || error instanceof JwksFetchFailed
    /*
     * Dibatasi pada nama galat, bukan jenisnya: pembatalan dan tenggat waktu memang gangguan.
     * `jose` tidak pernah melaporkan cacat tanda tangan atau klaim dengan nama-nama ini.
     */
    || (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name));
}

export function createLogoutTokenVerifier(input: {
  issuer: string;
  clientId: string;
  /** Test seam; production reads the realm's published keys. */
  keys?: JWTVerifyGetKey;
}): VerifyLogoutToken {
  const issuer = input.issuer.replace(/\/$/, "");
  const keys = input.keys ?? createRemoteJWKSet(new URL(`${issuer}/protocol/openid-connect/certs`), {
    timeoutDuration: JWKS_TRANSPORT_TIMEOUT_MS,
    cacheMaxAge: JWKS_CACHE_MAX_AGE_MS,
    [customFetch]: async (url: string, options: Record<string, unknown>) => {
      try {
        return await fetch(url, { ...options, signal: AbortSignal.timeout(VERIFICATION_DEADLINE_MS) });
      } catch (cause) {
        throw new JwksFetchFailed(cause);
      }
    },
  });

  return async (token) => {
    let payload: Awaited<ReturnType<typeof jwtVerify>>["payload"];
    try {
      ({ payload } = await jwtVerify(token, keys, {
        issuer,
        audience: input.clientId,
        algorithms: ALGORITHMS,
        maxTokenAge: MAX_TOKEN_AGE_SECONDS,
        clockTolerance: CLOCK_SKEW_SECONDS,
        requiredClaims: ["iat", "jti"],
      }));
    } catch (error) {
      throw new LogoutTokenError(isKeySetUnavailable(error) ? "JWKS_UNAVAILABLE" : "INVALID_LOGOUT_TOKEN");
    }

    // `events` is what makes this a logout token, and a nonce is what makes it an ID token. Both are
    // checked because an ID token has the same issuer, audience and signing key, and is far easier
    // to come by: it must not be usable to sign someone out.
    const events = payload.events;
    const event = events && typeof events === "object"
      ? (events as Record<string, unknown>)[BACKCHANNEL_LOGOUT_EVENT]
      : undefined;
    if (!event || typeof event !== "object" || "nonce" in payload) {
      throw new LogoutTokenError("INVALID_LOGOUT_TOKEN");
    }

    // A token naming only a person is refused, not widened to every session that person has: that
    // would sign them out of devices nobody asked about.
    if (typeof payload.sid !== "string" || !payload.sid) throw new LogoutTokenError("INVALID_LOGOUT_TOKEN");
    return payload.sid;
  };
}
