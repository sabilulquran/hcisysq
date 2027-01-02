// ORG-012 D-20 (keputusan owner 2027-01-02): a committee completes by itself the day after its
// end date. A small loop inside the API process, behind the same switch as the NOTIF-003 reminder
// engine (MEETING_RUNNER_ENABLED=1, never in tests, never in a release candidate).
//
// Safe to run twice and from two processes: each committee is completed in its own transaction,
// under its row lock, after the status and the end date are read again. An HC edit that extends
// the end date a moment earlier therefore wins, and one that arrives a moment later is answered
// 409 like any write on a finished committee.

import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";

import type { ApiConfig } from "../../config/env.js";
import { jakartaDate } from "../documents/service.js";
import { completeCommittee } from "./routes.js";

/** A pass completes at most this many; the rest wait for the next pass, five minutes later. */
const BATCH = 50;

export interface CommitteeCloserLog {
  error: (object: unknown, message: string) => void;
}

/**
 * Completes every `ACTIVE` committee whose end date is before `todayOn` (a Jakarta calendar date).
 * Returns how many were completed. One committee that fails is logged and skipped; the others in
 * the pass are still completed.
 */
export async function completeExpiredCommittees(
  pool: Pool,
  todayOn: string = jakartaDate(new Date()),
  log: CommitteeCloserLog = { error: () => {} },
): Promise<number> {
  const due = await pool.query<{ id: string }>(
    `SELECT id FROM committees
      WHERE status = 'ACTIVE' AND end_on < $1::date
      ORDER BY end_on, id
      LIMIT $2`,
    [todayOn, BATCH],
  );
  let completed = 0;
  for (const { id } of due.rows) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const locked = await client.query<{ name: string; endOn: string }>(
        `SELECT name, to_char(end_on, 'YYYY-MM-DD') AS "endOn"
           FROM committees
          WHERE id = $1 AND status = 'ACTIVE' AND end_on < $2::date
          FOR UPDATE SKIP LOCKED`,
        [id, todayOn],
      );
      const committee = locked.rows[0];
      if (committee) {
        await completeCommittee(client, { id, name: committee.name, endOn: committee.endOn }, null);
        completed += 1;
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      // The error's class or SQLSTATE only: a database message can quote row values.
      const sqlState = (error as { code?: unknown }).code;
      log.error(
        { committeeId: id, error: typeof sqlState === "string" ? `sqlstate_${sqlState}` : error instanceof Error ? error.name : "unknown" },
        "committee could not be completed automatically",
      );
    } finally {
      client.release();
    }
  }
  return completed;
}

export class CommitteeCloser {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  constructor(private readonly pool: Pool, private readonly log: CommitteeCloserLog = { error: () => {} }) {}

  start(intervalMs = 5 * 60_000) {
    if (this.timer) return;
    const run = () => {
      if (this.running) return;
      this.running = completeExpiredCommittees(this.pool, undefined, this.log)
        .catch((error: unknown) => this.log.error({ error: error instanceof Error ? error.name : typeof error }, "committee closer pass failed"))
        .finally(() => { this.running = null; });
    };
    this.timer = setInterval(run, intervalMs);
    this.timer.unref();
    setTimeout(run, 11_000).unref();
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running;
  }
}

/** Starts with the server (not in tests, not in a release candidate), stops on close. */
export function registerCommitteeCloser(app: FastifyInstance, pool: Pool, config: ApiConfig) {
  if (config.NODE_ENV === "test" || config.MEETING_RUNNER_ENABLED !== "1") return null;
  const closer = new CommitteeCloser(pool, app.log);
  app.addHook("onReady", async () => closer.start());
  app.addHook("onClose", async () => closer.stop());
  return closer;
}
