import { X } from "lucide-react";
import { useEffect, useState } from "react";

import {
  ACCOUNT_NOTICE_VISIBLE_MS,
  accountNoticeText,
  accountNoticeTitle,
  clearAccountNoticeCookie,
  hasAccountNotice,
} from "@/lib/accountNotice";
import { getSessionIdentity } from "@/lib/auth";

/**
 * SQ-GATE §5: shown once, above the page, after HCIS has followed a changed Akun SQ account.
 * It names the person of the new session and nothing else — no NIP, NIK, e-mail or username,
 * and no name at all when the account has no employee record. It closes on its own after eight seconds, and the cookie is dropped the moment it
 * is read, so a reload does not show it again.
 */
export function AccountChangedNotice() {
  const [shown, setShown] = useState(false);
  // Null is a real state here, not "not loaded yet": an account with no employee record has no
  // name the notice is allowed to show, and the notice still appears, worded generically.
  const [directoryName, setDirectoryName] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (typeof document === "undefined" || !hasAccountNotice(document.cookie)) return;
    clearAccountNoticeCookie();
    let active = true;
    void getSessionIdentity().then((identity) => {
      if (!active) return;
      setDirectoryName(identity?.directoryName ?? null);
      setShown(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(() => setDismissed(true), ACCOUNT_NOTICE_VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [shown]);

  if (!shown || dismissed) return null;

  return (
    <div
      role="status"
      className="mb-4 flex items-start gap-3 rounded-2xl border border-brand-primary/25 bg-brand-primary-pale px-4 py-3 text-sm leading-6 text-brand-primary-deep"
    >
      <p className="min-w-0 flex-1">
        <strong className="font-bold">{accountNoticeTitle(directoryName)}</strong>{" "}
        {accountNoticeText()}
      </p>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label="Tutup pemberitahuan"
        className="-mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-brand-primary-deep hover:bg-brand-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
