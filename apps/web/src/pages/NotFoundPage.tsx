import { FileQuestion } from "lucide-react";
import { useEffect, useState } from "react";

import { AccountInUseNote } from "@/components/shell/AccountInUseNote";
import { CoreShell } from "@/layouts/CoreShell";
import { getSessionIdentity, type SessionIdentity } from "@/lib/auth";

/**
 * HCIS answers a page that an account may not open with this screen, so it is a refusal screen
 * and the app-shell rule applies to it (SQ-Hub docs/design/sq-core-app-shell.md, "Wajib untuk
 * aplikasi baru"): the launcher and the account menu are here as on every other screen — the way
 * back to the other applications must not disappear exactly where someone is stuck — and the
 * screen says which account is being refused and how to change it.
 */
export function NotFoundPage() {
  const [identity, setIdentity] = useState<SessionIdentity | null>(null);

  useEffect(() => {
    let active = true;
    void getSessionIdentity().then((value) => {
      if (active) setIdentity(value);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <CoreShell
      space="workspace"
      canSwitchSpace={false}
      // The launcher never depends on an access check, so it is drawn whether or not the
      // session route answered. The account menu follows the name as soon as it arrives.
      user={{
        name: identity?.displayName ?? "Akun SQ",
        initials: (identity?.displayName ?? "SQ").slice(0, 2).toUpperCase(),
        detail: identity?.username ?? "Sesi HCIS",
        roles: [],
      }}
      unreadNotifications={null}
      navigation={[]}
      mobileItems={[]}
    >
      <section className="mx-auto w-full max-w-lg rounded-3xl border border-border/70 bg-surface-raised p-7 text-center shadow-[var(--shadow-soft)] sm:p-9">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-primary-pale text-brand-primary-deep">
          <FileQuestion className="h-6 w-6" aria-hidden="true" />
        </span>
        <p className="sq-eyebrow mt-5 text-brand-primary-deep">404</p>
        <h1 className="mt-2 font-display text-2xl font-bold text-brand-heading">Halaman tidak tersedia</h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          Halaman ini tidak ditemukan atau tidak tersedia untuk akun Anda.
        </p>
        <AccountInUseNote />
        <a
          href="/"
          className="mt-6 inline-flex h-10 items-center rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-foreground"
        >
          Kembali
        </a>
      </section>
    </CoreShell>
  );
}
