// EMP-014 §3, §5, §7: the checklist runner. A 60-second loop inside the API process, behind the
// same switch as the CAL-001 meeting runner and the NOTIF-003 reminder engine
// (MEETING_RUNNER_ENABLED=1, never in tests). One pass:
//   1. starts checklists for newly recorded employment actions, and cancels those whose action
//      was reversed;
//   2. asks Aset SQ whether a leaving person still holds assets (only when ASET_SQ_* is set);
//   3. makes the due-today and overdue reminders (from 07:00 WIB, at most every 15 minutes);
//   4. hands queued WhatsApp reminders to Kirim SQ, like CAL-001: rows are claimed with a lease,
//      Kirim SQ is called outside any transaction, and a retry reuses the idempotency key.

import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";

import type { ApiConfig } from "../../config/env.js";
import { publicOrigin } from "../auth/csrf.js";
import type { PersonCustodyReader } from "../employee-assets/aset-sq-client.js";
import { createPersonCustodyReader } from "../employee-assets/routes.js";
import { retryDelayMs } from "../meetings/domain.js";
import {
  createWhatsAppSender,
  normalizeWhatsAppNumber,
  whatsappAllowlist,
  WhatsAppRejectedError,
  WhatsAppRetryableError,
  type WhatsAppSender,
} from "../meetings/whatsapp.js";
import { jakartaClock } from "../reminders/domain.js";
import { whatsappText, type ReminderEvent } from "./domain.js";
import { ChecklistService, runHref, SELF_HREF } from "./service.js";

export interface ChecklistRunnerOptions {
  device?: string | undefined;
  /** CAL-001 K-17: real WhatsApp only to these NIPs while HCIS is not live to staff; null lifts it. */
  allowlist: ReadonlySet<string> | null;
  /** `https://hcis…` for the link in a message; null leaves the link out. */
  origin: string | null;
  /** Aset SQ person custody; null when ASET_SQ_* is not configured (the task stays manual). */
  custody: PersonCustodyReader | null;
  now?: () => Date;
}

export interface ChecklistTickResult {
  started: number;
  cancelled: number;
  cleared: number;
  reminders: number;
  delivered: number;
}

const CLAIM_LEASE = "5 minutes";
const DELIVERY_BATCH = 5;
const REMINDER_EVERY_MS = 15 * 60_000;
/** A start that failed waits 1, 2, 4 … minutes (at most an hour) before it is tried again. */
const START_BACKOFF_MAX_MS = 60 * 60_000;

type Phase = "start" | "cancel" | "clearance" | "reminders" | "delivery";

export class ChecklistRunner {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;
  private lastReminderPass = 0;
  /** Starts that failed, by action: kept out of the queue until their retry time. */
  private readonly startFailures = new Map<string, { count: number; retryAt: number }>();
  readonly service: ChecklistService;

  constructor(
    private readonly pool: Pool,
    private readonly sender: WhatsAppSender,
    private readonly options: ChecklistRunnerOptions,
    private readonly log: { error: (object: unknown, message: string) => void; warn?: (object: unknown, message: string) => void } = { error: () => {} },
  ) {
    this.service = new ChecklistService(pool);
  }

  private now() {
    return this.options.now?.() ?? new Date();
  }

  /** Each phase stands alone: one that fails is logged and the rest of the pass still runs. */
  private async phase(name: Phase, work: () => Promise<number>): Promise<number> {
    try {
      return await work();
    } catch (error) {
      this.log.error({ err: error, phase: name }, "checklist runner phase failed");
      return 0;
    }
  }

  async tick(): Promise<ChecklistTickResult> {
    const now = this.now();
    const started = await this.phase("start", () => this.startPending(now.getTime()));
    const cancelled = await this.phase("cancel", () => this.service.cancelReversed());
    const cleared = await this.phase("clearance", () => this.checkClearance());
    let reminders = 0;
    if (now.getTime() - this.lastReminderPass >= REMINDER_EVERY_MS) {
      // Counted as a pass even when it fails, so a bad row is retried every 15 minutes, not every tick.
      this.lastReminderPass = now.getTime();
      reminders = await this.phase("reminders", () => this.service.enqueueReminders(now));
    }
    const delivered = await this.phase("delivery", () => this.handOverReminders());
    return { started, cancelled, cleared, reminders, delivered };
  }

