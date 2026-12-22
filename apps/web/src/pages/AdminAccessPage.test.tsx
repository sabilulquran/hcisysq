import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { canManageRoleAssignments } from "@/lib/authorization";
import type { AccessAdminResponse } from "@/lib/adminOrgAccess";
import {
  AdminAccessWorkspace,
  bolehBuatTautanWhatsApp,
  labelVerifikasiKontak,
  perluPeringatanSetelAktif,
} from "@/pages/AdminAccessPage";
import type { AuthSession, PrincipalType } from "@/types/hcis";

function session(principalType: PrincipalType, permissions: string[]): AuthSession {
  return { principal: { id: "synthetic-actor", email: "actor@example.invalid", principalType },
    expiresAt: "2099-01-01T00:00:00Z", authorization: { organizationPermissions: permissions } };
}

const data: AccessAdminResponse = {
  accounts: [{
    id: "synthetic-account", employeeId: "synthetic-employee", email: "employee@example.invalid",
    principalType: "EMPLOYEE", status: "active", employeeNumber: "SYN-001", employeeName: "Synthetic Employee",
    employeeStatus: "active", unitName: "Synthetic Unit", createdAt: "2026-01-01T00:00:00Z",
    assignments: [{
      id: "synthetic-assignment", accountId: "synthetic-account", roleId: "synthetic-role", roleKey: "human_capital",
      roleName: "Synthetic Human Capital", scopeType: "organization", organizationalUnitId: null,
      organizationalUnitName: null, startsOn: null, endsOn: null, reason: null, createdAt: "2026-01-01T00:00:00Z",
    }],
  }],
  pagination: { page: 1, pageSize: 25, total: 1, pageCount: 1 },
  roles: [{ id: "synthetic-role", roleKey: "human_capital", name: "Synthetic Human Capital", description: null, permissions: ["leave.validate"] }],
  units: [{ id: "synthetic-unit", name: "Synthetic Unit" }],
  summary: { accounts: 1, active: 1, invited: 0, unaccountedActiveEmployees: 0 },
};

const render = (actor: AuthSession | null) =>
  renderToStaticMarkup(<AdminAccessWorkspace session={actor} data={data} onDataChange={() => undefined} />);

// The API returns 403 ROLE_GRANT_SUPER_ADMIN_ONLY for everyone else; this only hides the controls.
describe("AUTH-011 role-assignment controls follow backend authorization context", () => {
  it("shows create and remove controls to a Super Admin principal", () => {
    const actor = session("SUPER_ADMIN", ["access.manage", "access.roles.assign"]);
    expect(canManageRoleAssignments(actor)).toBe(true);
    const html = render(actor);
    expect(html).toContain("Tambah peran</h2>");
    expect(html).toMatch(/Tambah peran\s*<\/button>/);
    expect(html).toContain(">Cabut</button>");
    expect(html).toContain("Synthetic Human Capital");
  });

  it("hides create and remove controls from HC admins and other Employee principals", () => {
    for (const actor of [
      session("EMPLOYEE", ["access.manage"]),
      // Even a stale or custom grant of access.roles.assign does not make an Employee a role grantor.
      session("EMPLOYEE", ["access.manage", "access.roles.assign", "access.roles.delegate"]),
      session("SUPER_ADMIN", ["access.manage"]),
      session("FOUNDATION_BOARD", ["access.manage", "access.roles.assign"]),
      null,
    ]) {
      expect(canManageRoleAssignments(actor)).toBe(false);
      const html = render(actor);
      expect(html).not.toContain("Tambah peran</h2>");
      expect(html).not.toMatch(/Tambah peran\s*<\/button>/);
      expect(html).not.toContain(">Cabut</button>");
      expect(html).toContain("hanya dapat diberikan atau dicabut oleh Super Admin");
      // Existing assignments and account administration stay visible.
      expect(html).toContain("Synthetic Human Capital");
      expect(html).toContain("Daftar akun");
    }
  });
});

describe("AUTH-011 §Scope per peran: the role form offers only the scopes that make the role work", () => {
  const superAdmin = session("SUPER_ADMIN", ["access.manage", "access.roles.assign"]);
  const withRole = (role: AccessAdminResponse["roles"][number]) =>
    renderToStaticMarkup(<AdminAccessWorkspace session={superAdmin} data={{ ...data, roles: [role] }} onDataChange={() => undefined} />);

  it("fills in the scope and asks nothing when a role works only one way", () => {
    const html = withRole({ id: "director", roleKey: "director", name: "Direktur",
      description: "Menyetujui payroll.", permissions: ["payroll.approve"], allowedScopes: ["organization"] });
    expect(html).not.toContain('aria-label="Cakupan peran"');
    expect(html).toContain("Berlaku untuk seluruh organisasi");
    expect(html).toContain("Menyetujui payroll.");
  });

  it("asks only between the scopes the role allows, never 'own'", () => {
    const html = withRole({ id: "hc", roleKey: "human_capital", name: "Staf Human Capital",
      description: null, permissions: ["leave.validate"], allowedScopes: ["organization", "unit"] });
    expect(html).toContain('aria-label="Cakupan peran"');
    expect(html).toContain(">Seluruh organisasi</option>");
    expect(html).toContain(">Satu unit</option>");
    expect(html).not.toContain("Diri sendiri");
  });

  it("names an organization-wide assignment in words, not as a code", () => {
    expect(render(superAdmin)).toContain("· Seluruh organisasi");
    expect(render(superAdmin)).not.toContain("· organization");
  });
});

