# Verifikasi rilis production — `hcis-edbde132-20261221`

Spesifikasi jalur rilis: OPS-MI8-REL-001 (`docs/development/mi8vps-hcis-release.md`).
Isi rilis: **AUTH-MON-001** — pantauan aktivasi dan lencana "baru aktif" di panel HC
(`docs/domain/account-activation.md`).

## Ringkas

| Hal | Nilai |
| --- | --- |
| Rilis sebelumnya | `hcis-b9b3abec-20261221` |
| Rilis baru | `hcis-edbde132-20261221` |
| Commit merge | `edbde132` (PR #505, squash) |
| Cutover | 21 Des 2026 **11:28:00 WIB = 04:28 UTC** |
| Migration | **nol** (`pending migrations: none` pada preflight, `migrate` no-op) |
| Gate kandidat | **7/7 PASS** |
| Verifikasi | **11/11 PASS** |
| Rollback | tidak dijalankan |
| Kunci rilis | diambil dan **dilepas** (`release_lock=released`) |
| Jam backup (19 UTC) | tidak disentuh |

Bundel: `hcis-edbde132-20261221.tar.gz`,
sha256 `7faea478e2dfda68d648f02956e32ece6b14d93dce11cb8b9dd963503b5cb210`, 175 migration di dalam
bundel (seluruhnya sudah terpasang). Ruang bebas sebelum rilis: 6819 MB.

## Bukti bahwa perubahannya benar-benar **disajikan**

Bukan sekadar terpasang. Entry asset berpindah ke `/assets/index-Bm3E5BtS.js`, dan berkas yang
diambil dari `https://hcis.sabilulquran.or.id` **identik** dengan berkas di direktori rilis:

| | sha256 (24 karakter pertama) |
| --- | --- |
| `/srv/hcis/releases/hcis-edbde132-20261221/apps/web/dist/assets/index-Bm3E5BtS.js` | `89f4d7d1bba7f9f28545efbf` |
| `https://hcis.sabilulquran.or.id/assets/index-Bm3E5BtS.js` (2.546.059 byte, HTTP 200) | `89f4d7d1bba7f9f28545efbf` |

Teks baru ada di dalam berkas publik itu: "Pantauan aktivasi" (2), "baru aktif" (2), "tidak
berlaku lagi" (3). `GET /login` menjawab 200.

## Urutan yang dijalankan

Dry-run bersih lebih dulu (`release_lock=free`, `pending migrations: none`, `preflight OK`), lalu
`--apply --confirm RELEASE_edbde132`. Gate kandidat menjalankan rilis baru di port terpisah
(API :3391, web :3291) sebelum menyentuh production: `api /health`, `api /ready`, `web / status`,
`web / no-store`, `web /login`, `web entry asset immutable`, `web missing asset 404` — seluruhnya
PASS, lalu keduanya dihentikan.

Cutover menyunting hanya baris yang menyebut rilis HCIS pada `sq-core-launch.sh` (4 baris) dan
`sq-core-worker.sh` (2 baris), dengan salinan `*.pre-hcis-edbde132-20261221` sebagai jalur
rollback. Worker dimulai ulang (pid 9310), `hcis` dan `hcis-web` dimulai ulang 11:28:00 WIB, dan
rilis baru melayani production ~20 detik kemudian.

Verifikasi sesudah cutover: `api release`, `web release`, `api /health`, `api /ready`,
`web / no-store`, `current symlink`, `worker alive`, `exactly one worker`, lalu lewat jalur publik
`/api/health`, `/login`, dan `/assets/does-not-exist.js` — 11/11 PASS.

## Angka pantauan aktivasi di production sesudah rilis

Dibaca baca-saja dengan query yang sama persis seperti rute barunya, 21 Des 2026:

| | Jumlah |
| --- | --- |
| Pegawai aktif berakun | **73** |
| Sudah aktif | 3 |
| Menunggu dibuka | 4 |
| Kedaluwarsa | 0 |
| **Belum pernah dikirimi apa pun** | **66** |
| Tidak berlaku (ditangguhkan/nonaktif) | 0 |
| Baru aktif (7 hari) | 2 |

Keenam puluh enam akun itu dibuat **25 Agustus 2026** dan belum pernah dikirimi apa pun — 118 hari
menggantung. Itulah angka yang sebelum hari ini tidak muncul di layar mana pun, dan sekarang
menjadi baris pertama yang dilihat HC ketika membuka **Pantauan aktivasi**.

## Yang **tidak** berubah

Tidak ada migration, tidak ada perubahan skema, tidak ada data production yang disentuh. Tidak ada
undangan yang dikirim, tidak ada tautan aktivasi yang diterbitkan, tidak ada akun yang diaktifkan.
`AKUN_MAIL_MODE` tetap seperti sebelumnya. Dua rute yang ditambahkan keduanya `GET` di balik izin
`access.manage` dan hanya membaca.

## Rollback bila diperlukan

`scripts/mi8/release-mi8.sh rollback --sha edbde132… --apply` mengembalikan
`sq-core-launch.sh`/`sq-core-worker.sh` dari salinan `*.pre-hcis-edbde132-20261221` dan `current`
ke `hcis-b9b3abec-20261221`. Karena nol migration, tidak ada langkah basis data pada rollback;
dump pra-rilis tetap dibuat di `/srv/hcis/backups/pre-release` sesuai gate.

## Masih terbuka

Butir-butir OPS-CLOSE-001 yang tidak disentuh rilis ini: 66 akun masih perlu **Kirim aktivasi**
(sekarang terlihat dan bisa dikerjakan dari satu layar), Akun SQ Direktur (NIP …309) belum
disiapkan, `AKUN_MAIL_MODE=smtp` masih menunggu kata sandi kotak surat `akun@`, 91 dari 97 pegawai
`leave_entitlement_group`-nya kosong (W16), dan jalur aktivasi Organ Yayasan tetap belum terbukti.
