// AUTH-MON-001: daftar pantauan aktivasi, dijalankan pada skema sungguhan.
//
// Isi layar ini seluruhnya ditentukan oleh satu query, jadi di sinilah ia harus dibuktikan: yang
// menentukan bukan kolom status akun saja, melainkan gabungan undangan terakhir, tautan WhatsApp
// terakhir, dan peristiwa aktivasi. Uji di tingkat komponen tidak akan pernah menangkap kekeliruan
// di gabungan itu.
//
// Semua baris sintetis. Satu transaksi luar per uji, selalu di-ROLLBACK.

import { randomUUID } from "node:crypto";

import Fastify from "fastify";
import { Pool, type PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiConfig } from "../src/config/env.js";
import { registerAccountActivationAdminRoutes } from "../src/modules/auth/admin-account-activation-routes.js";

/**
 * AUTH-MON-001: izin yang dipegang pembaca pada uji yang sedang berjalan. Rute pantauan membaca
 * `getAuthorizationContext` sendiri -- kuncinya di luar `ADMIN_PERMISSIONS`, jadi tidak lewat
 * `requirePermissionsFromCookie` -- sehingga di sinilah peran Kepala HC bisa ditiru.
 */
const izinPembaca: { keys: string[] } = { keys: ["activation.monitor.read", "access.manage"] };

vi.mock("../src/modules/auth/service.js", async (original) => {
  const actual = await original<typeof import("../src/modules/auth/service.js")>();
  class AuthServiceStub extends actual.AuthService {
    // Menghormati cookie-nya, supaya 401 benar-benar berarti "tidak ada sesi" dan bukan "tidak
    // ada izin" -- keduanya jawaban yang berbeda, dan nama cookie yang salah dipakai harus merah.
    async getSession(token: string | null) {
      return token === "sesi-sintetis"
        ? ({ principal: { id: "00000000-0000-4000-8000-0000000000aa", email: "pembaca@example.invalid", principalType: "EMPLOYEE" } } as never)
        : (null as never);
    }
    async getAuthorizationContext() {
      return { organizationPermissions: izinPembaca.keys } as never;
    }
  }
  return { ...actual, AuthService: AuthServiceStub };
});

vi.mock("../src/modules/auth/authorization.js", async (original) => ({
  ...(await original<typeof import("../src/modules/auth/authorization.js")>()),
  requirePermissionsFromCookie: vi.fn(async () => ({
    id: "00000000-0000-4000-8000-0000000000aa",
    email: "admin@example.invalid",
    principalType: "SUPER_ADMIN",
  })),
}));
vi.mock("../src/config/env.js", async (original) => ({
  ...(await original<typeof import("../src/config/env.js")>()),
  getOidcRuntimeConfig: () => ({
    issuer: "https://login.example.test/realms/sq-staff",
    machineClientId: "synthetic-client",
    machineClientSecret: "synthetic-secret",
  }),
}));

const databaseUrl = process.env.DATABASE_URL;
const allowed = (() => {
  if (!databaseUrl || process.env.NODE_ENV !== "test") return false;
  const url = new URL(databaseUrl);
  return ["127.0.0.1", "localhost"].includes(url.hostname) && url.pathname === "/hcis_pr";
})();

const CONFIG = {
  AUTH_MODE: "oidc",
  AUTH_ENCRYPTION_KEY: "0".repeat(64),
  AUTH_SESSION_TTL_HOURS: 8,
  NODE_ENV: "test",
} as unknown as ApiConfig;

interface MonitorBody {
  rows: Array<{
    accountId: string; employeeNumber: string | null; state: string;
    lastSentAt: string | null; activatedAt: string | null; linkExpiresAt: string | null;
  }>;
  pagination: { page: number; pageSize: number; total: number; pageCount: number };
  canManage: boolean;
  summary: {
    employeesWithAccount: number; active: number; waiting: number;
    expired: number; neverSent: number; blocked: number; recentlyActive: number;
  };
}

