// ORG-017 Paket 3: penyimpanan "Informasi organisasi".
// Spesifikasi: docs/domain/organization-information.md §5-§7.
//
// Polanya HELP-001: satu baris per subjek, satu baris riwayat per versi, dan jejak audit sendiri.
// Yang menulis selalu orang lewat layar atau impor; tidak ada jalur seed dan tidak ada jalur CLI.

import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";

import { isEffective } from "./jakarta-date.js";
import {
  InformationError,
  type InformationContent,
  type InformationScope,
  type InformationStatus,
  isContentEmpty,
  normalizeContent,
} from "./organization-information.js";
import type { OrganizationSnapshot } from "./domain.js";

type QueryTarget = Pool | PoolClient;

export interface InformationRecord {
  id: string;
  scope: InformationScope;
  subjectKey: string | null;
  status: InformationStatus;
  /** Naskah kerja: yang dibuka layar pengisian. */
  content: InformationContent;
  /** Naskah yang dibaca pegawai. Null selama belum pernah diterbitkan. */
  publishedContent: InformationContent | null;
  /** Benar bila naskah kerja berbeda dari naskah terbit; layar menandainya "Draf belum terbit". */
  hasUnpublishedChanges: boolean;
  version: number;
  publishedAt: string | null;
  updatedAt: string;
}

export interface InformationSubject {
  /** stable_key unit atau jabatan; null hanya untuk yayasan. */
  key: string | null;
  name: string;
  /** Unit induk untuk UNIT, atau nama unit untuk POSITION; membantu membedakan nama yang sama. */
  context: string | null;
  status: InformationStatus | "EMPTY";
  updatedAt: string | null;
}

export interface InformationRevision {
  version: number;
  status: InformationStatus;
  changeNote: string | null;
  origin: "SCREEN" | "IMPORT";
  actorAccountId: string | null;
  createdAt: string;
}

interface InformationRow {
  id: string;
  scope: InformationScope;
  subject_key: string | null;
  status: InformationStatus;
  content: unknown;
  published_content: unknown;
  version: number;
  published_at: Date | null;
  updated_at: Date;
}

