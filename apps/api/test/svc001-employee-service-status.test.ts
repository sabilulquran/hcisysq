// SVC-001: keadaan layanan pegawai dibaca dari server, bukan dituliskan katalog layar.
//
// Audit kesiapan 2026-11-24 menemukan Uang Muka Dinas berlabel "Tersedia" di katalog Semua Layanan
// sementara server menjawab `409 TRIP_PER_DIEM_NOT_ACTIVE` untuk setiap perkiraan dan pengajuan.
// Uji ini menjaga satu hal: label datang dari gerbang yang sama dengan yang menolak permintaannya.

import { describe, expect, it } from "vitest";

import type { ApiConfig } from "../src/config/env.js";
import {
  employeeServiceStatuses,
  type EmployeeServiceStatus,
} from "../src/modules/services/employee-service-routes.js";

/**
 * Dua kueri yang dipakai: baris penyalaan uang saku dinas (TRIP-002 D-22), dan ada-tidaknya
 * penghargaan yang sudah terbit (REWARD-001 R-20).
 */
function dbWithPerDiem(state: "ACTIVE" | "INACTIVE" | "NONE", options: { publishedReward?: boolean } = {}) {
  const rows = state === "NONE"
    ? []
    : [{ state, changedAt: "2026-11-24T03:00:00.000Z", changedByName: "HC Uji", reason: null }];
  return {
    query: async (sql: string) => (
      sql.includes("reward_awards") ? { rows: [{ found: options.publishedReward === true }] } : { rows }
    ),
  } as never;
}

const BARE = {
  TRAINING_ONLINE_ENABLED: "0",
} as unknown as ApiConfig;

const CONNECTED = {
  TRAINING_ONLINE_ENABLED: "1",
  OIDC_ISSUER: "https://login.example.invalid/realms/sq-staff",
  ASET_SQ_PERSON_CUSTODY_URL: "https://aset.example.invalid/internal/v1/custody",
  ASET_SQ_MACHINE_CLIENT_ID: "hcis-aset-custody",
  ASET_SQ_MACHINE_CLIENT_SECRET: "rahasia-uji",
  QURAN_SCOREBOARD_URL: "https://quran.example.invalid/internal/v1/scoreboard",
  QURAN_MACHINE_CLIENT_ID: "hcis-quran-scoreboard",
  QURAN_MACHINE_CLIENT_SECRET: "rahasia-uji",
} as unknown as ApiConfig;

const byKey = (statuses: EmployeeServiceStatus[], key: string) =>
  statuses.find((status) => status.key === key);

