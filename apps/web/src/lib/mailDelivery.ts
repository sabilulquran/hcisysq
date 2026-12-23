/** HUB-IMPL-028 §5: bentuk satu baris catatan kiriman surel milik Akun SQ, apa adanya. */
export interface KirimanSurel {
  id: string;
  kind: "activation" | "email_verification" | "test";
  toMasked: string;
  transport: "smtp" | "keycloak" | "log";
  status: "sent" | "rejected" | "failed" | "handed_to_keycloak";
  serverReply: string | null;
  errorCode: string | null;
  occurredAt: string;
}
