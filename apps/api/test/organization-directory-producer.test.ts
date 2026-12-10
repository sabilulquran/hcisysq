import { describe, expect, it } from "vitest";

import type { OrganizationSnapshot } from "../src/modules/organization/domain.js";
import { buildOrganizationDirectorySnapshot } from "../src/modules/organization-directory/producer.js";

const ids = {
  changeSet: "00000000-0000-4000-8000-000000000101",
  actor: "00000000-0000-4000-8000-000000000102",
  rootRow: "00000000-0000-4000-8000-000000000103",
  root: "00000000-0000-4000-8000-000000000104",
  childRow: "00000000-0000-4000-8000-000000000105",
  child: "00000000-0000-4000-8000-000000000106",
  futureRow: "00000000-0000-4000-8000-000000000107",
  future: "00000000-0000-4000-8000-000000000108",
  positionRow: "00000000-0000-4000-8000-000000000109",
  position: "00000000-0000-4000-8000-000000000110",
  futurePositionRow: "00000000-0000-4000-8000-000000000111",
  futurePosition: "00000000-0000-4000-8000-000000000112",
  membership: "00000000-0000-4000-8000-000000000113",
  incumbency: "00000000-0000-4000-8000-000000000114",
  employeeOne: "00000000-0000-4000-8000-000000000115",
  employeeTwo: "00000000-0000-4000-8000-000000000116",
};

function sourceSnapshot(): OrganizationSnapshot {
  return {
    changeSet: {
      id: ids.changeSet,
      name: "Synthetic accepted structure",
      effectiveOn: "2026-09-01",
      status: "PUBLISHED",
      baseChangeSetId: null,
      validationReport: { valid: true, issues: [] },
      createdByAccountId: ids.actor,
      createdAt: "2026-08-25T01:00:00.000Z",
      validatedAt: "2026-08-26T01:00:00.000Z",
      publishedAt: "2026-09-01T01:00:00.000Z",
    },
    nodes: [
      {
        id: ids.rootRow, stableKey: ids.root, name: "Yayasan Demo", nodeType: "ROOT",
        parentNodeKey: null, active: true, effectiveFrom: "2026-01-01", effectiveTo: null,
        visualRankOffset: 0, integrationCode: "PRIVATE-CODE",
      },
      {
        id: ids.childRow, stableKey: ids.child, name: "Unit Demo", nodeType: "UNIT",
        parentNodeKey: ids.root, active: true, effectiveFrom: "2026-01-01", effectiveTo: null,
        visualRankOffset: 0, integrationCode: null,
      },
      {
        id: ids.futureRow, stableKey: ids.future, name: "Future Demo", nodeType: "UNIT",
        parentNodeKey: ids.root, active: true, effectiveFrom: "2026-10-01", effectiveTo: null,
        visualRankOffset: 0, integrationCode: null,
      },
    ],
    jobProfiles: [],
    positions: [
      {
        id: ids.positionRow, stableKey: ids.position, nodeKey: ids.child,
        title: "Koordinator Demo", parentPositionKey: null, singleIncumbent: true,
        vacancyPolicy: "CLIMB_TO_PARENT", active: true, effectiveFrom: "2026-01-01",
        effectiveTo: null, visualRankOffset: 0, holderSource: "EMPLOYEE",
      },
      {
        id: ids.futurePositionRow, stableKey: ids.futurePosition, nodeKey: ids.future,
        title: "Future Position", parentPositionKey: null, singleIncumbent: true,
        vacancyPolicy: "CLIMB_TO_PARENT", active: true, effectiveFrom: "2026-10-01",
        effectiveTo: null, visualRankOffset: 0, holderSource: "EMPLOYEE",
      },
    ],
    memberships: [{
      id: ids.membership,
      employeeId: ids.employeeOne,
      nodeKey: ids.child,
      jobProfileKey: null,
      isPrimary: true,
      effectiveFrom: "2026-01-01",
      effectiveTo: "2026-09-24",
    }],
    incumbencies: [{
      id: ids.incumbency,
      positionKey: ids.position,
      employeeId: ids.employeeOne,
      accountId: null,
      kind: "PRIMARY",
      isPrimaryStructural: true,
      effectiveFrom: "2026-01-01",
      effectiveTo: "2026-09-24",
      reason: "Private acting/reporting reason must never be exported",
    }],
    authorityBindings: [],
    reportingOverrides: [],
  };
}