  /**
   * One checklist that cannot start must not hold up the others: it is logged, kept out of the
   * queue for a growing while, and tried again after that.
   */
  private async startPending(nowMs: number): Promise<number> {
    const waiting = [...this.startFailures].filter(([, failure]) => failure.retryAt > nowMs).map(([actionId]) => actionId);
    let started = 0;
    for (const pending of await this.service.pendingStarts(20, waiting)) {
      try {
        if (await this.service.start(pending.actionId, pending.templateId)) started += 1;
        this.startFailures.delete(pending.actionId);
      } catch (error) {
        const count = (this.startFailures.get(pending.actionId)?.count ?? 0) + 1;
        this.startFailures.set(pending.actionId, { count, retryAt: nowMs + Math.min(START_BACKOFF_MAX_MS, 60_000 * 2 ** (count - 1)) });
        this.log.error({ err: error, actionId: pending.actionId, templateId: pending.templateId, failures: count }, "checklist could not start");
      }
    }
    return started;
  }

  start(intervalMs = 60_000) {
    if (this.timer) return;
    const run = () => {
      if (this.running) return;
      this.running = this.tick()
        .catch((error: unknown) => this.log.error({ err: error }, "checklist runner tick failed"))
        .finally(() => { this.running = null; });
    };
    this.timer = setInterval(run, intervalMs);
    this.timer.unref();
    setTimeout(run, 7_000).unref();
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running;
  }

  /** §5: CLEAR closes the task; OUTSTANDING or an unreachable Aset SQ leaves it open for six hours. */
  async checkClearance(): Promise<number> {
    const custodyReader = this.options.custody;
    if (!custodyReader) return 0;
    let cleared = 0;
    for (const candidate of await this.service.clearanceCandidates(jakartaClock(this.now()).date)) {
      let custody: Awaited<ReturnType<PersonCustodyReader["read"]>>;
      try {
        custody = await custodyReader.read(candidate.employeeId);
      } catch (error) {
        // Short code only: no person reference or response body in the log.
        this.log.warn?.({ code: "CHECKLIST_ASET_SQ_UNAVAILABLE", error: error instanceof Error ? error.name : typeof error }, "Aset SQ clearance could not be read");
        await this.service.recordClearance(candidate.taskId, "UNAVAILABLE");
        continue;
      }
      // A failure here is HCIS's own database, not Aset SQ: it propagates to the phase and is logged as such.
      if (await this.service.recordClearance(candidate.taskId, custody.clearance, custody.counts.outstanding)) cleared += 1;
    }
    return cleared;
  }

  private async finish(id: string, status: string, fields: { messageId?: string | null; errorCode?: string | null; retryInMs?: number }) {
    await this.pool.query(
      `UPDATE checklist_reminders
          SET status = $2, kirim_message_id = COALESCE($3, kirim_message_id), error_code = $4,
              next_attempt_at = CASE WHEN $5::bigint IS NULL THEN next_attempt_at
                                     ELSE now() + ($5::bigint * interval '1 millisecond') END,
              updated_at = now()
        WHERE id = $1 AND status = 'QUEUED'`,
      [id, status, fields.messageId ?? null, fields.errorCode ?? null, fields.retryInMs ?? null],
    );
  }

  async handOverReminders(): Promise<number> {
    const claimed = await this.pool.query<{
      id: string; taskId: string; employeeId: string; event: ReminderEvent; idempotencyKey: string; attempts: number; expiresAt: Date;
    }>(
      `WITH due AS (
         SELECT id FROM checklist_reminders
          WHERE status = 'QUEUED' AND next_attempt_at <= now()
          ORDER BY next_attempt_at ASC, id ASC
          LIMIT $1
          FOR UPDATE SKIP LOCKED
       )
       UPDATE checklist_reminders reminder
          SET attempts = reminder.attempts + 1, next_attempt_at = now() + interval '${CLAIM_LEASE}', updated_at = now()
         FROM due WHERE reminder.id = due.id
       RETURNING reminder.id, reminder.run_task_id AS "taskId", reminder.employee_id AS "employeeId", reminder.event,
                 reminder.idempotency_key AS "idempotencyKey", reminder.attempts, reminder.expires_at AS "expiresAt"`,
      [DELIVERY_BATCH],
    );
    let delivered = 0;
    for (const row of claimed.rows) {
      if (await this.deliver(row)) delivered += 1;
    }
    return delivered;
  }

