import { useEffect, useState } from "react";

import { getSessionIdentity, type SessionIdentity } from "@/lib/auth";

/**
 * The app-shell rule (SQ-Hub docs/design/sq-core-app-shell.md, "Wajib untuk aplikasi baru"):
 * a refusal screen says which account is being refused, and how to change it.
 *
 * On 18 December 2026 the owner read a correct refusal as a bug, because the screen never said
 * that the session belonged to another account than the one at the gate. Display name and Akun SQ
 * username only — no NIP and no NIK on a refusal screen.
 */
export function accountInUseSentence(identity: Pick<SessionIdentity, "displayName" | "username">): string {
  return identity.username
    ? `Anda masuk sebagai ${identity.displayName} (${identity.username}).`
    : `Anda masuk sebagai ${identity.displayName}.`;
}

export const SWITCH_ACCOUNT_SENTENCE =
  "Untuk berpindah akun, buka menu akun di kanan atas, pilih Keluar, lalu masuk lagi dengan Akun SQ yang Anda maksud.";

export function AccountInUseNote({ className }: { className?: string }) {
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

  // Genuinely signed out: there is no account to name, and the sign-in page says the rest.
  if (!identity) return null;

  return (
    <p className={className ?? "mt-4 text-sm leading-6 text-muted-foreground"}>
      {accountInUseSentence(identity)} {SWITCH_ACCOUNT_SENTENCE}
    </p>
  );
}
