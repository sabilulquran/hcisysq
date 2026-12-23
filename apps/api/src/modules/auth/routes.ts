import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

import { getOidcRuntimeConfig, type ApiConfig } from "../../config/env.js";
import { SqHubApplicationAccessClient } from "./application-access.js";
import { hashSessionToken } from "./crypto.js";
import { LauncherService, type LauncherIdentity } from "./launcher.js";
import { OidcProvider } from "./oidc-provider.js";
import { readCookieValues } from "./gate.js";
import { OidcLoginService, OidcSilentLoginRequired, TRANSACTION_TTL_MINUTES } from "./oidc-service.js";
import { safeReturnTo } from "./return-to.js";
import { readBearerSessionToken } from "./bearer-session.js";
import { createLogoutTokenVerifier, LogoutTokenError, type VerifyLogoutToken } from "./logout-token.js";
import { CODE_CHALLENGE_SHAPE, MobileHandoffStore } from "./mobile-handoff.js";
import {
  AUTH_COOKIE_NAME,
  AuthError,
  AuthService,
  readCookie,
  readOidcIdTokenCookie,
  type RequestContext,
} from "./service.js";

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(256),
  mfaCode: z.string().trim().min(1).max(64).optional(),
});

function requestContext(request: FastifyRequest): RequestContext {
  return {
    ipAddress: request.ip || null,
    userAgent: request.headers["user-agent"]?.slice(0, 500) ?? null,
  };
}

/**
 * The browser-facing path of the start route. The edge serves the API under `/api`, so a redirect
 * meant for the browser carries that prefix; `/auth/callback` is the one exception it proxies.
 */
export const OIDC_START_PATH = "/api/auth/oidc/start";

export function oidcStartPath(returnTo: string | null): string {
  return returnTo ? `${OIDC_START_PATH}?${new URLSearchParams({ returnTo }).toString()}` : OIDC_START_PATH;
}

function sendAuthError(reply: FastifyReply, error: AuthError) {
  return reply.status(error.statusCode).send({
    code: error.code,
    message: error.message,
  });
}

export type SafeOidcFailureCategory =
  | "access_denied"
  | "access_unavailable"
  | "account_inactive"
  | "oidc_failed";

export function safeOidcFailureCategory(error: unknown): SafeOidcFailureCategory {
  if (!(error instanceof AuthError)) return "oidc_failed";

  switch (error.code) {
    case "HCIS_ACCESS_DENIED":
      return "access_denied";
    case "APPLICATION_ACCESS_UNAVAILABLE":
      return "access_unavailable";
    case "ACCOUNT_INACTIVE":
      return "account_inactive";
    default:
      return "oidc_failed";
  }
}

export interface AuthRouteOptions {
  /** Test seam for AUTH-013; production builds it from the OIDC runtime config. */
  launcher?: LauncherService;
  /** Test seam for AUTH-016; production reads the realm's published keys. */
  verifyLogoutToken?: VerifyLogoutToken;
}