  private async deliver(row: {
    id: string; taskId: string; employeeId: string; event: ReminderEvent; idempotencyKey: string; attempts: number; expiresAt: Date;
  }) {
    const facts = (await this.pool.query<{
      title: string; dueOn: string | null; open: boolean; runId: string; checklistName: string; subjectName: string;
      assigneeName: string | null; phone: string | null; employeeNumber: string | null;
      stillTheirs: boolean; recipientActive: boolean;
    }>(
      `SELECT task.title, to_char(task.due_on, 'YYYY-MM-DD') AS "dueOn", (task.status = 'OPEN' AND run.status = 'OPEN') AS open,
              run.id AS "runId", template.name AS "checklistName", subject.full_name AS "subjectName",
              assignee.full_name AS "assigneeName", recipient.phone, recipient.employee_number AS "employeeNumber",
              (CASE WHEN $3 = 'OWNER_OVERDUE' THEN run.owner_employee_id ELSE task.assignee_employee_id END)
                IS NOT DISTINCT FROM recipient.id AS "stillTheirs",
              (recipient.status = 'active' AND recipient.removed_at IS NULL) AS "recipientActive"
         FROM checklist_run_tasks task
         JOIN checklist_runs run ON run.id = task.run_id
         JOIN checklist_templates template ON template.id = run.template_id
         JOIN employees subject ON subject.id = run.subject_employee_id
         LEFT JOIN employees assignee ON assignee.id = task.assignee_employee_id
         JOIN employees recipient ON recipient.id = $2
        WHERE task.id = $1`,
      [row.taskId, row.employeeId, row.event],
    )).rows[0];
    // Closed, cancelled, or handed to someone else since the reminder was made: it is not theirs to hear.
    if (!facts || !facts.open || !facts.dueOn || !facts.stillTheirs) {
      await this.finish(row.id, "SKIPPED", { errorCode: "superseded" });
      return false;
    }
    if (!facts.recipientActive) {
      await this.finish(row.id, "SKIPPED", { errorCode: "inactive" });
      return false;
    }
    if (row.expiresAt.getTime() <= this.now().getTime()) {
      await this.finish(row.id, "SKIPPED", { errorCode: "expired" });
      return false;
    }
    const to = normalizeWhatsAppNumber(facts.phone);
    if (!to) {
      await this.finish(row.id, "SKIPPED", { errorCode: "no_phone" });
      return false;
    }
    if (this.sender.name === "kirim" && this.options.allowlist
      && !(facts.employeeNumber && this.options.allowlist.has(facts.employeeNumber))) {
      await this.finish(row.id, "SKIPPED", { errorCode: "not_allowlisted" });
      return false;
    }
    const path = row.event === "OWNER_OVERDUE" ? runHref(facts.runId) : SELF_HREF;
    try {
      const result = await this.sender.send({
        device: this.options.device,
        to,
        text: whatsappText(row.event, {
          title: facts.title, checklistName: facts.checklistName, subjectName: facts.subjectName, dueOn: facts.dueOn,
          assigneeName: facts.assigneeName, link: this.options.origin ? `${this.options.origin}${path}` : null,
        }),
        expiresAt: row.expiresAt.toISOString(),
        ref: `chk:${row.taskId}:${row.event}`,
        idempotencyKey: row.idempotencyKey,
      });
      await this.finish(row.id, result.dryRun ? "DRY_RUN" : "HANDED_OVER", { messageId: result.id });
      return true;
    } catch (error) {
      const code = error instanceof WhatsAppRetryableError || error instanceof WhatsAppRejectedError ? error.code : "unexpected";
      if (error instanceof WhatsAppRejectedError) {
        await this.finish(row.id, "FAILED", { errorCode: code });
        return false;
      }
      if (!(error instanceof WhatsAppRetryableError)) {
        this.log.error({ error: error instanceof Error ? error.name : typeof error, reminderId: row.id }, "checklist WhatsApp hand-over failed unexpectedly");
      }
      const delay = retryDelayMs(row.attempts);
      if (delay === null) await this.finish(row.id, "FAILED", { errorCode: code });
      else await this.finish(row.id, "QUEUED", { errorCode: code, retryInMs: delay });
      return false;
    }
  }
}

/** Starts the runner with the server (not in tests), and stops it on close. */
export function registerChecklistRunner(app: FastifyInstance, pool: Pool, config: ApiConfig) {
  if (config.NODE_ENV === "test" || config.MEETING_RUNNER_ENABLED !== "1") return null;
  const sender = createWhatsAppSender(config, {
    log: (entry) => app.log.info({ whatsapp: entry }, "whatsapp dry run (adapter log)"),
  });
  const runner = new ChecklistRunner(
    pool,
    sender,
    {
      device: config.KIRIM_DEVICE_HCIS,
      origin: publicOrigin(config),
      allowlist: whatsappAllowlist(config),
      custody: createPersonCustodyReader(config),
    },
    app.log,
  );
  app.addHook("onReady", async () => runner.start());
  app.addHook("onClose", async () => runner.stop());
  return runner;
}
