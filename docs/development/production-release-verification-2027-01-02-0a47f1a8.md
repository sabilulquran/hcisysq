# Verifikasi rilis production 2027-01-02 — `hcis-0a47f1a8-20270102`

Spesifikasi: **OPS-SRV-REL-001** (`docs/development/server-hcis-release.md`), **HELP-001 §8.5**
(`docs/domain/help-center.md`).

Rilis ini membawa isi Pusat Bantuan yang mengikuti menu yang tersisa (migration `0207`), lalu
menerbitkan isi awal enam topik dengan `scripts/server/help-publish-initial-content.sql`. Catatan ini
juga memuat bukti production bahwa Kalender & Rapat (CAL-001), Nomor Surat (DOC-003), dan Tugas
Checklist (EMP-014) sudah tidak ada; ketiganya masuk production lewat rilis `hcis-764af4be-20270102`
(`production-release-verification-2027-01-02-764af4be.md` butir 6 mencatatnya sebagai belum diperiksa).

## 1. Apa yang dirilis

| | HCIS |
| --- | --- |
| Rilis | `hcis-0a47f1a8-20270102` |
| Rilis sebelumnya | `hcis-10f4083d-20270102` |
| Commit | `0a47f1a88802536e28c3efa6fef95f2d20594d98` |
| Cara dibangun | workflow `Build HCIS Release Bundle`, `platform=linux/amd64`, run `53338094546`, artefak `hcis-server-0a47f1a8` |
| sha256 bundel | `0a600251663423f770e14a3c6c3e34df196dd1bad26a1a1ae8a34484264cea08` |
| Migrasi | 179, **satu diterapkan pada rilis ini**: `0207_help_center_remaining_menus.sql` |
| Cutover | 2027-01-03 01:22:53 WIB (2027-01-02 18:22:53 UTC) |

Isi sejak rilis sebelumnya:

| PR | Isi |
| --- | --- |
| #543 | ORG-012: kepanitiaan menjadi bagian Jabatan Saya dan selesai otomatis |
| #544 | HELP-001 §8.5: isi Pusat Bantuan mengikuti menu yang tersisa; skrip penerbitan |
| #545 | Dokumen saja |

#543 ikut terbawa karena rilis selalu mengambil `origin/main`. Ia tidak membawa migration dan lolos
gate rilis yang sama; perilakunya tidak diperiksa di catatan ini.

Di luar jam 19 UTC dan 20 menit sebelumnya. `release_lock=free` sebelum mulai, `release_lock=released`
sesudahnya. Seluruh `all --apply` berjalan 113 detik (18:21:21–18:23:14 UTC).

## 2. Gate dan dry-run, sebelum apa pun berubah

Dry-run penuh lebih dulu (`exit=0`, 18:20 UTC): `preflight OK`, target sama dengan `origin/main`,
checksum bundel cocok, `biometric_collection=OFF`, satu migration tertunda (`0207`), gate TRIP-002 lolos.

Pada `--apply`:

- `migrate_dryrun=PASS`: backup pra-rilis dipulihkan ke salinan `sqcore_hcis_dryrun_20270102182151`,
  `0207` dijalankan di sana sebagai `sqhcis`, lalu salinannya dihapus. Basis data hidup belum disentuh.
- `0207` diterapkan ke basis data hidup (18:22:39–18:22:42 UTC).
- `candidate_gate=PASS`: 7 pemeriksaan lulus pada API dan web kandidat (`:3391`, `:3291`).

## 3. Backup sebelum rilis

`/srv/hcis/backups/pre-release/hcis-0a47f1a8-20270102-20270102T182137Z.dump`, 64 508 059 bita,
mode `0600`, sha256 `224c97a2cab241a8e6476e1518b9a73c1c7ecf686ab38126dc6a0c4b1b7b905a`.
`final.env` tidak diubah.

## 4. Sesudah cutover

`previous_release=hcis-10f4083d-20270102`, `current -> releases/hcis-0a47f1a8-20270102`,
`running_release=hcis-0a47f1a8-20270102 after ~2s`. **12 pemeriksaan verify PASS.** Tidak ada rollback.

Diambil 18:23–18:24 UTC, tanpa masuk sebagai pengguna mana pun:

| Pemeriksaan | Jawaban |
| --- | --- |
| `sudo sq-suite-cek` | 17 layanan `active health=200`, tidak ada yang lain |
| `NRestarts` `sq-hcis` / `sq-hcis-web` | 0 / 0 |
| Baris log `sq-hcis` tingkat error sejak cutover | 0 |
| `GET https://hcis.sabilulquran.or.id/api/health` | `200` |
| `GET /api/help/overview`, `/api/help/articles` tanpa sesi | `401` |

## 5. Migration 0207 di production

Sebelum (diukur baca-saja 2027-01-02, rilis `hcis-0376ddcd-20270102`): 89 artikel, semuanya isi awal;
6 terbit (Kehadiran), 83 draf, 7 di antaranya topik `CALENDAR`; kontak HC 0.

Sesudah migration (18:23:30 UTC):