function employees() {
  return [
    {
      id: ids.employeeOne,
      employeeNumber: "DEMO-001",
      fullName: "Pegawai Demo Satu",
      status: "active" as "active" | "inactive" | "resigned",
      employmentStatus: "Tetap",
      startedOn: "2025-01-01",
      endedOn: null,
      removedAt: null,
      managementScope: "MANAGED" as "MANAGED" | "OUTSIDE_HCIS",
      phone: "0812-3456-7890",
    },
    {
      id: ids.employeeTwo,
      employeeNumber: "DEMO-002",
      fullName: "Pegawai Demo Dua",
      status: "active" as "active" | "inactive" | "resigned",
      employmentStatus: "Kontrak",
      startedOn: "2025-06-01",
      endedOn: null,
      removedAt: new Date("2026-09-20T00:00:00.000Z"),
      managementScope: "MANAGED" as "MANAGED" | "OUTSIDE_HCIS",
      phone: "628129999888",
    },
  ];
}

describe("ORG-006 producer snapshot", () => {
  it("uses stable namespaced identifiers, inclusive effective dates, and excludes future entities", () => {
    const output = buildOrganizationDirectorySnapshot({
      snapshot: sourceSnapshot(),
      employees: employees(),
      identities: [{
        employeeId: ids.employeeOne,
        issuer: "https://identity.example.test/realms/demo",
        subject: "opaque-demo-subject",
      }],
      asOf: "2026-09-24",
      generatedAt: "2026-09-24T01:30:00.000Z",
    });

    expect(output.units.map((item) => item.id)).toEqual([
      `hcis:org-node:${ids.root}`,
      `hcis:org-node:${ids.child}`,
    ].sort());
    expect(output.positions).toHaveLength(1);
    expect(output.people[0]).toMatchObject({
      id: `hcis:employee:${ids.employeeOne}`,
      currentPrimaryUnitId: `hcis:org-node:${ids.child}`,
      structuralPositionIds: [`hcis:org-position:${ids.position}`],
      primaryStructuralPositionId: `hcis:org-position:${ids.position}`,
      active: true,
    });
    expect(output.people[0]?.identityRefs).toEqual([{
      issuer: "https://identity.example.test/realms/demo",
      subject: "opaque-demo-subject",
    }]);
  });

  it("projects removed employees as inactive without deleting their stable person identity", () => {
    const output = buildOrganizationDirectorySnapshot({
      snapshot: sourceSnapshot(),
      employees: employees(),
      identities: [],
      asOf: "2026-09-24",
      generatedAt: "2026-09-24T01:30:00.000Z",
    });

    expect(output.people.find((item) => item.id === `hcis:employee:${ids.employeeTwo}`))
      .toMatchObject({ active: false, employeeNumber: "DEMO-002" });
  });

  // EMP-005 S2B §8.7: a marked record (BUMY, Pengurus Yayasan) stays
  // identifiable, like a removed one, but is never published as active staff.
  it("projects a record outside HCIS management as inactive and keeps its identity", () => {
    const marked = employees();
    marked[0] = { ...marked[0]!, managementScope: "OUTSIDE_HCIS" };
    const output = buildOrganizationDirectorySnapshot({
      snapshot: sourceSnapshot(),
      employees: marked,
      identities: [],
      asOf: "2026-09-24",
      generatedAt: "2026-09-24T01:30:00.000Z",
    });

    expect(output.counts.people).toBe(2);
    expect(output.people.find((item) => item.id === `hcis:employee:${ids.employeeOne}`))
      .toMatchObject({ active: false, employeeNumber: "DEMO-001" });
  });

  it("publishes an unmarked active record exactly as before the marker existed", () => {
    const output = buildOrganizationDirectorySnapshot({
      snapshot: sourceSnapshot(),
      employees: employees(),
      identities: [],
      asOf: "2026-09-24",
      generatedAt: "2026-09-24T01:30:00.000Z",
    });
    const person = output.people.find((item) => item.id === `hcis:employee:${ids.employeeOne}`);
    expect(person?.active).toBe(true);
    // The marker is an input only; it adds no field to the published contract.
    expect(Object.keys(person ?? {})).not.toContain("managementScope");
  });

  it("is content-idempotent across retries and changes version when projected person content changes", () => {
    const base = {
      snapshot: sourceSnapshot(),
      identities: [],
      asOf: "2026-09-24",
    };
    const first = buildOrganizationDirectorySnapshot({
      ...base,
      employees: employees(),
      generatedAt: "2026-09-24T01:30:00.000Z",
    });
    const retry = buildOrganizationDirectorySnapshot({
      ...base,
      employees: employees(),
      generatedAt: "2026-09-24T01:35:00.000Z",
    });
    const changedEmployees = employees();
    changedEmployees[0] = { ...changedEmployees[0]!, status: "inactive" };
    const changed = buildOrganizationDirectorySnapshot({
      ...base,
      employees: changedEmployees,
      generatedAt: "2026-09-24T01:40:00.000Z",
    });

    expect(retry.version).toBe(first.version);
    expect(retry.generatedAt).not.toBe(first.generatedAt);
    expect(changed.version).not.toBe(first.version);
    expect(changed.people[0]?.active).toBe(false);
  });

  it("does not leak snapshot-local row ids, integration codes, or private reasons", () => {
    const output = buildOrganizationDirectorySnapshot({
      snapshot: sourceSnapshot(),
      employees: employees(),
      identities: [],
      asOf: "2026-09-24",
      generatedAt: "2026-09-24T01:30:00.000Z",
    });
    const serialized = JSON.stringify(output);

    expect(serialized).not.toContain(ids.rootRow);
    expect(serialized).not.toContain("PRIVATE-CODE");
    expect(serialized).not.toContain("Private acting/reporting reason");
  });
  describe("KERJA-IMPL-002 \u00a77.1 nomor WhatsApp", () => {
    const base = {
      snapshot: sourceSnapshot(),
      identities: [],
      asOf: "2026-09-24",
      generatedAt: "2026-09-24T01:30:00.000Z",
    };
    const satu = `hcis:employee:${ids.employeeOne}`;
    const build = (publishWhatsapp: boolean, rows = employees()) =>
      buildOrganizationDirectorySnapshot({ ...base, employees: rows, publishWhatsapp });

    it("tidak memancarkan medannya sama sekali selama sakelarnya mati", () => {
      const mati = build(false);
      const person = mati.people.find((item) => item.id === satu);
      // Bukan null: medannya tidak ada, supaya muatannya sama persis dengan sebelum medan ini
      // ada dan pembaca yang belum menerimanya tidak melihat perubahan apa pun.
      expect(Object.keys(person ?? {})).not.toContain("whatsappNumber");
      expect(JSON.stringify(mati)).not.toContain("812");
      // Dan karena medannya tidak ada, version hash-nya pun tidak bergeser.
      const tanpaSakelar = buildOrganizationDirectorySnapshot({ ...base, employees: employees() });
      expect(mati.version).toBe(tanpaSakelar.version);
    });

    it("memancarkan E.164 ternormalisasi ketika sakelarnya hidup", () => {
      const hidup = build(true);
      const person = hidup.people.find((item) => item.id === satu);
      // "0812-3456-7890" di employees.phone, tanda hubung dan nol di depan dirapikan.
      expect(person?.whatsappNumber).toBe("+6281234567890");
      // Medan baru mengubah isi orangnya, jadi version hash-nya memang harus bergeser.
      expect(hidup.version).not.toBe(build(false).version);
    });

    it("menerima bentuk 62… dan 8… sebagai nomor yang sama", () => {
      for (const ditulis of ["081234567890", "6281234567890", "81234567890", " +62 812 3456 7890 "]) {
        const rows = employees();
        rows[0] = { ...rows[0]!, phone: ditulis };
        const person = build(true, rows).people.find((item) => item.id === satu);
        expect(person?.whatsappNumber).toBe("+6281234567890");
      }
    });

    it("nomor yang tidak terbaca menjadi null, bukan error dan bukan teks mentah", () => {
      // Satu nomor yang salah tidak boleh menjatuhkan snapshot: itu akan menghentikan
      // Direktori untuk setiap aplikasi, bukan hanya menghilangkan satu pesan.
      for (const sampah of ["", "   ", "-", "ext. 204", "021-5551234", "+60123456789", "0812345", null]) {
        const rows = employees();
        rows[0] = { ...rows[0]!, phone: sampah };
        const hasil = build(true, rows);
        const person = hasil.people.find((item) => item.id === satu);
        expect(person?.whatsappNumber).toBeNull();
        expect(JSON.stringify(hasil)).not.toContain("5551234");
        expect(JSON.stringify(hasil)).not.toContain("60123456789");
      }
    });

    it("orang yang tidak aktif tidak punya nomor walau employees.phone terisi", () => {
      // Pegawai dua nomornya terisi tapi removedAt-nya tidak null, jadi active === false.
      const dua = build(true).people.find((item) => item.id === `hcis:employee:${ids.employeeTwo}`);
      expect(dua?.active).toBe(false);
      expect(dua?.whatsappNumber).toBeNull();
      expect(JSON.stringify(build(true))).not.toContain("9999888");

      // Dan itu berlaku untuk setiap jalan menuju tidak aktif, bukan hanya removedAt.
      for (const tidakAktif of [
        { status: "resigned" as const },
        { managementScope: "OUTSIDE_HCIS" as const },
        { removedAt: new Date("2026-09-01T00:00:00.000Z") },
      ]) {
        const rows = employees();
        rows[0] = { ...rows[0]!, ...tidakAktif };
        const person = build(true, rows).people.find((item) => item.id === satu);
        expect(person?.active).toBe(false);
        expect(person?.whatsappNumber).toBeNull();
      }
    });
  });
});
