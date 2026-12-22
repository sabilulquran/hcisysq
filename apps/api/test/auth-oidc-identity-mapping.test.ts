import type { PoolClient } from "pg";
import { describe, expect, it, vi } from "vitest";

import {
  OidcIdentityMappingError,
  OidcIdentityMappingService,
} from "../src/modules/auth/oidc-identity-mapping.js";

const account = {
  id: "00000000-0000-4000-8000-000000000010",
  email: "synthetic.employee@example.org",
  principalType: "EMPLOYEE" as const,
  status: "active" as const,
  identityIssuer: null as string | null,
  identitySubject: null as string | null,
};

const identity = {
  issuer: "https://login-staging.sabilulquran.or.id/realms/sq-staff-staging",
  subject: "synthetic-keycloak-subject-001",
};

function clientFrom(query: ReturnType<typeof vi.fn>) {
  return { query } as unknown as Pick<PoolClient, "query">;
}

describe("OidcIdentityMappingService", () => {
  it("previews a new mapping without writing", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("FROM accounts") && sql.includes("WHERE id = $1")) {
        return { rows: [account], rowCount: 1 };
      }
      if (sql.includes("identity_issuer = $1")) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 0 };
    });
    const service = new OidcIdentityMappingService(clientFrom(query));

    const result = await service.map({
      accountId: account.id,
      ...identity,
      apply: false,
    });

    expect(result.status).toBe("would_map");
    expect(result.nextIdentity).toEqual(identity);
    expect(query.mock.calls.some(([sql]) => String(sql).includes("UPDATE accounts"))).toBe(false);
    expect(query.mock.calls.some(([sql]) => String(sql).includes("auth_audit_events"))).toBe(false);
  });

  it("applies a new mapping and writes an audit event", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("FROM accounts") && sql.includes("WHERE id = $1")) {
        return { rows: [account], rowCount: 1 };
      }
      if (sql.includes("identity_issuer = $1")) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 1 };
    });
    const service = new OidcIdentityMappingService(clientFrom(query));

    const result = await service.map({
      accountId: account.id,
      ...identity,
      apply: true,
    });

    expect(result.status).toBe("mapped");
    expect(query.mock.calls.some(([sql]) => String(sql).includes("pg_advisory_xact_lock"))).toBe(true);
    expect(query.mock.calls.some(([sql]) => String(sql).includes("UPDATE accounts"))).toBe(true);
    expect(query.mock.calls.some(([sql]) => String(sql).includes("auth_audit_events"))).toBe(true);
  });

  it("reports an identical mapping as idempotent without writing", async () => {
    const mappedAccount = {
      ...account,
      identityIssuer: identity.issuer,
      identitySubject: identity.subject,
    };
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("FROM accounts")) return { rows: [mappedAccount], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    const service = new OidcIdentityMappingService(clientFrom(query));

    await expect(
      service.map({ accountId: account.id, ...identity, apply: true }),
    ).resolves.toMatchObject({ status: "already_mapped" });
    expect(query.mock.calls.some(([sql]) => String(sql).includes("UPDATE accounts"))).toBe(false);
  });

  it("previews a replacement before requiring --replace for the write", async () => {
    const mappedAccount = {
      ...account,
      identityIssuer: identity.issuer,
      identitySubject: "old-subject",
    };
    const previewQuery = vi.fn(async (sql: string) => {
      if (sql.includes("FROM accounts") && sql.includes("WHERE id = $1")) {
        return { rows: [mappedAccount], rowCount: 1 };
      }
      if (sql.includes("identity_issuer = $1")) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 0 };
    });
    const preview = new OidcIdentityMappingService(clientFrom(previewQuery));

    await expect(
      preview.map({ accountId: account.id, ...identity, apply: false }),
    ).resolves.toMatchObject({
      status: "would_replace",
      previousIdentity: { issuer: identity.issuer, subject: "old-subject" },
      nextIdentity: identity,
    });

    const applyQuery = vi.fn(async (sql: string) => {
      if (sql.includes("FROM accounts") && sql.includes("WHERE id = $1")) {
        return { rows: [mappedAccount], rowCount: 1 };
      }
      if (sql.includes("identity_issuer = $1")) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 0 };
    });
    const apply = new OidcIdentityMappingService(clientFrom(applyQuery));
    await expect(
      apply.map({ accountId: account.id, ...identity, apply: true }),
    ).rejects.toMatchObject({ code: "REPLACE_REQUIRED" });
    expect(applyQuery.mock.calls.some(([sql]) => String(sql).includes("UPDATE accounts"))).toBe(false);
  });

  it("refuses an identity already assigned to a different account", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("FROM accounts") && sql.includes("WHERE id = $1")) {
        return { rows: [account], rowCount: 1 };
      }
      if (sql.includes("identity_issuer = $1")) {
        return {
          rows: [{ id: "00000000-0000-4000-8000-000000000099" }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const service = new OidcIdentityMappingService(clientFrom(query));

    await expect(
      service.map({ accountId: account.id, ...identity, apply: false }),
    ).rejects.toMatchObject({ code: "IDENTITY_ALREADY_ASSIGNED" });
  });

  it("previews and applies clearing an existing mapping", async () => {
    const mappedAccount = {
      ...account,
      identityIssuer: identity.issuer,
      identitySubject: identity.subject,
    };
    const previewQuery = vi.fn(async (sql: string) => {
      if (sql.includes("FROM accounts")) return { rows: [mappedAccount], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    const preview = new OidcIdentityMappingService(clientFrom(previewQuery));

    await expect(preview.clear({ accountId: account.id, apply: false })).resolves.toMatchObject({
      status: "would_clear",
      previousIdentity: identity,
      nextIdentity: null,
    });
    expect(previewQuery.mock.calls.some(([sql]) => String(sql).includes("UPDATE accounts"))).toBe(false);

    const applyQuery = vi.fn(async (sql: string) => {
      if (sql.includes("FROM accounts")) return { rows: [mappedAccount], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });
    const apply = new OidcIdentityMappingService(clientFrom(applyQuery));
    await expect(apply.clear({ accountId: account.id, apply: true })).resolves.toMatchObject({
      status: "cleared",
      nextIdentity: null,
    });
    expect(applyQuery.mock.calls.some(([sql]) => String(sql).includes("UPDATE accounts"))).toBe(true);
  });
});

// ORGAN-ACC-001 — satu-satunya cara membuat account Organ Yayasan di HCIS, menggantikan formulir
// lama yang melahirkan baris tanpa identitas. Yang dijaga: baris itu tidak pernah bisa lahir mati.
describe("OidcIdentityMappingService.createBoardAccount (ORGAN-ACC-001)", () => {
  const surel = "organ.sintetis@example.invalid";

  function kueri(opsi: { emailTerpakai?: boolean; identitasTerpakai?: boolean } = {}) {
    return vi.fn(async (sql: string) => {
      if (String(sql).includes("lower(email) = lower($1)")) {
        return opsi.emailTerpakai
          ? { rows: [{ ...account, email: surel, identitySubject: null }], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      if (String(sql).includes("identity_issuer = $1")) {
        return opsi.identitasTerpakai
          ? { rows: [{ id: account.id }], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    });
  }

  it("meninjau tanpa menulis apa pun", async () => {
    const query = kueri();
    const hasil = await new OidcIdentityMappingService(clientFrom(query)).createBoardAccount({
      email: surel, ...identity, apply: false,
    });

    expect(hasil.status).toBe("would_create");
    // Kunci penasihat dipegang hanya pada --apply; peninjauan tidak boleh memegangnya.
    expect(query.mock.calls.some(([sql]) => String(sql).includes("pg_advisory_xact_lock"))).toBe(false);
    expect(hasil.account.principalType).toBe("FOUNDATION_BOARD");
    // Tidak satu pun penulisan boleh terjadi pada peninjauan.
    expect(query.mock.calls.filter(([sql]) => /INSERT|UPDATE/i.test(String(sql)))).toEqual([]);
  });

  it("melahirkan baris yang sudah tertaut dan aktif, bukan baris mati", async () => {
    // Inti cacat formulir lama: status `invited` tanpa identitas, yang tidak bisa dipakai siapa
    // pun dan mengunci alamatnya. Baris di sini wajib membawa identitasnya sejak INSERT.
    const query = kueri();
    const hasil = await new OidcIdentityMappingService(clientFrom(query)).createBoardAccount({
      email: surel, ...identity, apply: true,
    });

    expect(hasil.status).toBe("created");
    expect(hasil.nextIdentity).toEqual(identity);
    expect(hasil.account.accountStatus).toBe("active");

    const sisip = query.mock.calls.map(([sql]) => String(sql)).find((sql) => /INSERT INTO accounts/i.test(sql));
    expect(sisip).toBeDefined();
    expect(sisip).toContain("identity_issuer");
    expect(sisip).toContain("identity_subject");
    expect(sisip).toContain("'active'");
    expect(sisip).not.toContain("'invited'");
    // Identitasnya benar-benar ikut sebagai nilai, bukan sekadar nama kolom.
    const nilai = query.mock.calls.find(([sql]) => /INSERT INTO accounts/i.test(String(sql)))?.[1] as unknown[];
    expect(nilai).toContain(identity.subject);
    expect(nilai).toContain(identity.issuer);
    // Kunci penasihat: satu-satunya yang membuat ini berurutan terhadap map/create lain yang
    // berjalan bersamaan. Tanpa penegakan ini, menghapusnya tidak akan memerahkan satu uji pun.
    expect(query.mock.calls.some(([sql]) => String(sql).includes("pg_advisory_xact_lock"))).toBe(true);
    // Pencarian surel harus mengunci barisnya, bukan sekadar membacanya.
    expect(query.mock.calls.some(([sql]) =>
      String(sql).includes("lower(email) = lower($1)") && String(sql).includes("FOR UPDATE"))).toBe(true);
    // Auditnya menyebut dari mana ia datang, bukan sekadar bahwa ia terjadi.
    const audit = query.mock.calls.map(([sql]) => String(sql)).find((sql) => sql.includes("auth_audit_events"));
    expect(audit).toContain("operator-cli:map-oidc-identity");
    expect(query.mock.calls.some(([sql]) => String(sql).includes("auth_audit_events"))).toBe(true);
  });

  it("menolak alamat yang sudah dipakai, dengan menyebut account mana", async () => {
    // Pengganti "Email tersebut sudah memiliki akun": pesannya harus menunjukkan jalan keluar.
    const service = new OidcIdentityMappingService(clientFrom(kueri({ emailTerpakai: true })));
    await expect(service.createBoardAccount({ email: surel, ...identity, apply: true }))
      .rejects.toMatchObject({ code: "EMAIL_ALREADY_USED" });
    // `rejects` dulu, lalu pesannya diperiksa dari galat yang benar-benar dilempar: bentuk
    // `.catch(cb)` akan melewati pemeriksaan tanpa suara bila panggilannya ternyata berhasil.
    const galat = await service
      .createBoardAccount({ email: surel, ...identity, apply: true })
      .then(() => null, (e: unknown) => e as OidcIdentityMappingError);
    expect(galat).toBeInstanceOf(OidcIdentityMappingError);
    expect(galat!.message).toContain(account.id);
    expect(galat!.message).toContain("map");
  });

  it("menolak identitas yang sudah dipakai account lain", async () => {
    const query = kueri({ identitasTerpakai: true });
    const service = new OidcIdentityMappingService(clientFrom(query));
    await expect(service.createBoardAccount({ email: surel, ...identity, apply: true }))
      .rejects.toMatchObject({ code: "IDENTITY_ALREADY_ASSIGNED" });
    expect(query.mock.calls.filter(([sql]) => /INSERT INTO accounts/i.test(String(sql)))).toEqual([]);
  });

  it("menolak surel yang tidak sah tanpa menyentuh basis data", async () => {
    const query = kueri();
    await expect(new OidcIdentityMappingService(clientFrom(query)).createBoardAccount({
      email: "bukan-surel", ...identity, apply: true,
    })).rejects.toBeInstanceOf(Error);
    expect(query).not.toHaveBeenCalled();
  });
});
