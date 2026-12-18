import { randomUUID } from "node:crypto";

import { GATE_COOKIE_NAME, gateMarker } from "../../src/modules/auth/gate.js";
import type { AuthService, RequestContext } from "../../src/modules/auth/service.js";

/**
 * SQ-GATE (HUB-IMPL-025 §4.3): a browser session is served only while the `sq_gerbang` cookie
 * matches the Akun SQ session the row was born from. A session seeded straight into the database
 * has no `oidc_sid`, and a request carrying the session cookie alone carries no marker either, so
 * the gate answers 401 GERBANG_PERLU_DIPERIKSA before the route under test is ever reached.
 *
 * That is the behaviour we want in production, and it is what `auth-gate.test.ts` pins down. It is
 * not what an authorization test is asking about: those tests want a browser that is already past
 * the gate, so that what they measure is the permission check and nothing else.
 *
 * So they open their sessions here. The session gets a synthetic `sid`, and the cookie string
 * returned is the pair a real browser would be holding by then. Tests about the gate itself build
 * their cookies by hand — this helper is deliberately not used there.
 */
export async function createBrowserSession(
  auth: AuthService,
  accountId: string,
  context: RequestContext,
  options: { sid?: string; auditEvent?: string; username?: string | null } = {},
): Promise<{
  session: Awaited<ReturnType<AuthService["createSessionForAccountId"]>>["session"];
  setCookie: string;
  token: string;
  sid: string;
  /** `hcis_session=…; sq_gerbang=…`, ready for an inject header. */
  cookie: string;
}> {
  const sid = options.sid ?? `sso-${randomUUID()}`;
  const result = await auth.createSessionForAccountId(
    accountId,
    context,
    options.auditEvent,
    sid,
    options.username ?? null,
  );
  return { ...result, sid, cookie: browserCookie(result.setCookie, sid) };
}

/** The cookie header of a browser whose gate marker matches `sid`. */
export function browserCookie(setCookie: string, sid: string): string {
  return `${setCookie.split(";")[0]}; ${GATE_COOKIE_NAME}=${gateMarker(sid)}`;
}