describe("SVC-001 keadaan layanan pegawai", () => {
  it("menyebut Uang Muka Dinas terkunci selama HC belum menyalakannya, dengan kode yang sama seperti rutenya", async () => {
    const statuses = await employeeServiceStatuses(dbWithPerDiem("NONE"), CONNECTED);
    const tripAdvances = byKey(statuses, "trip-advances");
    expect(tripAdvances).toBeDefined();
    expect(tripAdvances!.state).toBe("LOCKED");
    expect(tripAdvances!.code).toBe("TRIP_PER_DIEM_NOT_ACTIVE");
    // Kalimatnya untuk pegawai, syaratnya untuk HC; keduanya wajib ada, bukan salah satu.
    expect(tripAdvances!.message).toContain("belum dibuka");
    expect(tripAdvances!.requirement).toContain("Human Capital");
  });

  it("berhenti menyebutnya begitu HC menyalakannya", async () => {
    const statuses = await employeeServiceStatuses(dbWithPerDiem("ACTIVE"), CONNECTED);
    expect(byKey(statuses, "trip-advances")).toBeUndefined();
  });

  it("baris penyalaan yang dimatikan kembali mengunci layanannya lagi", async () => {
    const statuses = await employeeServiceStatuses(dbWithPerDiem("INACTIVE"), CONNECTED);
    expect(byKey(statuses, "trip-advances")?.state).toBe("LOCKED");
  });

  it("menyebut layanan yang sumbernya belum tersambung, dan membedakan terkunci dari sebagian dibuka", async () => {
    const statuses = await employeeServiceStatuses(dbWithPerDiem("ACTIVE"), BARE);
    expect(byKey(statuses, "assets")?.state).toBe("LOCKED");
    // Pelatihan tetap dapat dibuka; yang mati hanya satu bagiannya.
    expect(byKey(statuses, "training")?.state).toBe("LIMITED");
  });

  it("REWARD-001 R-20: menyembunyikan Penghargaan selama papan skor belum tersambung dan belum ada yang terbit", async () => {
    const statuses = await employeeServiceStatuses(dbWithPerDiem("ACTIVE"), BARE);
    const rewards = byKey(statuses, "rewards");
    expect(rewards?.state).toBe("HIDDEN");
    expect(rewards?.code).toBe("REWARD_NOT_OPEN_YET");
    expect(rewards?.message).toContain("belum dibuka");
    // Kalimat untuk pegawai tidak menjanjikan jalur impor CSV, yang tidak dipilih owner.
    expect(rewards?.message).not.toMatch(/CSV|impor/i);
  });

  it("REWARD-001 R-20: pembacaan penghargaan yang gagal tetap menyembunyikannya, tanpa menjatuhkan layanan lain", async () => {
    const db = {
      query: async (sql: string) => {
        if (sql.includes("reward_awards")) throw new Error("basis data tidak menjawab");
        return { rows: [] };
      },
    } as never;
    const statuses = await employeeServiceStatuses(db, BARE);
    expect(byKey(statuses, "rewards")?.state).toBe("HIDDEN");
    expect(byKey(statuses, "trip-advances")?.state).toBe("LOCKED");
  });

  it("REWARD-001 R-20: memunculkannya kembali begitu satu penghargaan terbit, tanpa sumber pun", async () => {
    const statuses = await employeeServiceStatuses(dbWithPerDiem("ACTIVE", { publishedReward: true }), BARE);
    const rewards = byKey(statuses, "rewards");
    expect(rewards?.state).toBe("LIMITED");
    expect(rewards?.code).toBe("REWARD_SCOREBOARD_NOT_CONFIGURED");
  });

  it("REWARD-001 R-20: memunculkannya kembali begitu papan skor tersambung, tanpa membaca tabel penghargaan", async () => {
    const asked: string[] = [];
    const db = {
      query: async (sql: string) => {
        asked.push(sql);
        return { rows: [{ state: "ACTIVE", changedAt: "2026-11-24T03:00:00.000Z", changedByName: "HC Uji", reason: null }] };
      },
    } as never;
    const statuses = await employeeServiceStatuses(db, CONNECTED);
    expect(byKey(statuses, "rewards")).toBeUndefined();
    expect(asked.some((sql) => sql.includes("reward_awards"))).toBe(false);
  });

  it("tidak menyebut layanan yang memang terbuka, sehingga katalog layar tidak terkunci keliru", async () => {
    const statuses = await employeeServiceStatuses(dbWithPerDiem("ACTIVE"), CONNECTED);
    expect(statuses).toHaveLength(0);
    for (const key of ["leave", "payslips", "attendance", "approvals", "reimbursement", "loan"]) {
      expect(byKey(statuses, key)).toBeUndefined();
    }
  });

  it("setiap baris membawa kode, kalimat, dan syarat — tidak ada yang kosong", async () => {
    const statuses = await employeeServiceStatuses(dbWithPerDiem("NONE"), BARE);
    expect(statuses.length).toBeGreaterThan(0);
    for (const status of statuses) {
      expect(status.key).toMatch(/^[a-z-]+$/);
      expect(status.code).toMatch(/^[A-Z_]+$/);
      expect(status.message.length).toBeGreaterThan(20);
      expect(status.requirement.length).toBeGreaterThan(20);
    }
  });
});