export async function registerAuthRoutes(
  app: FastifyInstance,
  pool: Pool,
  config: ApiConfig,
  options: AuthRouteOptions = {},
) {
  if (!config.AUTH_ENCRYPTION_KEY) {
    throw new Error("AUTH_ENCRYPTION_KEY is required when the API auth routes are enabled");
  }

  const auth = new AuthService(
    pool,
    config.AUTH_ENCRYPTION_KEY,
    config.AUTH_SESSION_TTL_HOURS,
    config.NODE_ENV === "production",
    config.HCIS_GATE_COOKIE_NAME,
  );
  /** Every `sq_gerbang` this request carried, under whatever name this environment uses. */
  const gateMarkersOf = (request: { headers: { cookie?: string | undefined } }): string[] =>
    readCookieValues(request.headers.cookie, auth.gateCookies.markerCookieName);

  let oidcLogin: OidcLoginService | null = null;
  let verifyLogoutToken: VerifyLogoutToken | null = null;
  // Local mode has no SQ Hub identity: the launcher always reports unavailable (current-app tile).
  let launcher = options.launcher ?? new LauncherService(null);
  // MOBILE-002: one-time codes for the native app's sign-in, held in memory for two minutes.
  const mobileHandoff = new MobileHandoffStore();
  /*
   * AUTH-016 / SQ-GATE §4.6: the back-channel receiver is registered wherever an Akun SQ issuer is
   * configured, break-glass `AUTH_MODE=local` included.
   *
   * In local mode the gate does not run — there is no Akun SQ to be on the wrong side of and no
   * start route to be sent to — so sessions already carrying an `oidc_sid` stay alive and nothing
   * re-checks them. If the receiver went away with the gate, both safety nets would fall at once
   * and Akun SQ would have no way whatsoever of ending an HCIS session. It keeps its own
   * credential (a signed logout token) and reads no cookie, so it needs nothing from OIDC mode.
   */
  if (config.OIDC_ISSUER && config.OIDC_CLIENT_ID) {
    verifyLogoutToken = options.verifyLogoutToken
      ?? createLogoutTokenVerifier({
        issuer: config.OIDC_ISSUER.replace(/\/$/, ""),
        clientId: config.OIDC_CLIENT_ID,
      });
  }
  if (config.AUTH_MODE === "oidc") {
    const oidcConfig = getOidcRuntimeConfig(config);
    const provider = new OidcProvider({
      issuer: oidcConfig.issuer,
      clientId: oidcConfig.clientId,
      clientSecret: oidcConfig.clientSecret,
      redirectUri: oidcConfig.redirectUri,
      postLogoutRedirectUri: oidcConfig.postLogoutRedirectUri,
    });
    const applicationAccess = new SqHubApplicationAccessClient(
      oidcConfig.issuer,
      oidcConfig.machineClientId,
      oidcConfig.machineClientSecret,
      oidcConfig.applicationAccessUrl,
      oidcConfig.applicationLauncherUrl,
    );
    oidcLogin = new OidcLoginService(pool, provider, applicationAccess, auth);
    launcher = options.launcher ?? new LauncherService(applicationAccess);
  }

  app.get("/auth/mode", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    return reply.send({ mode: config.AUTH_MODE });
  });

  app.post("/auth/login", async (request, reply) => {
    reply.header("Cache-Control", "no-store");

    if (config.AUTH_MODE !== "local") {
      return reply.status(404).send({
        code: "LOCAL_AUTH_DISABLED",
        message: "Autentikasi lokal tidak tersedia.",
      });
    }

    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        code: "INVALID_REQUEST",
        message: "Format email atau kredensial tidak valid.",
      });
    }

    try {
      const result = await auth.login(parsed.data, requestContext(request));
      // SEC-11: drop the pre-prefix cookies this browser may still hold, alongside the real one.
      reply.header("Set-Cookie", [result.setCookie, ...auth.clearLegacyCookies()]);
      return reply.send({ ...result.session, authorization: await auth.getSessionAuthorization(result.session.principal) });
    } catch (error) {
      if (error instanceof AuthError) return sendAuthError(reply, error);
      throw error;
    }
  });

  // MOBILE-002: the native app starts sign-in here. It is the very same OIDC transaction as the
  // browser's; the only difference is a marker cookie, so the callback knows to hand the browser a
  // one-time code instead of a session cookie.
  app.get("/auth/mobile/start", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!oidcLogin || !config.MOBILE_APP_REDIRECT_URI) {
      return reply.status(404).send({
        code: "MOBILE_LOGIN_DISABLED",
        message: "Login aplikasi belum aktif pada environment ini.",
      });
    }

    // Only the app itself opens this, in a tab of its own, so the browser reports no initiator.
    // Refusing anything else keeps a web page from starting an app sign-in on someone's behalf.
    const fetchSite = request.headers["sec-fetch-site"];
    const { code_challenge: challenge, code_challenge_method: method } =
      request.query as { code_challenge?: unknown; code_challenge_method?: unknown };
    if (typeof fetchSite === "string" && fetchSite !== "none") {
      return reply.status(400).send({
        code: "MOBILE_START_NOT_APP_INITIATED",
        message: "Masuk aplikasi harus dimulai dari aplikasi itu sendiri.",
      });
    }
    if (method !== "S256" || typeof challenge !== "string" || !CODE_CHALLENGE_SHAPE.test(challenge)) {
      return reply.status(400).send({
        code: "MOBILE_CHALLENGE_REQUIRED",
        message: "Permintaan masuk aplikasi tidak sah.",
      });
    }

    try {
      const { url, stateHash } = await oidcLogin.begin(null);
      reply.header("Set-Cookie", [
        auth.buildOidcStateCookie(stateHash, TRANSACTION_TTL_MINUTES * 60),
        auth.buildMobileFlowCookie(stateHash, challenge, TRANSACTION_TTL_MINUTES * 60),
      ]);
      return reply.redirect(url.href);
    } catch {
      return reply.status(503).send({
        code: "IDENTITY_UNAVAILABLE",
        message: "Akun SQ belum dapat dihubungi. Coba lagi.",
      });
    }
  });

  /**
   * MOBILE-002: the app trades its one-time code for the session token, over its own connection.
   * The code is what travelled in a redirect URL, so it dies here whatever the outcome.
   */
  app.post("/auth/mobile/exchange", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!oidcLogin || !config.MOBILE_APP_REDIRECT_URI) {
      return reply.status(404).send({
        code: "MOBILE_LOGIN_DISABLED",
        message: "Login aplikasi belum aktif pada environment ini.",
      });
    }

    const { code, code_verifier: verifier } =
      (request.body ?? {}) as { code?: unknown; code_verifier?: unknown };
    const token = mobileHandoff.redeem(code, verifier);
    const session = token ? await auth.getSession(token) : null;
    if (!token || !session) {
      return reply.status(401).send({
        code: "HANDOFF_INVALID",
        message: "Kode masuk sudah tidak berlaku. Ulangi masuk dari aplikasi.",
      });
    }

    return reply.send({
      token,
      ...session,
      authorization: await auth.getSessionAuthorization(session.principal),
    });
  });

  app.get("/auth/oidc/start", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!oidcLogin) {
      return reply.status(404).send({
        code: "OIDC_AUTH_DISABLED",
        message: "Login Akun SQ belum aktif pada environment ini.",
      });
    }

    try {
      // An unsafe or missing returnTo is ignored: sign-in still starts and lands on "/".
      // SQ-GATE §4.1: `periksa=1` is the silent check, and the only other parameter there is.
      const { returnTo, periksa } = (request.query ?? {}) as { returnTo?: unknown; periksa?: unknown };
      const silent = periksa === "1";
      const { url, stateHash } = await oidcLogin.begin(safeReturnTo(returnTo), { silent });
      reply.header("Set-Cookie", [
        auth.buildOidcStateCookie(stateHash, TRANSACTION_TTL_MINUTES * 60),
        /*
         * SQ-GATE §4.3: the loop guard is armed at the two places the specification names — here,
         * when a SILENT check leaves, and at every successful callback. Nowhere else.
         *
         * An ordinary start must not arm it. A start settles no session: it can plant a witness
         * for the gate as it stands now while the previous account's session row is still alive,
         * and row 3 of §4.3 then passes that row on a gate it does not match. Account B opening
         * HCIS, abandoning the Keycloak page and going back to the tab would be served as account
         * A, with A's write access to payroll, approvals and employee data — and the start route
         * is a GET with no CSRF protection, so any page on the parent domain could keep that
         * window open with an `<img src=…>` every two minutes. The silent check cannot do that:
         * it either comes back with a matching session or leaves a state no guard can rescue.
         *
         * The loop the guard exists to break is unaffected: `GERBANG_BERUBAH` sends the browser
         * to the ordinary start route, and the callback at the end of that trip arms it.
         */
        ...(silent ? [auth.gateCookies.recheck(gateMarkersOf(request))] : []),
      ]);
      return reply.redirect(url.href);
    } catch {
      return reply.status(503).send({
        code: "IDENTITY_UNAVAILABLE",
        message: "Akun SQ belum dapat dihubungi. Coba lagi.",
      });
    }
  });

  app.get("/auth/callback", { logLevel: "silent" }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!oidcLogin) {
      return reply.status(404).send({
        code: "OIDC_AUTH_DISABLED",
        message: "Login Akun SQ belum aktif pada environment ini.",
      });
    }

    const oidcConfig = getOidcRuntimeConfig(config);
    const callbackUrl = new URL(request.url, new URL(oidcConfig.redirectUri).origin);
    const state = callbackUrl.searchParams.get("state");
    const stateHash = state ? oidcLogin.hashState(state) : null;
    // SEC-05: the per-state cookie is single-use; drop it whatever the outcome.
    // MOBILE-002: the marker carries the app's PKCE challenge. It is cleared whenever it holds a
    // value, a malformed one included, but only then, so a browser sign-in carries exactly the
    // headers it always has. An empty marker reads as absent and is left to expire on its own;
    // nothing honours it either way.
    const marker = stateHash ? auth.readMobileFlowCookie(request.headers.cookie, stateHash) : null;
    const clearState = stateHash
      ? [auth.clearOidcStateCookie(stateHash), ...(marker === null ? [] : [auth.clearMobileFlowCookie(stateHash)])]
      : [];
    const challenge = marker !== null && CODE_CHALLENGE_SHAPE.test(marker) ? marker : null;

    try {
      const result = await oidcLogin.complete(
        callbackUrl,
        requestContext(request),
        (hash) => auth.hasOidcStateCookie(request.headers.cookie, hash),
        challenge ? "auth.mobile.login.succeeded" : "auth.oidc.login.succeeded",
        readCookie(request.headers.cookie, AUTH_COOKIE_NAME),
      );

      if (challenge && config.MOBILE_APP_REDIRECT_URI) {
        // No session cookie is set: this session belongs to the app alone, and what travels in the
        // redirect is a code that dies on first use, within two minutes, or in the hands of anyone
        // who cannot show the verifier behind the challenge.
        reply.header("Set-Cookie", clearState);
        // M-08: the app has no cookie to carry the ID token back at logout, so the session keeps
        // it. Without this, signing out of the app leaves the Akun SQ session alive.
        if (result.idToken) {
          try {
            await auth.rememberOidcIdToken(result.token, result.idToken);
          } catch {
            // The sign-in already succeeded and the session is live. Losing the hint costs a
            // logout that cannot end the Akun SQ session; failing here would instead leave an
            // orphan session behind and tell the app its sign-in failed. Logged without the token,
            // because a broken encryption key would otherwise silence every app sign-in unseen.
            request.log.debug("mobile handoff: ID token hint not stored");
          }
        }
        const target = new URL(config.MOBILE_APP_REDIRECT_URI);
        target.searchParams.set("code", mobileHandoff.issue(result.token, challenge));
        return reply.redirect(target.href);
      }

      // SQ-GATE §4.2.5: the session cookie, the shared gate marker, the ID token hint, and —
      // only when the account behind this browser really changed — the one-time notice.
      reply.header("Set-Cookie", [
        result.setCookie,
        auth.gateCookies.gate(result.gateMarker),
        // §4.2.5 and §4.3: the guard carries the gate as it was BEFORE this callback — the header
        // this request arrived with, not the marker being written beside it. §4.4 answers
        // GERBANG_BERUBAH with the ORDINARY start route, so without arming it here that journey
        // would never claim a guard and a forged constant marker would loop for ever.
        auth.gateCookies.recheck(gateMarkersOf(request)),
        result.idToken ? auth.buildOidcIdTokenCookie(result.idToken) : auth.clearOidcIdTokenCookie(),
        ...(result.accountChanged ? [auth.gateCookies.accountNotice()] : []),
        ...auth.clearLegacyCookies(),
        ...clearState,
      ]);
      return reply.redirect(result.returnTo ?? "/");
    } catch (error) {
      // SQ-GATE §4.2.3: the silent check found no Akun SQ session. Drop everything this browser
      // held and start an ordinary sign-in at the same destination. No screen, no message.
      if (error instanceof OidcSilentLoginRequired) {
        const token = readCookie(request.headers.cookie, AUTH_COOKIE_NAME);
        if (token) await auth.logout(token, requestContext(request));
        reply.header("Set-Cookie", [
          auth.clearSessionCookie(),
          auth.gateCookies.clearGate(),
          auth.clearOidcIdTokenCookie(),
          ...auth.clearLegacyCookies(),
          ...clearState,
        ]);
        return reply.redirect(oidcStartPath(error.returnTo));
      }
      if (clearState.length > 0) reply.header("Set-Cookie", clearState);
      if (challenge && config.MOBILE_APP_REDIRECT_URI) {
        const target = new URL(config.MOBILE_APP_REDIRECT_URI);
        target.searchParams.set("error", safeOidcFailureCategory(error));
        return reply.redirect(target.href);
      }
      return reply.redirect(`/?authError=${safeOidcFailureCategory(error)}`);
    }
  });

  app.get("/auth/me", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const token = readCookie(request.headers.cookie, AUTH_COOKIE_NAME);
    const session = await auth.getSession(token);

    if (!session) {
      return reply.status(401).send({
        code: "UNAUTHENTICATED",
        message: "Sesi tidak ditemukan atau sudah berakhir.",
      });
    }

    // ORG-010 amendment 2026-11-13: only an organ account needs the Portal Organ Yayasan link.
    const organPortalUrl = session.principal.principalType === "FOUNDATION_BOARD" ? config.ORGAN_PORTAL_URL : undefined;
    return reply.send({
      ...session,
      authorization: await auth.getSessionAuthorization(session.principal),
      ...(organPortalUrl ? { organPortalUrl } : {}),
    });
  });

  /**
   * The app-shell rule (SQ-Hub docs/design/sq-core-app-shell.md, "Wajib untuk aplikasi baru"):
   * a refusal screen must name the account it is refusing. This route reads the session cookie
   * and nothing else — no Application Access check, no permissions — so the screen can say who is
   * signed in even while every other route is answering 403. Display name and Akun SQ username
   * only: never NIP, NIK or e-mail.
   */
  app.get("/auth/sesi", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const token = readCookie(request.headers.cookie, AUTH_COOKIE_NAME);
    // The gate still applies, through the same shared check as everywhere else: a session whose
    // Akun SQ session is gone must not name its account here either.
    const session = await auth.getSession(token);
    const identity = session ? await auth.getSessionIdentity(token) : null;
    if (!identity) {
      return reply.status(401).send({
        code: "UNAUTHENTICATED",
        message: "Sesi tidak ditemukan atau sudah berakhir.",
      });
    }
    return reply.send(identity);
  });

  // AUTH-013: the SQ Hub applications this session's Akun SQ identity may open.
  app.get("/auth/launcher", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const token = readCookie(request.headers.cookie, AUTH_COOKIE_NAME);
    const session = await auth.getSession(token);
    if (!session || !token) {
      return reply.status(401).send({
        code: "UNAUTHENTICATED",
        message: "Sesi tidak ditemukan atau sudah berakhir.",
      });
    }

    const result = await launcher.get(hashSessionToken(token), async () => {
      const identity = await pool.query<{ issuer: string | null; subject: string | null }>(
        `SELECT identity_issuer AS issuer, identity_subject AS subject FROM accounts WHERE id = $1`,
        [session.principal.id],
      );
      const row = identity.rows[0];
      return row?.issuer && row.subject ? ({ issuer: row.issuer, subject: row.subject } satisfies LauncherIdentity) : null;
    });
    return reply.send(result);
  });

  // AUTH-016: Akun SQ calls this, server to server, when one of its sessions ends. The signed token
  // is the whole credential: no cookie is read and none is set. The form parser is registered in
  // its own scope so no other HCIS route starts accepting form posts.
  await app.register(async (scope) => {
    scope.addContentTypeParser(
      "application/x-www-form-urlencoded",
      { parseAs: "string", bodyLimit: 16 * 1024 },
      (_request, body, done) => done(null, new URLSearchParams(body as string)),
    );
    scope.post("/auth/oidc/backchannel-logout", async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      if (!verifyLogoutToken) {
        return reply.status(404).send({
          code: "OIDC_AUTH_DISABLED",
          message: "Login Akun SQ belum aktif pada environment ini.",
        });
      }
      const tokens = request.body instanceof URLSearchParams ? request.body.getAll("logout_token") : [];
      try {
        if (tokens.length !== 1) throw new LogoutTokenError("INVALID_LOGOUT_TOKEN");
        const ended = await auth.endSessionsOfOidcSid(
          await verifyLogoutToken(tokens[0]!),
          requestContext(request),
        );
        request.log.info({ ended }, "back-channel logout accepted");
        return reply.status(200).send();
      } catch (error) {
        if (!(error instanceof LogoutTokenError)) throw error;
        request.log.warn({ code: error.code }, "back-channel logout refused");
        return reply.status(error.code === "JWKS_UNAVAILABLE" ? 503 : 400).send({
          code: error.code,
          message: "Pemberitahuan keluar dari Akun SQ tidak dapat diverifikasi.",
        });
      }
    });
  });

  app.post("/auth/logout", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const token = readCookie(request.headers.cookie, AUTH_COOKIE_NAME);
    const cookieHint = readOidcIdTokenCookie(request.headers.cookie);
    const storedHint = await auth.logout(token, requestContext(request));
    // MOBILE-001: a request may carry both credentials (an in-app browser signs in beside the
    // app's own session). Signing out ends both, or the app would stay signed in for its whole TTL.
    const bearer = readBearerSessionToken(request);
    if (bearer && bearer !== token) await auth.logout(bearer, requestContext(request));
    // MOBILE-002 M-08: the browser's own cookie still wins, so a browser sign-out is unchanged.
    // An app session has no cookie, and its hint comes from the session that was just revoked —
    // which for an app request is the one the cookie names, because the edge hook has already put
    // the bearer token there. The session the cookie names therefore comes before the second
    // session a request may also carry.
    //
    // One sign-out can end only one Akun SQ session, whichever hint is used. Both HCIS sessions
    // are revoked regardless, so the fallback ends an upstream session that was going away too.
    // MOBILE-002 M-08: the browser's own cookie still wins, so a browser sign-out is unchanged.
    // An app session has no cookie, and its hint comes from the session that was just revoked —
    // which for an app request is the one the cookie names, because the edge hook has already put
    // the bearer token there.
    //
    // A request may also carry a second session, and that one's hint is deliberately NOT borrowed.
    // One sign-out can end only one Akun SQ session; spending it on the other session would end
    // the wrong person's, and leave the asker with no way to end their own. With no hint, Akun SQ
    // shows its confirmation page, where they still can. Both HCIS sessions are revoked either way.
    const idTokenHint = cookieHint ?? storedHint;
    // SQ-GATE §4.5: the shared marker goes with the session. Leaving it behind would make the
    // next sign-in in this browser look like a gate change to every other SQ Suite application.
    reply.header("Set-Cookie", [
      auth.clearSessionCookie(),
      auth.clearOidcIdTokenCookie(),
      auth.gateCookies.clearGate(),
      ...auth.clearLegacyCookies(),
    ]);

    if (!oidcLogin) return reply.status(204).send();

    try {
      return reply.send({ logoutUrl: (await oidcLogin.buildLogoutUrl(idTokenHint)).href });
    } catch {
      return reply.send({ logoutUrl: null });
    }
  });
}