| Pemeriksaan | Jawaban |
| --- | --- |
| `schema_migrations` memuat `0207_help_center_remaining_menus.sql` | ya |
| Peristiwa audit bertanda migration `0207` | `removed` 7, `created` 3, `seed_corrected` 4, `edited` 2 (sesuai harapan review) |
| Artikel | 85: 6 terbit, 79 draf; topik `CALENDAR` 0; topik `PROFILE` 3 |
| Panduan Kehadiran dan Clock In/Out | versi 3, terbit, memuat aturan hari kerja berjadwal |
| FAQ "Saya lupa absen masuk atau pulang" | versi 2, terbit, memuat aturan hari kerja berjadwal |
| Artikel yang pernah disentuh orang (`updated_by_account_id` terisi) | 0 |

## 6. Penerbitan isi awal (`HELP-PUBLISH-20270102`)

Dijalankan dengan skrip dari commit yang dirilis, lewat `psql` sebagai `postgres`, topik bawaan
(`GENERAL,PROFILE,ATTENDANCE,LEAVE,PAYSLIP,APPROVALS`).

| Langkah | Hasil |
| --- | --- |
| Uji coba (bawaan) | 35 artikel akan terbit: Persetujuan 7, Kehadiran 3, Umum & akun 9, Cuti & izin 7, Slip gaji 6, Profil & jabatan 3; `ROLLBACK`, tidak ada yang berubah |
| `-v apply=1` (18:23:53 UTC) | `INSERT 0 35`, `COMMIT`, `APPLIED` |
| Sesudahnya | 41 terbit, 44 draf; 35 peristiwa `help.article.published` bertanda operasi, tanpa actor |
| Uji coba kedua | `INSERT 0 0`: tidak ada lagi yang perlu diterbitkan |

Terbit per topik: Umum & akun 9, Profil & jabatan 3, Kehadiran 9, Cuti & izin 7, Slip gaji 6,
Persetujuan 7. Delapan panduan singkat terbit: Memulai HCIS, Profil Saya, Jabatan Saya, Bagan
Organisasi, Kehadiran dan Clock In/Out, Cuti & Izin, Slip Gaji, Persetujuan.

Masih draf (44), menunggu keputusan menu mana yang dibuka (OPS-CLOSE-001 W11): Lembur 6, Perjalanan
dinas 6, Pelatihan 6, Pinjaman 6, Reimbursement 4, Asset Saya 5, Dokumen 5, Kinerja 6.

## 7. Tiga fitur yang dikeluarkan, dibuktikan dari server

Diukur pada `hcis-764af4be-20270102` (17:57 UTC) dan diulang pada rilis ini (18:24 UTC):

| Pemeriksaan | Jawaban |
| --- | --- |
| `GET /api/me/meetings`, `/api/me/calendar`, `/api/admin/meetings` | `404` |
| `GET /api/letters/me/options`, `/api/admin/letters/numbers` | `404` |
| `GET /api/me/checklist-tasks`, `/api/admin/checklists/runs` | `404` |
| Pembanding: rute yang ada dan butuh sesi (`/api/assets/me`, `/api/help/overview`) | `401` |
| Berkas web yang memuat `/app/calendar`, `/app/letters`, `/admin/letters`, `/app/checklists`, `/admin/checklists`, `/admin/meetings` | 0 |
| Berkas web yang memuat "Kalender & Rapat", "Nomor Surat", "Tugas Checklist", "Kalender & rapat" | 0 |
| Pembanding: berkas web yang memuat "Jabatan Saya", "Bagan Organisasi", "/app/help", "Profil & jabatan" | 1 |

Alamat layar lama (`/app/calendar` dan seterusnya) tetap menjawab `200` karena web adalah satu
halaman; aplikasinya sendiri tidak lagi punya rute itu (berkas web tidak memuat alamatnya).

## 8. Yang belum diperiksa

- Layar `/app/help` di browser dengan sesi pegawai: hanya bisa dilakukan owner atau pegawai. Yang
  terbukti adalah keadaan artikel di basis data dan uji otomatis rute baca (hanya `PUBLISHED`).
- Kontak HC masih 0. Banyak artikel menyuruh pegawai menghubungi HC lewat kontak di halaman Bantuan;
  sampai HC mengisinya di `/admin/help`, halaman menampilkan teks pengganti.
- Perilaku #543 di production.
- Pengamatan sesudah rilis dilakukan sekali, bukan terus-menerus.

## 9. Jalur kembali

- **Rilis:** `scripts/server/release-server.sh rollback --bundle hcis-0a47f1a8-20270102.tar.gz --sha 0a47f1a8… --apply --confirm RELEASE_0a47f1a8`
  mengembalikan ke `hcis-10f4083d-20270102`, yang tetap ada di server. Rilis lama berjalan di atas
  basis data yang sudah dimigrasi (HELP-001 §8.5).
- **Penerbitan:** skrip yang sama dengan `-v mode=rollback` (uji coba dulu, lalu `-v apply=1`)
  mengembalikan 35 artikel itu menjadi draf, kecuali yang sudah disentuh orang sesudahnya.
- **Artikel Kalender:** dapat dipulihkan dari backup butir 3; tidak ada layar yang membutuhkannya.
