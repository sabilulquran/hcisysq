# Verifikasi rilis production 2026-12-15 — `hcis-05ad4e8d-20261215`

**Spec:** OPS-MI8-REL-001 §8 (catatan bukti bertanggal).
**Status:** `RELEASED` — hidup di Mi8 sejak **13:16:35 WIB (06:16:35 UTC)**, 15 Desember 2026.
**Aturan yang dijalankan:** keputusan owner 2026-10-27 — rilis tanpa konfirmasi per langkah, dengan dry-run lebih dulu, backup sebelum migrasi, gerbang kandidat wajib lulus, rollback otomatis bila verifikasi gagal, dan bukan jam 19 UTC. Rilis berjalan **06:11:58–06:17:33 UTC**; pengamatan 06:18–06:28 UTC.

Rilis ini membawa **18 commit** sejak `hcis-64cd2e34-20261211`, dan **satu migrasi** (`0198`).

---

## 1. Isi

| PR hcisysq | Isi | Migration |
| --- | --- | --- |
| [#477](https://github.com/sabilulquran/hcisysq/pull/477) `1149af9b` | API menerima sesi HCIS lewat `Authorization: Bearer`; hook di tepi menaruh token ke tempat yang sudah dibaca seluruh API, sehingga tidak ada route yang perlu diubah satu per satu | — |
| [#480](https://github.com/sabilulquran/hcisysq/pull/480) `ec43dbf6` | Serah terima login Akun SQ ke aplikasi seluler: `GET /auth/mobile/start`, cabang mobile di `/auth/callback`, `POST /auth/mobile/exchange`, diikat PKCE | — |
| [#481](https://github.com/sabilulquran/hcisysq/pull/481) `05ad4e8d` | Logout aplikasi mengakhiri sesi Akun SQ juga: ID token sesi disimpan terenkripsi (AES-256-GCM, kunci `AUTH_ENCRYPTION_KEY`) dan dipakai sebagai `id_token_hint` saat sign-out | **`0198_auth_sessions_oidc_id_token.sql`** |

Ketiganya menyentuh autentikasi, jadi ketiganya sudah lewat **satu putaran review independen** di PR masing-masing (aturan owner), dan CI hijau pada ketiganya. `05ad4e8d` adalah merge terakhir, jadi pohon itu memuat ketiganya. Dokumen yang ikut: `docs/product/mobile-app-design.md` (MOBILE-001/002) dan OPS-MI8-REL-001 §4.12 (`424585a9`).

### Yang tidak berubah bagi pengguna hari ini

Seluruh jalur aplikasi seluler **mati** sampai `MOBILE_APP_REDIRECT_URI` diisi di `shared/final.env`. Kunci itu **sengaja tidak diisi** pada rilis ini: dua keputusan desain (M-09 dan M-10) belum diputuskan owner. Tanpa kunci itu `/auth/mobile/start` dan `/auth/mobile/exchange` menjawab 404 (§3.4). Jadi nilai rilis ini seluruhnya di sisi server: **celah logout tertutup** di kode yang berjalan, siap dipakai begitu kunci diisi.

PR [#478](https://github.com/sabilulquran/hcisysq/pull/478) (prefiks `__Host-` pada cookie sesi) **masih terbuka dan tidak ikut** rilis ini — karena itu rilis ini **tidak** memaksa siapa pun login ulang (§3.5).

## 2. Ringkasan rilis

| | |
| --- | --- |
| Rilis baru | `hcis-05ad4e8d-20261215` (hcisysq `main` `05ad4e8d967e1af6e35bfcb66daaff5e7608414e`) |
| Rilis lama / sasaran rollback | `hcis-64cd2e34-20261211` |
| Bundel | Actions run 49476504113; 18.150.814 bita, sha256 `fd7fefb0…bb45`, **170 migration**, 134 MB terpasang |
| Dry-run | `release-mi8.sh all` tanpa `--apply`: bersih; `release_lock=free`, `current_release=hcis-64cd2e34-20261211`, `target_release=absent`, `free_data_mb=13963`, `biometric_collection=OFF`, **pending: `0198` saja** |
| Backup | `/srv/hcis/backups/pre-release/hcis-05ad4e8d-20261215-20261215T061234Z.dump` (55.176.321 bita, sha256 `9012756d…7562`, `root:root 0600`) |
| `migrate-dryrun` | **PASS** — `dryrun_migrations=169->170 bundle=170 pending=1` pada salinan `sqcore_hcis_dryrun_20261215061300` (owner `sqcore_hcis_owner`), dipulihkan dari dump di atas lalu dijatuhkan |
| Migrate live | `0198_auth_sessions_oidc_id_token.sql`; `schema_migrations` **169 → 170** |
| Gate kandidat | **PASS 7/7** (API 3391 + web 3291) |
| Cutover | 06:16:35 UTC (13:16:35 WIB); HCIS kembali **±16 dtk** |
| Launcher / worker | `sq-core-launch.sh` `167aa1faa2b7ab26` → `afb444a7c805434b`; `sq-core-worker.sh` `27c319a2d5286ec7` → `9dfa8456fc3c4d3a` |
| Verifikasi | `verify OK` 06:17:33 UTC; **tidak ada rollback**; `release_lock=released` |
| Log lokal | `mi8-release-hcis-05ad4e8d-20261215-20261215T061158Z-all.log` (tidak di-commit) |

Dijalankan dari worktree `sq-suite/_wt/hcis-rel-05ad4e8d` lewat pembungkus `rel/apply-with-rollback.sh` — sama persis dengan rilis `64cd2e34` dan `746fc231` — yang menolak jam 19 UTC dan menjalankan `release-mi8.sh rollback --apply` bila `all` gagal sesudah cutover dimulai. **Rollback tidak terpicu.**

**Cadangan ini terbukti pulih.** Berbeda dengan rilis `64cd2e34` yang tanpa migrasi, di sini `migrate-dryrun` benar-benar memulihkan dump 06:12:34Z ke salinan dan menjalankan `0198` di atasnya lebih dulu. Jalur pemulihan itu berjalan penuh sebelum satu pernyataan pun menyentuh basis data hidup.

### Gerbang kualitas sebelum apa pun disentuh

Pohon `05ad4e8d` diuji ulang di worktree `sq-suite/_wt/hcis-rel-05ad4e8d` (detached) **sebelum** fase mana pun dijalankan: `npm ci` bersih, `npm run typecheck` lolos, dan vitest 8 berkas auth **126 uji lolos** — `auth-bearer-session`, `auth-mobile-handoff`, `auth-mobile-logout`, `auth-oidc-logout-hint`, `auth-service`, `auth-csrf`, `auth-crypto`, `auth-oidc-service`. Di antaranya dua uji yang persis menjaga §3.4: "answers 404 for GET /auth/mobile/start" dan "answers 404 for POST /auth/mobile/exchange" saat redirect aplikasi belum dikonfigurasi. Uji integrasi Postgres dilewati di sini karena tidak ada basis data lokal; semuanya hijau di CI PR masing-masing.

## 3. Verifikasi

Semua pembacaan basis data memakai `SET default_transaction_read_only=on` dan hanya mengambil agregat. Tidak ada nilai `final.env`, token, cookie, atau data pegawai yang disalin ke dokumen ini.

### 3.1 Versi hidup

`readlink /srv/hcis/current` → `releases/hcis-05ad4e8d-20261215`; `RELEASE.json` memuat `"sha": "05ad4e8d967e1af6e35bfcb66daaff5e7608414e"`. Fase `verify` lolos seluruhnya: `api release`, `web release`, `/health`, `/ready`, `no-store`, symlink `current`, worker hidup, tepat satu worker. Publik: `/api/health` → `{"status":"ok"}`, `/login` 200 dengan `cache-control: no-store`, `/assets/does-not-exist.js` 404.

Dibaca ulang 06:28 UTC, langsung dari `/proc`, bukan dari hasil skrip:

| Proses | `cwd` |
| --- | --- |
| API (node) | `/srv/hcis/releases/hcis-05ad4e8d-20261215/apps/api` |
| web (SPA server) | `/srv/hcis/releases/hcis-05ad4e8d-20261215/apps/web/dist` |

### 3.2 Pengamatan 10 menit

`sq-core-worker.log` diperiksa tiap menit dari 06:18 sampai 06:28 UTC. Peristiwa peluncuran terakhir tetap `[2026-12-15 13:16:52] launch service=hcis-web attempt=2` — **tidak ada peluncuran berulang**, tidak ada layanan yang gugur dan dinyalakan lagi. `hub.sabilulquran.or.id` dan `aset.sabilulquran.or.id` tetap menjawab 200; keduanya tidak di-restart.

### 3.3 Migrasi `0198` dan bentuk `auth_sessions`

| Pemeriksaan | Sebelum | Sesudah |
| --- | --- | --- |
| `schema_migrations` | **169** | **170** |
| Baris terakhir | `0197_payroll_pj_media_content_count.sql` | `0198_auth_sessions_oidc_id_token.sql` |
| Kolom `auth_sessions` | **9** | **12** |
| Kolom `oidc_id_token%` | **0** | **3** |
| Constraint `auth_sessions_oidc_id_token_complete` | **tidak ada** | **ada** |

Ketiga kolom baru, dibaca dari `information_schema`:

| Kolom | Tipe | Nullable |
| --- | --- | --- |
| `oidc_id_token_ciphertext` | `text` | **YES** |
| `oidc_id_token_iv` | `text` | **YES** |
| `oidc_id_token_tag` | `text` | **YES** |

Constraint `auth_sessions_oidc_id_token_complete` terpasang dengan `convalidated = true` — tervalidasi penuh, bukan `NOT VALID`. Validasi itu seketika karena tabelnya kecil: **124 baris**. `SET LOCAL lock_timeout = '3s'` di migrasi tidak pernah terpakai; tidak ada login yang mengantre di belakangnya.

Nullable tanpa default adalah yang membuat urutan `migrate` → `cutover` aman (OPS-MI8-REL-001 §4.5): di antara keduanya, build lama tetap melayani dan sekadar tidak pernah menulis ketiga kolom itu.

### 3.4 Jalur aplikasi seluler memang tertutup

`MOBILE_APP_REDIRECT_URI` **tidak ada** di `shared/final.env` (0 kecocokan), dan **tidak diisi** oleh rilis ini.

| Permintaan | Edge (`hcis.sabilulquran.or.id`) | Langsung ke API (`127.0.0.1:3301`) |
| --- | --- | --- |
| `GET /auth/mobile/start` | **404** | **404** |
| `POST /auth/mobile/exchange` | **404** | **404** |

Badan jawabannya `{"code":"MOBILE_LOGIN_DISABLED","message":"Login aplikasi belum aktif pada environment ini."}` — jadi route-nya memang ada di build yang berjalan dan sengaja ditutup, bukan sekadar tidak terdaftar. Itu bukti yang lebih kuat daripada angka 404 saja.

### 3.5 Tidak ada yang terlempar keluar

| | Sebelum rilis | Sesudah rilis |
| --- | --- | --- |
| `auth_sessions` | **124** | **124** |
| Sesi hidup (`revoked_at IS NULL`) | **110** | **110** |
| Baris dengan ID token tersimpan | — | **0** |
| `employees` | **328** | **328** |

Seratus sepuluh sesi yang hidup sebelum cutover masih hidup sesudahnya. Rilis ini tidak memaksa siapa pun login ulang — itu konsekuensi dari #478 yang sengaja ditinggal di luar.

### 3.6 Login peramban

Dijalankan sungguhan oleh owner pada 15 Desember 2026 pukul ~13:33 WIB (06:33 UTC), di atas rilis `05ad4e8d`, bukan disimpulkan dari uji.

**Masuk.** Owner membuka `https://hcis.sabilulquran.or.id/` dan dialihkan ke Akun SQ (`login.sabilulquran.or.id`, realm `sq-staff`, client `hcis`, `redirect_uri` `…/auth/callback`, `code_challenge_method=S256`) — bentuk permintaan yang sama persis dengan sebelum rilis. Setelah kredensial diisi, HCIS membuka `/app` dengan beranda terisi penuh. Deep link `/app/leave` dibuka **dan di-refresh keras**: SPA fallback menjawab dan layar Cuti Tahunan tergambar lagi.

**Yang dicatat server.** Dua sesi baru lahir (`auth_sessions` 124 → 126, hidup 110 → 112), dan **keduanya dengan `oidc_id_token_ciphertext` NULL**. Itu tepat seperti yang dirancang `0198`: sesi peramban tidak mengisi ketiga kolom baru dan tetap memakai cookie `hcis_oidc_id_token`-nya sendiri. Jumlah baris yang menyimpan ID token tetap **0** sepanjang seluruh pemeriksaan.

**Keluar, dan sesi Akun SQ ikut berakhir.** Lewat Menu akun → **Keluar**: peramban melewati `login.sabilulquran.or.id` (RP-initiated logout) dan tepat **satu** sesi dicabut (hidup 112 → 111, `revoked_last_10min=1`) — bukan borongan. Membuka `https://hcis.sabilulquran.or.id/` lagi sesudahnya menampilkan **formulir kata sandi Akun SQ**, bukan masuk diam-diam. Jadi sesi Akun SQ benar-benar berakhir, persis seperti sebelum rilis.

Sesi di peramban kedua tidak terpengaruh — toples cookie-nya terpisah, dan logout RP-initiated memang hanya mengakhiri sesi peramban yang melakukannya.

## 4. Yang sengaja tidak dikerjakan

- **`MOBILE_APP_REDIRECT_URI` tidak diisi.** M-09 dan M-10 belum diputuskan owner; sampai itu terjadi, seluruh jalur seluler tetap 404 (§3.4). Mengisinya kelak **tidak** perlu rilis baru — cukup perubahan `final.env` dan restart, karena kodenya sudah ada di production.
- **PR #478 tidak ditarik masuk.** Masih terbuka; prefiks `__Host-` akan memaksa semua orang login ulang dan itu rilis tersendiri.
- **Tidak ada aplikasi lain yang disentuh.** Hub, Aset, SPMB, Keluarga, Karir, Kirim, Kerja tidak di-restart dan tidak dinaikkan versinya.
- **Basis data tidak di-rollback** dan dump 06:12:34Z tidak dipulihkan ke production — tidak ada yang gagal.

## 5. Retensi

Dump pra-rilis dan penanda `.dryrun`/`.marker` disimpan 30 hari (OPS-MI8-REL-001 §6). Direktori `releases/hcis-64cd2e34-20261211` tetap utuh sebagai sasaran rollback, begitu pula salinan `sq-core-launch.sh.pre-hcis-05ad4e8d-20261215` dan `sq-core-worker.sh.pre-…` sebagai bukti audit.