// AUTH-002-INVITE: in Akun SQ mode an invited employee gets "Kirim aktivasi" instead of a local link.
describe("AUTH-002-INVITE activation controls", () => {
  const hc = session("EMPLOYEE", ["access.manage"]);
  const invited = { ...data.accounts[0]!, status: "invited" as const, assignments: [] };

  it("offers Kirim aktivasi and no local link in invitation mode", () => {
    const html = renderToStaticMarkup(
      <AdminAccessWorkspace session={hc} data={{ ...data, activationMethod: "invitation", accounts: [invited] }} onDataChange={() => undefined} />,
    );
    expect(html).toContain(">Kirim aktivasi</button>");
    expect(html).not.toContain("Buat tautan aktivasi");
  });

  it("keeps the activation link in local mode", () => {
    const html = renderToStaticMarkup(
      <AdminAccessWorkspace session={hc} data={{ ...data, activationMethod: "link", accounts: [invited] }} onDataChange={() => undefined} />,
    );
    expect(html).toContain("Buat tautan aktivasi");
    expect(html).not.toContain("Kirim aktivasi");
  });

  it("shows the latest send per channel without contacts and offers a resend", () => {
    const html = renderToStaticMarkup(
      <AdminAccessWorkspace
        session={hc}
        data={{
          ...data,
          activationMethod: "invitation",
          accounts: [{
            ...invited,
            latestInvitation: {
              sentAt: "2026-11-04T03:00:00Z", emailStatus: "sent", whatsappStatus: "no_phone",
              hubAccess: "granted", completedAt: null, revokedAt: null,
            },
          }],
        }}
        onDataChange={() => undefined}
      />,
    );
    expect(html).toContain("Kirim ulang aktivasi");
    // Bukan "terkirim": yang diketahui hanya bahwa server surat kita menerimanya.
    expect(html).toContain("diserahkan ke server surat");
    expect(html).not.toContain("Email Akun SQ terkirim");
    expect(html).toContain("nomor HP pegawai kosong");
  });
});

// AUTH-002 closing note: in Akun SQ mode no local password link is offered to anyone.
describe("AUTH-002 local activation hidden in Akun SQ mode", () => {
  const governance = session("SUPER_ADMIN", ["access.manage", "access.governance.manage"]);
  const invitedBoard = {
    ...data.accounts[0]!, id: "synthetic-board", employeeId: null, principalType: "FOUNDATION_BOARD" as const,
    status: "invited" as const, employeeNumber: null, employeeName: null, employeeStatus: null, unitName: null, assignments: [],
  };

  it("offers no local link for an invited Organ Yayasan account", () => {
    const html = renderToStaticMarkup(
      <AdminAccessWorkspace session={governance} data={{ ...data, activationMethod: "invitation", accounts: [invitedBoard] }} onDataChange={() => undefined} />,
    );
    expect(html).not.toContain("Buat tautan aktivasi");
  });

  it("tidak menawarkan pembuatan akun Organ di mode mana pun (ORGAN-ACC-001)", () => {
    // Dulu ada tombol "Siapkan akun" di sini, dan di mode lokal "Siapkan akun & tautan aktivasi".
    // Keduanya menulis baris tanpa Akun SQ; keputusan owner 22 Des 2026 mencabutnya, jadi tidak
    // ada mode yang boleh menghidupkannya kembali.
    for (const activationMethod of ["invitation", "link"] as const) {
      const html = renderToStaticMarkup(
        <AdminAccessWorkspace session={governance} data={{ ...data, activationMethod, accounts: [invitedBoard] }} onDataChange={() => undefined} />,
      );
      // Diperiksa menurut bentuknya, bukan ejaan tombolnya: formulir yang dihidupkan kembali
      // dengan label lain pun harus merah. Yang diperiksa hanya bagian Organ Yayasan, karena
      // halaman ini masih punya formulir lain yang sah (pencarian).
      // Tanpa ini, judul yang berpindah membuat irisannya kosong dan ketiga penegakan di
      // bawah lulus atas untaian kosong.
      expect(html).toContain("Akun Organ Yayasan");
      const bagian = html.slice(html.indexOf("Akun Organ Yayasan"));
      const organ = bagian.slice(0, bagian.indexOf("</section>"));
      expect(organ).not.toContain("<form");
      expect(organ).not.toContain('type="email"');
      expect(organ).not.toContain("<input");
      expect(html).not.toContain(">Siapkan akun</button>");
      // Dan di tempatnya: ke mana harus pergi.
      expect(html).toContain("/admin/organ");
    }
  });
});

