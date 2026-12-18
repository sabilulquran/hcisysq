import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * The app shell, checked instead of only written down. HCIS's copy of SQ-Hub's
 * `apps/web/src/app-shell.test.ts`; the rule itself lives in sabilulquran/SQ-Hub
 * `docs/design/sq-core-app-shell.md` ("Wajib untuk aplikasi baru") and the checklist in
 * `docs/development/daftar-periksa-aplikasi-baru.md`. Every repository keeps its own copy,
 * because a test can only reach the frames in its own repository.
 *
 * Until this existed the rule was read by whoever remembered it: Al-Qur'an shipped with no
 * launcher at all, so from inside it there was no way back to the other applications, and Kerja
 * hid its account menu on the very screen that refused somebody — the screen where they most
 * need the way out.
 *
 * What is checked is the frame of an application: the file that draws the header with the
 * application's own brand lockup. Anything a frame is missing is named in the failure, with the
 * file, so the next frame learns the rule the first time its test run goes red.
 */

const sourceRoot = fileURLToPath(new URL(".", import.meta.url));

/**
 * Frames that are allowed to stand without a launcher or an account menu, each with the reason.
 * A new entry is a decision, not a convenience. Keys are paths relative to `apps/web/src`, with
 * "/" separators.
 */
const PENGECUALIAN: Record<string, string> = {
  "pages/PublicCardCheckPage.tsx":
    "Halaman cek kartu pegawai (EMP-012 D-11) yang dibuka dari QR di kartu cetak: publik, tanpa " +
    "sesi dan tanpa akun apa pun, jadi tidak ada akun untuk ditampilkan dan daftar peluncur SQ " +
    "Hub tidak berlaku bagi pembacanya.",
  "pages/PublicRewardVerifyPage.tsx":
    "Halaman cek sertifikat penghargaan (REWARD-001 §9) yang dibuka dari tautan tercetak: " +
    "publik, tanpa sesi dan tanpa akun apa pun, sama seperti halaman cek kartu pegawai.",
};

async function berkasSumber(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await berkasSumber(path)));
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith(".tsx")) continue;
    if (/\.(?:test|spec)\.[^.]+$/.test(entry.name)) continue;
    files.push(path);
  }
  return files;
}

/**
 * A frame draws the header of an application: a `<header>` carrying the application's own brand
 * mark. A card header inside a dialog, or a section header on a page, has neither.
 */
function adalahRangka(source: string): boolean {
  return /<header[\s>]/.test(source) && /BrandLockup|ysq-mark/.test(source);
}

async function rangkaAplikasi(): Promise<Array<{ nama: string; source: string }>> {
  const files = await berkasSumber(sourceRoot);
  const frames: Array<{ nama: string; source: string }> = [];
  for (const file of files) {
    const source = await readFile(file, "utf8");
    if (!adalahRangka(source)) continue;
    frames.push({ nama: relative(sourceRoot, file).split(sep).join("/"), source });
  }
  return frames;
}

describe("rangka aplikasi SQ Suite (SQ-Hub docs/design/sq-core-app-shell.md)", () => {
  it("menemukan rangka aplikasi web di repo ini", async () => {
    const frames = await rangkaAplikasi();
    // A guard that finds nothing guards nothing. CoreShell (ruang pegawai dan administrasi),
    // dashboard Organ Yayasan, dan dua halaman cek publik adalah rangka yang ada hari ini.
    expect(frames.length).toBeGreaterThanOrEqual(3);
  });

  it("memasang peluncur dan menu akun di setiap rangka", async () => {
    const kurang = (await rangkaAplikasi())
      .filter((frame) => !(frame.nama in PENGECUALIAN))
      .map((frame) => ({
        nama: frame.nama,
        hilang: [
          // The rendered element, not the import: a frame that keeps the import and drops the
          // element has still lost the way back, and that is exactly what happened to Al-Qur'an.
          frame.source.includes("<AppLauncher") ? null : "AppLauncher (peluncur aplikasi, jalan kembali ke SQ Hub)",
          frame.source.includes("<AccountMenu") ? null : "AccountMenu (avatar, nama, peran, Keluar)",
        ].filter((item): item is string => item !== null),
      }))
      .filter((frame) => frame.hilang.length > 0)
      .map((frame) => `${frame.nama}: kurang ${frame.hilang.join(" dan ")}`);

    expect(
      kurang,
      "Setiap rangka aplikasi wajib memasang peluncur dan menu akun di baris kanan header, " +
        "berurutan Notifikasi → Peluncur → Menu akun (SQ-Hub docs/design/sq-core-app-shell.md), " +
        "di semua keadaan layar: saat memuat, saat ditolak, dan saat gagal. " +
        "Bila sebuah layar memang sah tanpa keduanya, tambahkan ke PENGECUALIAN di berkas uji ini " +
        "beserta alasannya.",
    ).toEqual([]);
  });

  it("tidak menyimpan pengecualian yang sudah tidak ada", async () => {
    const frames = new Set((await rangkaAplikasi()).map((frame) => frame.nama));
    for (const [nama, alasan] of Object.entries(PENGECUALIAN)) {
      expect(frames, `Pengecualian "${nama}" tidak lagi menunjuk rangka mana pun; hapus dari daftar.`).toContain(nama);
      expect(alasan.length, `Pengecualian "${nama}" harus menyebut alasannya.`).toBeGreaterThan(40);
    }
  });

  it("menaruh peluncur sebelum menu akun, seperti urutan yang ditetapkan", async () => {
    const salah = (await rangkaAplikasi())
      .filter((frame) => !(frame.nama in PENGECUALIAN))
      .filter((frame) => {
        // The first mention of each in the rendered header: the launcher is drawn before the menu.
        const peluncur = frame.source.indexOf("<AppLauncher");
        const akun = frame.source.indexOf("<AccountMenu");
        return peluncur >= 0 && akun >= 0 && peluncur > akun;
      })
      .map((frame) => frame.nama);

    expect(salah, "Urutan baris kanan header: Notifikasi → Peluncur → Menu akun.").toEqual([]);
  });
});
