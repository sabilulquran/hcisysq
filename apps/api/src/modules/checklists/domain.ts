// EMP-014 pure rules: the reminder schedule (A-06), labels, and the WhatsApp text.
// Spec: docs/domain/onboarding-exit-checklist.md §5, §7. The assignment rules themselves live in
// engine.ts, byte-identical with Kerja SQ (SQ Hub ADR-0016 D1).

import { formatJakartaDate } from "../reminders/domain.js";
import { dueState, type AssignmentKind, type FallbackReason } from "./engine.js";

export const CHECKLIST_PURPOSES = ["ONBOARDING", "EXIT", "HANDOVER"] as const;
export type ChecklistPurpose = (typeof CHECKLIST_PURPOSES)[number];
export const RUN_STATUSES = ["OPEN", "COMPLETED", "CANCELLED"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export const TASK_STATUSES = ["OPEN", "DONE", "SKIPPED", "CANCELLED"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** EMP-014 §3 (ADR-0016 D7): the employment actions that start a checklist. */
export const TRIGGER_ACTION_TYPES = ["HIRE", "TERMINATION", "TRANSFER", "PROMOTION", "DEMOTION"] as const;

export const PURPOSE_LABEL: Record<ChecklistPurpose, string> = {
  ONBOARDING: "Pegawai baru",
  EXIT: "Pegawai keluar",
  HANDOVER: "Serah terima jabatan",
};

/** NULL kind: the checklist owner's own task (EMP-014 §4). */
export const ASSIGNMENT_LABEL: Record<AssignmentKind | "OWNER", string> = {
  PERSON: "Orang tertentu",
  POSITION: "Pemegang jabatan",
  UNIT: "Pimpinan unit",
  SUBJECT_MANAGER: "Atasan langsung",
  SUBJECT: "Pegawai yang bersangkutan",
  OWNER: "Petugas HC pencatat",
};

export const FALLBACK_LABEL: Record<FallbackReason, string> = {
  PERSON_INACTIVE: "orangnya tidak aktif",
  POSITION_VACANT: "jabatannya kosong",
  UNIT_WITHOUT_LEADER: "unitnya tidak punya pimpinan",
  NO_MANAGER: "atasannya tidak tercatat",
  NO_SUBJECT: "tidak ada pegawai yang bersangkutan",
  NOT_ELIGIBLE: "orangnya tidak aktif",
  RULE_INVALID: "aturan penugasannya tidak sah",
};

/** A-06: reminders are made from 07:00 WIB, inside the NOTIF-003 send window. */
export const REMINDER_HOUR = 7;

export type ReminderEvent = "DUE_TODAY" | "OVERDUE" | "OWNER_OVERDUE";

function daysLate(due: string, today: string): number {
  return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${due}T00:00:00Z`)) / 86_400_000);
}

/** A-06: the assignee hears about an overdue task for at most four weeks (H+1, H+8, H+15, H+22). */
export const OVERDUE_REMINDER_WEEKS = 4;

/**
 * A-06: what an open task asks for on `today` (WIB). On its due date, the assignee once. Once
 * overdue, the assignee once per overdue week for four weeks (H+1, H+8, H+15, H+22) and the owner
 * once. A week is a bucket, not a day, so a runner that was down on H+1 still reminds on H+2.
 */
export function remindersDue(due: string | null, today: string): Array<{ event: ReminderEvent; periodKey: string }> {
  const state = dueState(due, today);
  if (state === "DUE_TODAY") return [{ event: "DUE_TODAY", periodKey: today }];
  if (state !== "OVERDUE" || due === null) return [];
  const week = Math.floor((daysLate(due, today) - 1) / 7);
  const owner = { event: "OWNER_OVERDUE" as const, periodKey: "once" };
  return week < OVERDUE_REMINDER_WEEKS ? [{ event: "OVERDUE", periodKey: `w${week}` }, owner] : [owner];
}

export interface ReminderFacts {
  title: string;
  checklistName: string;
  subjectName: string;
  dueOn: string;
  assigneeName: string | null;
  link: string | null;
}

export function reminderTitle(event: ReminderEvent): string {
  if (event === "DUE_TODAY") return "Tugas checklist jatuh tempo hari ini";
  if (event === "OVERDUE") return "Tugas checklist lewat tenggat";
  return "Tugas checklist yang Anda catat lewat tenggat";
}

export function reminderBody(event: ReminderEvent, facts: Omit<ReminderFacts, "link">): string {
  const about = `"${facts.checklistName}" untuk ${facts.subjectName}`;
  if (event === "DUE_TODAY") return `${facts.title} — ${about}, tenggat hari ini.`;
  if (event === "OVERDUE") return `${facts.title} — ${about}, tenggat ${formatJakartaDate(facts.dueOn)}.`;
  return `${facts.title} — ${about}, tenggat ${formatJakartaDate(facts.dueOn)}, penanggung jawab ${facts.assigneeName ?? "belum ada"}.`;
}

/** The WhatsApp text (EMP-014 §7). Names and dates only: no employee number, no reason for leaving. */
export function whatsappText(event: ReminderEvent, facts: ReminderFacts): string {
  const lines = [
    "Assalamu'alaikum.",
    "",
    `${reminderTitle(event)}:`,
    `*${facts.title}*`,
    `Checklist: ${facts.checklistName} — ${facts.subjectName}`,
    `Tenggat: ${formatJakartaDate(facts.dueOn)}`,
  ];
  if (event === "OWNER_OVERDUE") lines.push(`Penanggung jawab: ${facts.assigneeName ?? "belum ada"}`);
  lines.push("");
  lines.push(facts.link
    ? `Buka dan tandai selesai di HCIS: ${facts.link}`
    : "Bila sudah selesai, tandai di HCIS atau sampaikan kepada petugas HC.");
  return lines.join("\n");
}
