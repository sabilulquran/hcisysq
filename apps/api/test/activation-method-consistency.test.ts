// AUTH-002-INVITE: layar Akun & Akses dan layar detail pegawai sama-sama memutuskan apa yang
// ditawarkan dari `activationMethod`. Keduanya dibaca dari satu berkas rute yang sama, jadi satu
// yang diubah tanpa yang lain membuat layar detail pegawai kembali menawarkan tautan kata sandi
// HCIS yang di production selalu ditolak. Uji ini menjaga keduanya tetap sejalan.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const BERKAS = join(here, "..", "src", "modules", "employees", "admin-org-access-routes.ts");

const EKSPRESI = /activationMethod: config\.AUTH_MODE === "oidc" \? "invitation" : "link",/g;

describe("activationMethod", () => {
  const isi = readFileSync(BERKAS, "utf8");

  it("dikirim oleh daftar akun dan oleh detail pegawai, dengan ungkapan yang sama persis", () => {
    expect(isi.match(EKSPRESI)).toHaveLength(2);
  });

  it("tidak pernah dibaca dari sumber lain selain AUTH_MODE", () => {
    // Satu-satunya hal yang menentukan modenya adalah AUTH_MODE; sebuah bidang basis data atau
    // tanda lain akan membuat dua layar ini bisa berbeda pendapat untuk pegawai yang sama.
    // Yang dipindai hanya baris properti, supaya menyebut nama bidangnya di dalam komentar tidak
    // memerahkan uji ini pada perubahan yang tidak ada hubungannya.
    const semua = isi.match(/^\s*activationMethod:[^\n]*/gm) ?? [];
    for (const baris of semua) expect(baris).toContain("config.AUTH_MODE");
  });
});
