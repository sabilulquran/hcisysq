import { describe, expect, it } from "vitest";

import { accountNoticeText, accountNoticeTitle, hasAccountNotice } from "@/lib/accountNotice";
import { GATE_NEEDS_CHECK_CODE, oidcStartHref, sessionRefusalAction } from "@/lib/auth";
import { accountInUseSentence, SWITCH_ACCOUNT_SENTENCE } from "@/components/shell/AccountInUseNote";

// SQ-GATE §4.4 and §5 (SQ Hub HUB-IMPL-025): what the browser does with a refused session route,
// and the one-time notice it shows after HCIS has followed a changed Akun SQ account.

describe("§4.1 the start route the browser is sent to", () => {
  it("asks for a silent check with periksa=1", () => {
    expect(oidcStartHref("/app/leave", { periksa: true }))
      .toBe("/api/auth/oidc/start?periksa=1&returnTo=%2Fapp%2Fleave");
  });

  it("stays as it was for an ordinary start", () => {
    expect(oidcStartHref("/app/leave")).toBe("/api/auth/oidc/start?returnTo=%2Fapp%2Fleave");
    expect(oidcStartHref("/")).toBe("/api/auth/oidc/start");
    expect(oidcStartHref(undefined)).toBe("/api/auth/oidc/start");
  });

  it("still drops an unsafe returnTo, silent check or not", () => {
    expect(oidcStartHref("https://elsewhere.example/evil", { periksa: true }))
      .toBe("/api/auth/oidc/start?periksa=1");
  });
});

describe("§4.4 what the browser does with a 401", () => {
  it("runs one silent check for GERBANG_PERLU_DIPERIKSA", () => {
    expect(sessionRefusalAction(GATE_NEEDS_CHECK_CODE, "/app/leave", "")).toEqual({
      kind: "start",
      href: "/api/auth/oidc/start?periksa=1&returnTo=%2Fapp%2Fleave",
    });
  });

  it.each(["UNAUTHENTICATED", "GERBANG_BERUBAH"])("starts an ordinary sign-in for %s", (code) => {
    expect(sessionRefusalAction(code, "/app/leave", "")).toEqual({
      kind: "start",
      href: "/api/auth/oidc/start?returnTo=%2Fapp%2Fleave",
    });
  });

  // The guard that keeps a broken sign-in from looping: a browser that has just come back from
  // Akun SQ with a failure marker is shown the failure screen, not sent round again.
  it.each(["?authError=access_denied", "?masuk=gagal", "?returnTo=%2Fapp&authError=oidc_failed"])(
    "shows the existing failure screen after coming back with %s",
    (search) => {
      expect(sessionRefusalAction("UNAUTHENTICATED", "/app/leave", search)).toEqual({ kind: "failure" });
      expect(sessionRefusalAction(GATE_NEEDS_CHECK_CODE, "/app/leave", search)).toEqual({ kind: "failure" });
    },
  );
});

describe("§5 the one-time notice", () => {
  it("reads the cookie the callback sets, and only that one", () => {
    expect(hasAccountNotice("hcis_kabar_akun=1")).toBe(true);
    expect(hasAccountNotice("a=b; hcis_kabar_akun=1; c=d")).toBe(true);
    expect(hasAccountNotice("hcis_kabar_akun=")).toBe(false);
    expect(hasAccountNotice("hcis_kabar_akun_lain=1")).toBe(false);
    expect(hasAccountNotice("")).toBe(false);
    expect(hasAccountNotice(undefined)).toBe(false);
  });

  it("names the new session and nothing more", () => {
    expect(accountNoticeTitle("Nama Sintetis")).toBe("Anda sekarang masuk sebagai Nama Sintetis.");
    expect(accountNoticeText()).toBe("Akun SQ di peramban ini berganti, jadi HCIS mengikutinya.");
  });

  // §5 forbids a username, an e-mail, a NIP and a NIK. An account with no employee record has
  // no name the notice may show, so it says so plainly instead of substituting one of those.
  it("falls back to a general sentence, never to a username or an e-mail", () => {
    const title = accountNoticeTitle(null);
    expect(title).toBe("Akun yang dipakai di peramban ini berganti.");
    expect(title).not.toContain("@");
    expect(title).not.toContain("sebagai");
  });
});

describe("the account a refusal screen names (aturan rangka aplikasi)", () => {
  it("gives the display name and the username, and says how to change account", () => {
    expect(accountInUseSentence({ displayName: "Nama Sintetis", username: "nama.sintetis" }))
      .toBe("Anda masuk sebagai Nama Sintetis (nama.sintetis).");
    expect(SWITCH_ACCOUNT_SENTENCE).toContain("Keluar");
  });

  it("leaves the username out when the session predates it, rather than showing anything else", () => {
    const sentence = accountInUseSentence({ displayName: "Nama Sintetis", username: null });
    expect(sentence).toBe("Anda masuk sebagai Nama Sintetis.");
    expect(sentence).not.toContain("(");
  });
});