function toRecord(row: InformationRow): InformationRecord {
  // Baris lama tetap dibaca lewat normalizeContent, jadi bidang baru muncul kosong, bukan undefined.
  const content = normalizeContent(row.scope, row.content);
  const publishedContent = row.published_content === null || row.published_content === undefined
    ? null : normalizeContent(row.scope, row.published_content);
  return {
    id: row.id,
    scope: row.scope,
    subjectKey: row.subject_key,
    status: row.status,
    content,
    publishedContent,
    hasUnpublishedChanges: publishedContent !== null
      && JSON.stringify(content) !== JSON.stringify(publishedContent),
    version: row.version,
    publishedAt: row.published_at ? row.published_at.toISOString() : null,
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function readInformation(
  db: QueryTarget, scope: InformationScope, subjectKey: string | null,
): Promise<InformationRecord | null> {
  const { rows } = await db.query<InformationRow>(
    `SELECT id, scope, subject_key, status, content, published_content, version, published_at, updated_at
       FROM organization_information
      WHERE scope = $1 AND subject_key IS NOT DISTINCT FROM $2`,
    [scope, subjectKey],
  );
  return rows[0] ? toRecord(rows[0]) : null;
}

/**
 * Naskah TERBIT satu jenis. `subjectKey` menyaring di database: layar pegawai hanya butuh satu
 * unit dan satu jabatan, dan server ini sebuah ponsel — tidak ada alasan menarik seluruh uraian
 * jabatan yayasan, apalagi naskah kerjanya yang belum terbit, pada tiap permintaan.
 */
export async function readPublishedByScope(
  db: QueryTarget, scope: InformationScope, subjectKey?: string | null,
): Promise<Map<string | null, InformationRecord>> {
  const filtered = subjectKey !== undefined;
  const { rows } = await db.query<InformationRow>(
    `SELECT id, scope, subject_key, status, published_content AS content, published_content,
            version, published_at, updated_at
       FROM organization_information
      WHERE scope = $1 AND status = 'PUBLISHED'
        ${filtered ? "AND subject_key IS NOT DISTINCT FROM $2" : ""}`,
    filtered ? [scope, subjectKey] : [scope],
  );
  return new Map(rows.map((row) => [row.subject_key, toRecord(row)]));
}

/**
 * Daftar subjek yang boleh diisi: unit dan jabatan pada bagan yang sedang terbit. Daftar ini yang
 * membuat impor tidak bisa menciptakan unit atau jabatan baru — baris di luar daftar ditolak.
 */
export function subjectsFromSnapshot(
  snapshot: OrganizationSnapshot, scope: "UNIT" | "POSITION", asOf: string,
): Array<{ key: string; name: string; context: string | null }> {
  const live = <T extends { active: boolean; effectiveFrom: string; effectiveTo: string | null }>(item: T) =>
    item.active && isEffective(item.effectiveFrom, item.effectiveTo, asOf);
  const nodes = snapshot.nodes.filter(live);
  const nodeName = new Map(nodes.map((node) => [node.stableKey, node.name]));
  if (scope === "UNIT") {
    return nodes
      .map((node) => ({
        key: node.stableKey,
        name: node.name,
        context: node.parentNodeKey ? nodeName.get(node.parentNodeKey) ?? null : null,
      }))
      .sort((left, right) => left.name.localeCompare(right.name, "id"));
  }
  return snapshot.positions
    .filter(live)
    .map((position) => ({
      key: position.stableKey,
      name: position.title,
      context: nodeName.get(position.nodeKey) ?? null,
    }))
    .sort((left, right) => left.name.localeCompare(right.name, "id")
      || (left.context ?? "").localeCompare(right.context ?? "", "id"));
}

/** Gabungkan daftar subjek dengan status isinya, supaya layar bisa menandai "Belum diisi". */
export function mergeSubjectStatus(
  subjects: Array<{ key: string; name: string; context: string | null }>,
  records: Map<string | null, InformationRecord>,
): InformationSubject[] {
  return subjects.map((subject) => {
    const record = records.get(subject.key);
    return {
      key: subject.key,
      name: subject.name,
      context: subject.context,
      status: record ? record.status : "EMPTY",
      updatedAt: record ? record.updatedAt : null,
    };
  });
}

export async function readAllByScope(
  db: QueryTarget, scope: InformationScope,
): Promise<Map<string | null, InformationRecord>> {
  const { rows } = await db.query<InformationRow>(
    `SELECT id, scope, subject_key, status, content, published_content, version, published_at, updated_at
       FROM organization_information WHERE scope = $1`,
    [scope],
  );
  return new Map(rows.map((row) => [row.subject_key, toRecord(row)]));
}

export interface WriteInput {
  scope: InformationScope;
  subjectKey: string | null;
  content: unknown;
  /** Versi yang dilihat penulis. Null berarti barisnya memang belum ada. */
  expectedVersion: number | null;
  changeNote: string | null;
  publish: boolean;
  origin: "SCREEN" | "IMPORT";
  actorAccountId: string;
}

export async function writeAudit(
  db: QueryTarget,
  event: {
    eventType: string;
    informationId: string | null;
    scope: InformationScope | null;
    subjectKey: string | null;
    actorAccountId: string | null;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO organization_information_audit_events
       (id, event_type, information_id, scope, subject_key, actor_account_id, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      randomUUID(), event.eventType, event.informationId, event.scope, event.subjectKey,
      event.actorAccountId, JSON.stringify(event.metadata ?? {}),
    ],
  );
}

/** Simpan satu subjek, di dalam transaksi pemanggil. Mengembalikan baris sesudah ditulis. */
export async function writeInformationIn(
  client: PoolClient, input: WriteInput,
): Promise<InformationRecord> {
  const content = normalizeContent(input.scope, input.content);
  if (input.publish && isContentEmpty(input.scope, content)) {
    throw new InformationError(422, "INFORMATION_EMPTY", "Isi masih kosong, jadi belum bisa diterbitkan.");
  }
  // FOR UPDATE: dua penulis pada subjek yang sama berbaris, bukan saling menimpa diam-diam.
  const { rows: existingRows } = await client.query<InformationRow>(
    `SELECT id, scope, subject_key, status, content, published_content, version, published_at, updated_at
       FROM organization_information
      WHERE scope = $1 AND subject_key IS NOT DISTINCT FROM $2
      FOR UPDATE`,
    [input.scope, input.subjectKey],
  );
  const existing = existingRows[0] ? toRecord(existingRows[0]) : null;
  if ((existing?.version ?? null) !== (input.expectedVersion ?? null)) {
    throw new InformationError(
      409, "INFORMATION_VERSION_CONFLICT",
      "Isi ini sudah diubah orang lain. Muat ulang halaman lalu ulangi perubahan Anda.",
    );
  }

  // Menyimpan draf di atas isi yang sudah terbit tidak menurunkan statusnya dan tidak menyentuh
  // naskah terbitnya: yang dibaca pegawai berubah hanya ketika seseorang menekan Terbitkan.
  // Spesifikasi §6 D-06.
  const status: InformationStatus = input.publish
    ? "PUBLISHED"
    : existing?.status === "PUBLISHED" ? "PUBLISHED" : "DRAFT";
  const version = (existing?.version ?? 0) + 1;
  const id = existing?.id ?? randomUUID();
  const payload = JSON.stringify(content);

  if (existing) {
    await client.query(
      `UPDATE organization_information
          SET content = $2::jsonb, status = $3, version = $4,
              updated_by_account_id = $5,
              published_content = CASE WHEN $6 THEN $2::jsonb ELSE published_content END,
              published_at = CASE WHEN $6 THEN now() ELSE published_at END,
              updated_at = now()
        WHERE id = $1`,
      [id, payload, status, version, input.actorAccountId, input.publish],
    );
  } else {
    try {
      await client.query(
        `INSERT INTO organization_information
           (id, scope, subject_key, status, content, published_content, version,
            created_by_account_id, updated_by_account_id, published_at)
         VALUES ($1, $2, $3, $4, $5::jsonb,
                 CASE WHEN $8 THEN $5::jsonb ELSE NULL END, $6, $7, $7,
                 CASE WHEN $8 THEN now() ELSE NULL END)`,
        [id, input.scope, input.subjectKey, status, payload, version, input.actorAccountId, input.publish],
      );
    } catch (error) {
      // `FOR UPDATE` tidak bisa mengunci baris yang belum ada, jadi dua pengisi yang menyimpan
      // subjek yang sama untuk pertama kalinya sama-sama melihat "belum ada". Yang kalah
      // mendapat jawaban yang sama dengan bentrok versi biasa, bukan 500.
      if ((error as { code?: string }).code === "23505") {
        throw new InformationError(
          409, "INFORMATION_VERSION_CONFLICT",
          "Isi ini baru saja dibuat orang lain. Muat ulang halaman lalu ulangi perubahan Anda.",
        );
      }
      throw error;
    }
  }

  await client.query(
    `INSERT INTO organization_information_revisions
       (id, information_id, version, scope, subject_key, status, content, published,
        change_note, origin, actor_account_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11)`,
    [
      randomUUID(), id, version, input.scope, input.subjectKey, status, payload, input.publish,
      input.changeNote, input.origin, input.actorAccountId,
    ],
  );

  await writeAudit(client, {
    eventType: input.publish ? "INFORMATION_PUBLISHED" : "INFORMATION_DRAFT_SAVED",
    informationId: id,
    scope: input.scope,
    subjectKey: input.subjectKey,
    actorAccountId: input.actorAccountId,
    metadata: { version, origin: input.origin },
  });

  const written = await readInformation(client, input.scope, input.subjectKey);
  if (!written) throw new InformationError(500, "INFORMATION_WRITE_LOST", "Penyimpanan gagal.");
  return written;
}

export async function writeInformation(pool: Pool, input: WriteInput): Promise<InformationRecord> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const record = await writeInformationIn(client, input);
    await client.query("COMMIT");
    return record;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** Tarik kembali isi yang terbit. Isinya tetap tersimpan sebagai arsip, tidak dihapus. */
export async function archiveInformation(
  pool: Pool, scope: InformationScope, subjectKey: string | null, actorAccountId: string,
  expectedVersion?: number | null,
): Promise<InformationRecord> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<InformationRow>(
      `SELECT id, scope, subject_key, status, content, published_content, version, published_at, updated_at
         FROM organization_information
        WHERE scope = $1 AND subject_key IS NOT DISTINCT FROM $2
        FOR UPDATE`,
      [scope, subjectKey],
    );
    const existing = rows[0] ? toRecord(rows[0]) : null;
    if (!existing) {
      throw new InformationError(404, "INFORMATION_NOT_FOUND", "Isi ini belum pernah disimpan.");
    }
    // Menarik isi dari pegawai sama menentukannya dengan menulisnya, jadi penjaganya sama: layar
    // yang kedaluwarsa tidak boleh membatalkan terbitan yang baru saja dilakukan orang lain.
    if (expectedVersion != null && existing.version !== expectedVersion) {
      throw new InformationError(
        409, "INFORMATION_VERSION_CONFLICT",
        "Isi ini sudah diubah orang lain. Muat ulang halaman lalu ulangi perubahan Anda.",
      );
    }
    const version = existing.version + 1;
    await client.query(
      `UPDATE organization_information
          SET status = 'ARCHIVED', version = $2, archived_at = now(),
              updated_by_account_id = $3, updated_at = now()
        WHERE id = $1`,
      [existing.id, version, actorAccountId],
    );
    await client.query(
      `INSERT INTO organization_information_revisions
         (id, information_id, version, scope, subject_key, status, content, published,
          change_note, origin, actor_account_id)
       VALUES ($1, $2, $3, $4, $5, 'ARCHIVED', $6::jsonb, false, NULL, 'SCREEN', $7)`,
      [randomUUID(), existing.id, version, scope, subjectKey, JSON.stringify(existing.content), actorAccountId],
    );
    await writeAudit(client, {
      eventType: "INFORMATION_ARCHIVED",
      informationId: existing.id, scope, subjectKey, actorAccountId, metadata: { version },
    });
    await client.query("COMMIT");
    const archived = await readInformation(pool, scope, subjectKey);
    if (!archived) throw new InformationError(500, "INFORMATION_WRITE_LOST", "Penyimpanan gagal.");
    return archived;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function readRevisions(
  db: QueryTarget, scope: InformationScope, subjectKey: string | null, limit: number,
): Promise<InformationRevision[]> {
  const { rows } = await db.query<{
    version: number; status: InformationStatus; change_note: string | null;
    origin: "SCREEN" | "IMPORT"; actor_account_id: string | null; created_at: Date;
  }>(
    `SELECT revision.version, revision.status, revision.change_note, revision.origin,
            revision.actor_account_id, revision.created_at
       FROM organization_information_revisions revision
       JOIN organization_information information ON information.id = revision.information_id
      WHERE information.scope = $1 AND information.subject_key IS NOT DISTINCT FROM $2
      ORDER BY revision.version DESC
      LIMIT $3`,
    [scope, subjectKey, limit],
  );
  return rows.map((row) => ({
    version: row.version,
    status: row.status,
    changeNote: row.change_note,
    origin: row.origin,
    actorAccountId: row.actor_account_id,
    createdAt: row.created_at.toISOString(),
  }));
}
