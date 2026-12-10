import { z } from "zod";

export const ORGANIZATION_DIRECTORY_SCHEMA_VERSION = "hcis-organization-directory.v1";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const sha256Version = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const unitId = z.string().regex(/^hcis:org-node:[0-9a-f-]{36}$/);
const positionId = z.string().regex(/^hcis:org-position:[0-9a-f-]{36}$/);
const personId = z.string().regex(/^hcis:employee:[0-9a-f-]{36}$/);

export const organizationDirectoryUnitSchema = z.object({
  id: unitId,
  name: z.string().trim().min(1),
  nodeType: z.string().trim().min(1),
  parentUnitId: unitId.nullable(),
  active: z.boolean(),
  effectiveFrom: isoDate,
  effectiveTo: isoDate.nullable(),
}).strict();

export const organizationDirectoryPositionSchema = z.object({
  id: positionId,
  unitId,
  title: z.string().trim().min(1),
  parentPositionId: positionId.nullable(),
  active: z.boolean(),
  effectiveFrom: isoDate,
  effectiveTo: isoDate.nullable(),
}).strict();

export const organizationDirectoryIdentityRefSchema = z.object({
  issuer: z.string().url(),
  subject: z.string().min(1),
}).strict();

export const organizationDirectoryPersonSchema = z.object({
  id: personId,
  employeeNumber: z.string().trim().min(1),
  displayName: z.string().trim().min(1),
  active: z.boolean(),
  employmentStatus: z.string().nullable(),
  startedOn: isoDate.nullable(),
  endedOn: isoDate.nullable(),
  currentPrimaryUnitId: unitId.nullable(),
  structuralPositionIds: z.array(positionId),
  primaryStructuralPositionId: positionId.nullable(),
  identityRefs: z.array(organizationDirectoryIdentityRefSchema),
  /**
   * KERJA-IMPL-002 §7.1 (keputusan owner 10 Desember 2026): nomor WhatsApp pegawai, supaya
   * aplikasi yang mengirim pesan tidak perlu menyimpan buku nomornya sendiri. HCIS tetap
   * pemiliknya. Hanya dipancarkan ketika HCIS_DIRECTORY_PUBLISH_WHATSAPP=1.
   *
   * Sengaja TIDAK dikunci ke E.164 di sini, dan jangan dirapikan jadi regex. Produsen di repo
   * ini memang tidak akan pernah memancarkan bentuk lain — normalizeWhatsAppNumber() sudah
   * mengembalikan null untuk apa pun yang bukan nomor Indonesia. Yang dijaga kelonggaran ini
   * adalah pembacanya: skema ini `.strict()` dan dipakai juga di sisi SQ Hub, di mana satu
   * medan yang gagal menolak SELURUH snapshot, bukan satu orang. Begitu HCIS suatu hari
   * memancarkan nomor luar negeri, atau sebuah versi yang lebih longgar berbicara dengan
   * pembaca lama, kegagalannya harus seukuran satu orang kehilangan satu pesan — bukan setiap
   * aplikasi kehilangan Direktori dan fakta organisasinya ikut basi.
   *
   * Opsional, bukan wajib: snapshot dari HCIS yang belum memancarkannya harus tetap sah.
   */
  whatsappNumber: z.string().trim().max(40).nullable().optional(),
}).strict();

export const organizationDirectorySnapshotSchema = z.object({
  schemaVersion: z.literal(ORGANIZATION_DIRECTORY_SCHEMA_VERSION),
  source: z.object({
    system: z.literal("hcis"),
    snapshotId: z.string().uuid(),
    effectiveOn: isoDate,
    publishedAt: z.string().datetime(),
    createdAt: z.string().datetime(),
  }).strict(),
  asOf: isoDate,
  version: sha256Version,
  generatedAt: z.string().datetime(),
  counts: z.object({
    units: z.number().int().nonnegative(),
    positions: z.number().int().nonnegative(),
    people: z.number().int().nonnegative(),
  }).strict(),
  units: z.array(organizationDirectoryUnitSchema),
  positions: z.array(organizationDirectoryPositionSchema),
  people: z.array(organizationDirectoryPersonSchema),
}).strict();

export type OrganizationDirectorySnapshot = z.infer<typeof organizationDirectorySnapshotSchema>;
export type OrganizationDirectoryUnit = z.infer<typeof organizationDirectoryUnitSchema>;
export type OrganizationDirectoryPosition = z.infer<typeof organizationDirectoryPositionSchema>;
export type OrganizationDirectoryPerson = z.infer<typeof organizationDirectoryPersonSchema>;