describe.skipIf(!allowed)("AUTH-MON-001 pantauan aktivasi (PostgreSQL)", () => {
  let realPool: Pool;
  let outer: PoolClient;
  let pool: Pool;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(() => { realPool = new Pool({ connectionString: databaseUrl!, max: 1 }); });
  afterAll(async () => { await realPool?.end(); });

  function readOnlyPool(client: PoolClient): Pool {
    const query = async (sql: unknown, params?: unknown[]) => client.query(sql as string, params);
    const facade = { query, release: () => undefined };
    return { query, connect: async () => facade } as unknown as Pool;
  }

  async function buildApp() {
    const instance = Fastify();
    await registerAccountActivationAdminRoutes(instance, pool, CONFIG);
    return instance;
  }

  const KUKI = { cookie: "hcis_session=sesi-sintetis" };

  async function ask(query = ""): Promise<MonitorBody> {
    const response = await app.inject({ method: "GET", url: `/admin/access/activation-monitor${query}`, headers: KUKI });
    // Badannya ikut ditampilkan supaya kegagalan bisa dibaca tanpa menjalankan ulang, tetapi yang
    // ditegakkan tetap kodenya: badan yang kebetulan memuat "200" tidak boleh meluluskan uji.
    if (response.statusCode !== 200) throw new Error(`${response.statusCode} ${response.body.slice(0, 400)}`);
    return response.json() as MonitorBody;
  }

  /** Satu pegawai aktif berakun, dengan riwayat aktivasi yang diminta. */
  async function pegawai(input: {
    number: string;
    accountStatus?: string;
    invitedDaysAgo?: number;
    linkIssuedHoursAgo?: number;
    linkTtlHours?: number;
    activatedDaysAgo?: number;
    accountCreatedDaysAgo?: number;
    loginDaysAgo?: number;
    invitationRevoked?: boolean;
  }) {
    const employeeId = randomUUID();
    const accountId = randomUUID();
    await pool.query(
      `INSERT INTO employees (id, employee_number, full_name, status, email, phone)
       VALUES ($1, $2, 'Pegawai Pantau', 'active', $3, '0812-0000-0000')`,
      [employeeId, input.number, `${input.number.toLowerCase()}@example.test`],
    );
    await pool.query(
      `INSERT INTO accounts (id, employee_id, email, principal_type, status, created_at)
       VALUES ($1, $2, $3, 'EMPLOYEE', $4, now() - make_interval(days => $5))`,
      [accountId, employeeId, `acc-${accountId}@example.test`,
        input.accountStatus ?? "invited", input.accountCreatedDaysAgo ?? 0],
    );
    if (input.invitedDaysAgo !== undefined) {
      await pool.query(
        `INSERT INTO account_activation_invitations
           (id, account_id, state, identity_issuer, identity_subject,
            email_status, whatsapp_status, hub_access, created_at)
         VALUES ($1, $2, 'issued', 'https://login.example.test/realms/sq-staff', $3,
                 'sent', 'sent', 'granted', now() - make_interval(days => $4))`,
        [randomUUID(), accountId, randomUUID(), input.invitedDaysAgo],
      );
      if (input.invitationRevoked) {
        // Persis yang dilakukan closeOpenInvitations: hanya revoked_at, state tetap 'issued'.
        await pool.query(
          `UPDATE account_activation_invitations SET revoked_at = now() WHERE account_id = $1`,
          [accountId],
        );
      }
    }
    if (input.linkIssuedHoursAgo !== undefined) {
      const ttl = input.linkTtlHours ?? 12;
      await pool.query(
        `INSERT INTO access_audit_events (id, actor_account_id, action, entity_type, entity_id, payload, occurred_at)
         VALUES ($1, NULL, 'account.activation.link.issued', 'account', $2,
                 jsonb_build_object('channel', 'whatsapp',
                   'expiresAt', to_char(now() - make_interval(hours => $3) + make_interval(hours => $4),
                                        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
                 now() - make_interval(hours => $3))`,
        [randomUUID(), accountId, input.linkIssuedHoursAgo, ttl],
      );
    }
    if (input.activatedDaysAgo !== undefined) {
      await pool.query(
        `INSERT INTO auth_audit_events (id, account_id, event_type, email, occurred_at)
         VALUES ($1, $2, 'auth.activation.invitation_completed', $3, now() - make_interval(days => $4))`,
        [randomUUID(), accountId, `acc-${accountId}@example.test`, input.activatedDaysAgo],
      );
    }
    if (input.loginDaysAgo !== undefined) {
      await pool.query(
        `INSERT INTO auth_audit_events (id, account_id, event_type, email, occurred_at)
         VALUES ($1, $2, 'auth.oidc.login.succeeded', $3, now() - make_interval(days => $4))`,
        [randomUUID(), accountId, `acc-${accountId}@example.test`, input.loginDaysAgo],
      );
    }
    return { employeeId, accountId };
  }

  beforeEach(async () => {
    outer = await realPool.connect();
    await outer.query("BEGIN");
    // Skema ini dipakai bersama; pegawai lain yang mungkin ada tidak boleh ikut terhitung.
    // Menonaktifkan pegawainya sudah cukup: `akun` hanya memuat pegawai berstatus 'active', jadi
    // seluruh akun yang sudah ada ikut tersisih tanpa perlu menghapus baris mana pun -- menghapus
    // akun akan tersandung foreign key dari tabel audit lain di basis data uji yang sama.
    await outer.query("UPDATE employees SET status = 'inactive'");
    pool = readOnlyPool(outer);
    app = await buildApp();
  });

  afterEach(async () => {
    await app?.close();
    await outer.query("ROLLBACK");
    outer.release();
  });

  it("menghitung tiap keadaan dari gabungan undangan, tautan, dan peristiwa aktivasi", async () => {
    await pegawai({ number: "MON0001", accountStatus: "active", invitedDaysAgo: 4, activatedDaysAgo: 2 });
    await pegawai({ number: "MON0002", invitedDaysAgo: 3 });
    await pegawai({ number: "MON0003", invitedDaysAgo: 40 });
    await pegawai({ number: "MON0004", accountCreatedDaysAgo: 100 });
    await pegawai({ number: "MON0005", accountStatus: "suspended", invitedDaysAgo: 3 });

    const { summary } = await ask("?scope=all");
    expect(summary.employeesWithAccount).toBe(5);
    expect(summary.active).toBe(1);
    expect(summary.waiting).toBe(1);
    expect(summary.expired).toBe(1);
    expect(summary.neverSent).toBe(1);
    expect(summary.blocked).toBe(1);
    expect(summary.recentlyActive).toBe(1);
  });

  it("menghidupkan kembali yang kedaluwarsa ketika tautan WhatsApp baru masih berlaku", async () => {
    // Undangannya sudah lewat 14 hari, tetapi HC membuat tautan WhatsApp satu jam yang lalu.
    // Keadaannya kembali 'menunggu dibuka': ada yang benar-benar bisa dibuka pegawainya.
    await pegawai({ number: "MON0010", invitedDaysAgo: 40, linkIssuedHoursAgo: 1, linkTtlHours: 12 });
    const hidup = await ask("?scope=all");
    expect(hidup.summary.waiting).toBe(1);
    expect(hidup.summary.expired).toBe(0);
    expect(hidup.rows[0]?.linkExpiresAt).not.toBeNull();
  });

  it("menghitung tautan yang sudah lewat sebagai kedaluwarsa, bukan menunggu", async () => {
    await pegawai({ number: "MON0011", invitedDaysAgo: 40, linkIssuedHoursAgo: 30, linkTtlHours: 12 });
    const mati = await ask("?scope=all");
    expect(mati.summary.expired).toBe(1);
    expect(mati.summary.waiting).toBe(0);
  });

  it("undangan yang sudah digugurkan tidak membuat akun tampak menunggu", async () => {
    // Akun ditangguhkan lalu dipulihkan: perubahan status menggugurkan undangan yang terbuka,
    // dan closeOpenInvitations hanya mengisi revoked_at -- state tetap 'issued'. Undangan itu
    // tidak bisa lagi mengaktifkan siapa pun, jadi akunnya perlu dikirimi ulang, bukan ditunggu.
    await pegawai({ number: "MON0101", invitedDaysAgo: 2, invitationRevoked: true });
    const { rows, summary } = await ask("?scope=all");
    expect(summary.waiting).toBe(0);
    expect(rows[0]?.state).toBe("expired");
    // Tetap menjawab "kapan terakhir dikirim": undangannya memang pernah dikirim dua hari lalu.
    expect(rows[0]?.lastSentAt).not.toBeNull();
  });

  it("menaruh yang paling lama menggantung di atas", async () => {
    await pegawai({ number: "MON0021", invitedDaysAgo: 2 });
    await pegawai({ number: "MON0022", invitedDaysAgo: 30 });
    await pegawai({ number: "MON0023", invitedDaysAgo: 10 });
    const { rows } = await ask("?scope=needs_action");
    expect(rows.map((row) => row.employeeNumber)).toEqual(["MON0022", "MON0023", "MON0021"]);
  });

  it("mengurutkan yang belum pernah dikirimi dari umur akunnya, bukan menaruhnya di akhir", async () => {
    // Akun yang dibuat 100 hari lalu dan tidak pernah dikirimi apa pun adalah yang paling lama
    // menggantung, meskipun tidak punya waktu kiriman sama sekali.
    await pegawai({ number: "MON0031", invitedDaysAgo: 30 });
    await pegawai({ number: "MON0032", accountCreatedDaysAgo: 100 });
    const { rows } = await ask("?scope=needs_action");
    expect(rows[0]?.employeeNumber).toBe("MON0032");
    expect(rows[0]?.lastSentAt).toBeNull();
  });

  it("menyaring yang sudah aktif keluar dari 'perlu ditindaklanjuti'", async () => {
    await pegawai({ number: "MON0041", accountStatus: "active", invitedDaysAgo: 4, activatedDaysAgo: 1 });
    await pegawai({ number: "MON0042", invitedDaysAgo: 4 });
    const perlu = await ask("?scope=needs_action");
    expect(perlu.rows.map((row) => row.employeeNumber)).toEqual(["MON0042"]);
    const baru = await ask("?scope=recently_active");
    expect(baru.rows.map((row) => row.employeeNumber)).toEqual(["MON0041"]);
  });

  it("mengambil waktu aktif dari peristiwanya, dan membiarkannya kosong bila tidak tercatat", async () => {
    // Akun yang aktif sebelum pencatatan aktivasi ada: statusnya aktif, peristiwanya tidak ada.
    // Ia tetap masuk kerja setiap hari, jadi peristiwa loginnya banyak. Login bukan aktivasi:
    // memakainya akan mengarang tanggal "baru aktif" untuk orang yang sudah lama memakai HCIS.
    await pegawai({ number: "MON0051", accountStatus: "active", loginDaysAgo: 1 });
    const { rows, summary } = await ask("?scope=all");
    expect(rows[0]?.state).toBe("active");
    expect(rows[0]?.activatedAt).toBeNull();
    // Dan ia tidak boleh ikut terhitung "baru aktif": tidak ada yang tahu kapan itu terjadi.
    expect(summary.recentlyActive).toBe(0);
  });

  it("memotong di SQL, bukan di peramban (ENG-LIST-001)", async () => {
    for (let index = 0; index < 5; index += 1) {
      await pegawai({ number: `MON006${index}`, invitedDaysAgo: 30 - index });
    }
    const halaman = await ask("?scope=needs_action&pageSize=2&page=2");
    expect(halaman.rows).toHaveLength(2);
    expect(halaman.pagination).toMatchObject({ page: 2, pageSize: 2, total: 5, pageCount: 3 });
  });

  it("tidak pernah mengirimkan tautan aktivasinya sendiri", async () => {
    await pegawai({ number: "MON0071", invitedDaysAgo: 1, linkIssuedHoursAgo: 1 });
    const response = await app.inject({ method: "GET", url: "/admin/access/activation-monitor?scope=all", headers: KUKI });
    // Tautan itu kredensial, dan HCIS memang tidak pernah menyimpannya. Dijaga di sini supaya
    // penambahan bidang di kemudian hari tidak diam-diam membocorkannya.
    expect(response.body).not.toContain("#t=");
    expect(response.body).not.toContain("/aktivasi");
    expect(response.body).toContain("linkExpiresAt");
  });

  it("lencana menghitung hanya aktivasi pegawai yang masih baru", async () => {
    await pegawai({ number: "MON0081", accountStatus: "active", invitedDaysAgo: 4, activatedDaysAgo: 2 });
    await pegawai({ number: "MON0082", accountStatus: "active", invitedDaysAgo: 60, activatedDaysAgo: 40 });
    const response = await app.inject({ method: "GET", url: "/admin/access/activation-monitor/badge", headers: KUKI });
    expect(response.statusCode).toBe(200);
    const badan = response.json() as { recentlyActive: number; latestActivatedAt: string | null; days: number };
    expect(badan.recentlyActive).toBe(1);
    expect(badan.days).toBe(7);
    expect(badan.latestActivatedAt).not.toBeNull();
  });

  it("lencana diam ketika belum ada yang aktif", async () => {
    await pegawai({ number: "MON0091", invitedDaysAgo: 3 });
    const badan = (await app.inject({ method: "GET", url: "/admin/access/activation-monitor/badge", headers: KUKI }))
      .json() as { recentlyActive: number; latestActivatedAt: string | null };
    expect(badan.recentlyActive).toBe(0);
    expect(badan.latestActivatedAt).toBeNull();
  });

  it("menolak saringan yang tidak dikenal, bukan diam-diam menampilkan semuanya", async () => {
    const response = await app.inject({ method: "GET", url: "/admin/access/activation-monitor?scope=semua", headers: KUKI });
    expect(response.statusCode).toBe(400);
  });

  describe("siapa yang boleh melihatnya (AUTH-MON-001, keputusan owner 22 Des 2026)", () => {
    afterEach(() => { izinPembaca.keys = ["activation.monitor.read", "access.manage"]; });

    it("Kepala HC membacanya dengan activation.monitor.read saja, dan tidak ditawari tombol kirim", async () => {
      izinPembaca.keys = ["activation.monitor.read"];
      await pegawai({ number: "901", accountCreatedDaysAgo: 30 });
      const body = await ask("?scope=all");
      expect(body.rows.length).toBeGreaterThan(0);
      // Yang menolak tetap rutenya; `canManage` hanya supaya layar tidak menawarkan 403.
      expect(body.canManage).toBe(false);
    });

    it("Administrator HC melihat daftar yang sama dan boleh bertindak", async () => {
      await pegawai({ number: "902", accountCreatedDaysAgo: 30 });
      const body = await ask("?scope=all");
      expect(body.canManage).toBe(true);
    });

    it("menolak access.manage sendirian", async () => {
      // Satu kunci. Administrator HC memegang kunci barunya lewat migrasi 0204 dan akun
      // break-glass lewat ADMIN_PERMISSIONS, jadi tidak ada yang kehilangan apa pun; tetapi
      // rutenya memeriksa kunci itu, bukan access.manage.
      izinPembaca.keys = ["access.manage"];
      const response = await app.inject({ method: "GET", url: "/admin/access/activation-monitor", headers: KUKI });
      expect(response.statusCode).toBe(403);
    });

    it("memberi lencana kepada pembaca yang hanya memegang kunci baca", async () => {
      // Sisi positifnya diuji terpisah: kalau kelak penjaga lencana dipersempit menjadi
      // access.manage, Kepala HC kehilangan lencananya tanpa satu uji pun berubah merah.
      izinPembaca.keys = ["activation.monitor.read"];
      const response = await app.inject({ method: "GET", url: "/admin/access/activation-monitor/badge", headers: KUKI });
      expect(response.statusCode).toBe(200);
    });

    it("menolak akun yang tidak memegang satu pun dari kedua kunci", async () => {
      izinPembaca.keys = ["employees.read.all"];
      const response = await app.inject({ method: "GET", url: "/admin/access/activation-monitor", headers: KUKI });
      expect(response.statusCode).toBe(403);
    });

    it("menjaga lencana dengan kunci yang sama", async () => {
      izinPembaca.keys = ["employees.read.all"];
      const response = await app.inject({ method: "GET", url: "/admin/access/activation-monitor/badge", headers: KUKI });
      expect(response.statusCode).toBe(403);
    });

    it("menjawab 401 tanpa cookie, bukan 403", async () => {
      // Dua jawaban yang berbeda: 401 "tidak ada sesi", 403 "sesi sah tanpa izin". Tanpa uji ini
      // nama cookie yang salah dipakai akan lolos sebagai 401 yang kebetulan benar.
      const response = await app.inject({ method: "GET", url: "/admin/access/activation-monitor" });
      expect(response.statusCode).toBe(401);
    });
  });
});