describe("AUTH-002-INVITE menyetel Aktif pada pegawai yang belum aktivasi", () => {
  const invited = { principalType: "EMPLOYEE" as const, status: "invited" as const };

  it("memperingatkan, karena Aktif tidak memberi pegawai itu cara masuk", () => {
    // Inilah langkah yang paling wajar diambil HC ketika emailnya gagal, dan yang paling tidak
    // menolong: HCIS berkata aktif, Akun SQ tetap tanpa kata sandi, undangannya dicabut.
    expect(perluPeringatanSetelAktif(invited, "active", true)).toBe(true);
  });

  it("tidak memperingatkan untuk status selain Aktif atau account yang sudah aktif", () => {
    expect(perluPeringatanSetelAktif(invited, "suspended", true)).toBe(false);
    expect(perluPeringatanSetelAktif({ principalType: "EMPLOYEE", status: "active" }, "active", true)).toBe(false);
  });

  it("tidak memperingatkan saat HCIS belum memakai Akun SQ, atau untuk account Organ", () => {
    // Tanpa Akun SQ, Aktif memang bermakna: kata sandi lokal yang membuat orang bisa masuk.
    expect(perluPeringatanSetelAktif(invited, "active", false)).toBe(false);
    expect(perluPeringatanSetelAktif({ principalType: "FOUNDATION_BOARD", status: "invited" }, "active", true)).toBe(false);
  });
});

describe("AUTH-003-WA tombol tautan aktivasi untuk WhatsApp", () => {
  const pegawaiDisiapkan = {
    principalType: "EMPLOYEE" as const,
    status: "invited" as const,
    akunSqPrepared: true,
  };

  it("muncul di samping Kirim aktivasi untuk pegawai yang Akun SQ-nya sudah ada", () => {
    expect(bolehBuatTautanWhatsApp(pegawaiDisiapkan, true)).toBe(true);
  });

  it("tidak muncul sebelum Kirim aktivasi membuat Akun SQ-nya", () => {
    // Tanpa Akun SQ tidak ada kata sandi yang bisa dibuat; tombolnya hanya akan menipu HC.
    expect(bolehBuatTautanWhatsApp({ ...pegawaiDisiapkan, akunSqPrepared: false }, true)).toBe(false);
  });

  it("tidak muncul untuk akun yang sudah aktif, bukan pegawai, atau di mode lokal", () => {
    expect(bolehBuatTautanWhatsApp({ ...pegawaiDisiapkan, status: "active" }, true)).toBe(false);
    expect(bolehBuatTautanWhatsApp({ ...pegawaiDisiapkan, principalType: "FOUNDATION_BOARD" }, true)).toBe(false);
    expect(bolehBuatTautanWhatsApp(pegawaiDisiapkan, false)).toBe(false);
  });

  it("tidak menyebut kontak belum terverifikasi ketika Akun SQ tidak menjawab", () => {
    // "Belum terverifikasi" yang keliru akan mengirim HC mengejar masalah yang tidak ada.
    expect(labelVerifikasiKontak(null)).toBeNull();
    expect(labelVerifikasiKontak(undefined)).toBeNull();
    expect(labelVerifikasiKontak({ whatsappVerified: true, emailVerified: false })).toEqual({
      whatsapp: "WhatsApp terverifikasi",
      email: "Email belum terverifikasi",
    });
  });
});

describe("ORGAN-ACC-001 akun Organ Yayasan tidak dibuat dari HCIS", () => {
  const sumber = readFileSync(new URL("./AdminAccessPage.tsx", import.meta.url), "utf8");

  it("tidak lagi punya formulir yang membuat akun Organ", () => {
    // Formulir itu menulis baris tanpa Akun SQ dan tanpa surel, lalu menjawab berhasil. Dua kali
    // owner terjebak: tekanan pertama membuat baris mati, tekanan kedua ditolak "Email tersebut
    // sudah memiliki akun."
    expect(sumber).not.toContain("prepareBoardAccount");
    expect(sumber).not.toContain("submitBoardAccount");
    expect(sumber).not.toContain("boardEmail");
  });

  it("mengarahkan ke halaman SQ Hub yang benar", () => {
    expect(sumber).toContain("/admin/organ");
    expect(sumber).toContain("Belum punya Akun SQ");
  });
});
