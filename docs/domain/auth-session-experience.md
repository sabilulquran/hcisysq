> **RETIRED / ARCHIVED — DO NOT DEPLOY — DO NOT RECREATE.** Staging references and staging commands in this document are historical evidence. The production VPS is production-only by owner decision of 2 October 2026. See the permanent-retirement runbook; historical staging instructions do not authorize deployment.

# Shared Identity Session Experience

**Status:** ACCEPTED  
**Specification:** AUTH-003 — Shared Identity Session Experience  
**Related:** AUTH-001, AUTH-002, AUTH-010, AUTH-012, AUTH-013, `HUB-IMPL-003`

Dokumen ini menetapkan pengalaman sesi/account HCIS setelah autentikasi Staff dipindahkan ke SQ Identity. Scope ini tidak memindahkan business authorization HCIS ke platform dan tidak menjadikan HCIS pemilik credential global.

## Actor dan tujuan

Actor utama adalah pegawai yang sudah memiliki sesi HCIS valid melalui SQ Identity.

Tujuan pengguna:

- dapat menemukan identitas account yang sedang digunakan dari shell HCIS;
- memiliki jalur `Keluar` yang jelas di desktop maupun mobile;
- mendapat pesan yang membedakan kegagalan autentikasi SQ Identity dari penolakan/ketidaktersediaan Application Access;
- melihat affordance `Akun Saya` tanpa membuat HCIS menjadi pemilik password, MFA, recovery, atau security settings bersama.

## Precondition

- HCIS berjalan pada `AUTH_MODE=oidc` untuk alur SQ Identity, atau pada local mode untuk compatibility path yang masih berlaku;
- sesi aplikasi tetap memakai sesi server-side `hcis_session`, yang dibawa sebagai cookie oleh
  peramban dan sebagai `Authorization: Bearer` oleh klien tanpa cookie jar (aplikasi seluler,
  MOBILE-001); keduanya sesi yang sama, dengan izin dan pencabutan yang sama;
- nama cookie-nya `__Host-hcis_session` di mana pun cookie `Secure` (SEC-11), supaya aplikasi SQ
  Suite lain pada domain terdaftar yang sama tidak bisa menanam sesi pilihannya; nama tanpa
  prefiks ditolak di sana, dan hanya dipakai pada pengembangan lokal tanpa HTTPS;
- Application Access tetap diperiksa pada pembuatan sesi baru sesuai `HUB-IMPL-003`, bukan pada setiap request aplikasi;
- domain role/permission HCIS tetap ditentukan HCIS.

## Account menu

Shell pegawai menampilkan account menu dari dua affordance desktop yang konsisten:

1. profile/avatar di kanan atas;
2. user card di bagian bawah sidebar.

Pada mobile, profile/avatar di header tetap terlihat dan membuka menu yang sama. Mobile tidak boleh bergantung pada sidebar desktop untuk keluar.

Menu minimum:

- nama dan konteks jabatan/unit yang sudah tersedia di shell;
- `Akun Saya`;
- `Keluar`.

### `Akun Saya`

`Akun Saya` adalah affordance menuju shared **SQ Account Center**, bukan halaman pengelolaan credential lokal HCIS.

Sampai SQ Account Center memiliki URL yang benar-benar tersedia pada environment tersebut, item tetap terlihat sebagai target platform tetapi disabled/berstatus `Segera`. HCIS tidak boleh membuat halaman password/MFA/recovery lokal hanya untuk mengisi kekosongan ini.

Ketika target platform tersedia pada milestone berikutnya, item dapat menjadi deep-link tanpa mengubah ownership credential.

## Logout

`Keluar` memanggil kontrak resmi `POST /auth/logout`.

Perilaku:

- HCIS selalu menghapus sesi lokal dan cookie sesi;
- local-auth compatibility path kembali ke entry HCIS setelah sesi dihapus;
- OIDC path mengikuti `logoutUrl` yang dibentuk backend untuk RP-initiated logout SQ Identity;
- UI tidak melakukan redirect lokal kedua yang dapat menimpa redirect end-session;
- tombol menunjukkan progress dan tidak dapat dipicu berulang selama request berjalan;
- bila request logout gagal sebelum redirect, user mendapat error generik yang dapat dicoba ulang.

Keycloak meminta konfirmasi logout ("Keluar dari Akun SQ?") bila RP-initiated logout tidak membawa `id_token_hint`. Halaman itu kedaluwarsa setelah beberapa menit; pada Keycloak 26.7.2 konfirmasi basi menghasilkan "Log keluar gagal", dan bila form yang sama dikirim ulang (misalnya setelah Back) Keycloak mengembalikan internal server error (temuan owner 2026-10-18). UI tetap tidak menyembunyikan konfirmasi dengan CSS/JS. Kontrak RP-initiated logout kini:

- saat callback OIDC berhasil, backend menyimpan ID token Akun SQ di cookie `hcis_oidc_id_token` (HttpOnly, SameSite=Lax, Secure di production, umur sama dengan sesi). Token tidak disimpan di database, localStorage, atau log;
- `POST /auth/logout` mengirim token itu sebagai `id_token_hint` bersama `client_id` dan `post_logout_redirect_uri`, lalu menghapus cookie sesi dan cookie ID token. Keycloak memverifikasi tanda tangan hint dan langsung memutus SSO tanpa halaman konfirmasi, jadi terminasi SSO tetap terjadi;
- bila HCIS tidak memegang ID token (misalnya login ditolak HCIS sehingga tidak ada sesi, atau cookie tidak berbentuk JWS), `logoutUrl` tetap dibentuk tanpa hint dan Keycloak menampilkan konfirmasinya.

## OIDC callback failure UX

Backend tetap menjadi sumber klasifikasi failure. Callback tidak boleh menaruh token, authorization code, issuer subject, atau detail internal pada URL browser.

Setelah callback gagal, route hanya meneruskan kategori aman berikut ke login page:

| Backend outcome | Browser category | Pesan pengguna |
| --- | --- | --- |
| `HCIS_ACCESS_DENIED` | `access_denied` | Identitas berhasil dikenali, tetapi account belum mendapat akses HCIS. |
| `APPLICATION_ACCESS_UNAVAILABLE` | `access_unavailable` | Hak akses belum dapat diverifikasi; user diminta mencoba lagi. |
| `ACCOUNT_INACTIVE` | `account_inactive` | Account HCIS sedang tidak aktif; user diarahkan ke Human Capital bila perlu diperiksa. |
| semua callback/mapping/provider failure lain | `oidc_failed` | Kegagalan masuk SQ Identity generik tanpa detail sensitif. |

`OIDC_ACCOUNT_NOT_MAPPED`, invalid/expired state, token-validation failure, provider error, dan unexpected error tidak dibedakan di URL browser.

## AUTH-012 — Masuk langsung ke Akun SQ

**Status:** ACCEPTED (owner, 2026-10-21)

Pada `AUTH_MODE=oidc`, halaman perantara "Masuk dengan Akun SQ" tidak lagi ditampilkan bila tidak ada kegagalan sebelumnya. Keycloak (realm `sq-staff`) sudah meneruskan tanpa interaksi bila sesi SSO Akun SQ masih aktif, sehingga HCIS cukup langsung membuka route start.

- Actor: pengunjung tanpa sesi HCIS yang membuka `/` atau route terlindungi.
- Flow: route terlindungi mengarahkan ke `/?returnTo=<path>`; login entry memeriksa `/auth/mode`, lalu `window.location.replace("/api/auth/oidc/start?returnTo=<path>")`. Selama itu hanya tampil status netral "Membuka Akun SQ…", bukan halaman hero.
- `returnTo` hanya path same-origin yang diawali satu `/` (maksimal 512 karakter); `//`, backslash, scheme, karakter kontrol, serta path `/api/*` dan `/auth/*` ditolak. API memvalidasi ulang, menyimpannya di baris `auth_oidc_transactions.return_to` (migration `0060`), dan callback sukses mengarah ke nilai dari transaksi itu, tidak pernah dari query callback. Nilai tidak aman diabaikan dan login tetap berjalan ke `/`.
- Failure: bila ada query `authError`, login entry tidak memulai otomatis seperti biasa; pesan kategori di atas tampil dengan tombol "Masuk dengan Akun SQ" sebagai percobaan ulang (membawa `returnTo` bila ada). Satu-satunya pengecualian adalah coba-ulang otomatis sekali untuk `oidc_failed` (Rev 2 di bawah). Gagal memuat mode tetap fail closed.
- Tidak ada `prompt=none`, direct grant/ROPC, atau form kata sandi. Local mode tetap memakai `LoginForm`.
- Audit: tidak ada event baru; event OIDC yang ada tetap berlaku.

### AUTH-012 Rev 2 — coba ulang otomatis sekali setelah callback gagal (2026-11-24)

**Status:** ACCEPTED (owner, 2026-11-24: "Ya, perbaiki" atas audit login yang mendarat di tombol "Masuk dengan Akun SQ").

Temuan audit: transaksi OIDC HCIS hidup 10 menit (`TRANSACTION_TTL_MINUTES`, cookie state SEC-05 `Max-Age=600`), sedangkan halaman masuk Akun SQ (realm `sq-staff`, `login_lifespan`) hidup 30 menit. Halaman masuk yang dibiarkan 10–30 menit (tab dipulihkan, layar ponsel mati) membuat Keycloak menerima login tetapi callback HCIS menolak karena transaksinya sudah tidak ada. Rev 1 lalu berhenti di tombol, padahal sesi SSO Akun SQ sudah aktif. Riwayat `auth.oidc.callback.invalid` sejak September 2026 menunjukkan pola ini sekitar 1 dari 8 login, kebanyakan pada login pertama pagi hari, dan hampir selalu disusul login sukses beberapa detik kemudian lewat tombol.

- Actor dan precondition sama dengan AUTH-012; mode `oidc`.
- Input: login entry dibuka dengan `authError=oidc_failed` (dan `returnTo` opsional).
- Flow: login entry menulis penanda per tab `hcis.oidcRetryAt` (timestamp epoch ms) di `sessionStorage`, membacanya kembali, lalu `window.location.replace` ke route start seperti AUTH-012. Selama itu hanya tampil status netral "Membuka Akun SQ…". Karena SSO Akun SQ biasanya sudah aktif, pengguna langsung masuk tanpa melihat halaman tombol.
- Batas loop: coba-ulang hanya diizinkan bila tidak ada penanda yang lebih baru dari 2 menit (`OIDC_RETRY_WINDOW_MS`); penanda bertanggal masa depan dianggap baru. `oidc_failed` kedua dalam jendela itu menampilkan pesan dan tombol seperti Rev 1. Bila `sessionStorage` tidak tersedia, melempar error, atau penanda tidak terbaca kembali, tidak ada coba-ulang otomatis (fail safe ke perilaku Rev 1).
- Hanya `oidc_failed` yang dicoba ulang. `access_denied`, `access_unavailable`, `account_inactive`, dan nilai tak dikenal tetap langsung menampilkan pesan dan tombol, karena percobaan ulang akan gagal dengan cara yang sama.
- Kontrak URL tidak berubah: browser tetap hanya menerima kategori aman; detail kegagalan tidak muncul di URL. Penanda hanya timestamp, bukan token, state, atau identitas.
- Security: coba-ulang memulai transaksi baru milik browser itu sendiri (state, PKCE, cookie SEC-05 baru), jadi tidak membuka jalur login CSRF; tautan callback palsu tetap ditolak `UNBOUND_BROWSER` dan paling jauh memicu satu login normal ke akun pengguna sendiri. TTL transaksi 10 menit sengaja tidak diperpanjang.
- Audit: `auth.oidc.callback.invalid` kini mengisi `reason_code` (format dijaga migration 0059): `MISSING_STATE` (callback tanpa state), `UNBOUND_BROWSER` (tanpa cookie state SEC-05), `TRANSACTION_NOT_FOUND` (transaksi kedaluwarsa, sudah dipakai, atau sudah dibersihkan), `PROVIDER_REJECTED` (penukaran kode atau validasi token ditolak). Coba-ulang otomatis tidak menambah event baru; percobaan barunya tercatat dengan event OIDC yang sudah ada. Tidak ada migration.
- Acceptance:
  - AUTH-012-R2-A: `oidc_failed` pertama dalam satu tab memulai ulang login otomatis tanpa menampilkan halaman tombol.
  - AUTH-012-R2-B: `oidc_failed` kedua dalam 2 menit menampilkan pesan dan tombol; tidak ada loop.
  - AUTH-012-R2-C: kategori akses dan nilai tak dikenal tidak dicoba ulang.
  - AUTH-012-R2-D: tanpa `sessionStorage` yang berfungsi, perilaku sama dengan Rev 1.
  - AUTH-012-R2-E: setiap `auth.oidc.callback.invalid` membawa salah satu dari empat `reason_code` di atas dan tidak membawa nilai dari request.

## AUTH-013 — Peluncur aplikasi bersama

**Status:** ACCEPTED (owner, 2026-10-23; kontrak peluncur SQ Core yang sama untuk HCIS, Aset, Karir staf, SPMB staf)

Peluncur di header (ikon titik 3×3) menampilkan daftar yang sama dengan peluncur SQ Hub: baris SQ Hub ("Beranda semua aplikasi Anda", ke `https://hub.sabilulquran.or.id/`), lalu "Aplikasi Anda" berupa grid 3 kolom dengan ikon/warna kategori yang sama dengan SQ Hub (`applicationAppearance`, tabel SQ Hub HUB-IMPL-022 §6: `hcis` → UsersRound/attendance, `aset-sq` → Boxes/service, `karir-sq` → BriefcaseBusiness/task, `spmb-sq` → GraduationCap/leave, `kirim-sq` → MessageCircle/pay, lainnya → PanelsTopLeft/brand), HCIS ditandai "Di sini", dan tautan "Lihat semua aplikasi" ke `https://hub.sabilulquran.or.id/apps`. Referensi desain: SQ Hub `docs/design/sq-core-app-shell.md` item 4 ("same in every app").

- Actor: principal dengan sesi HCIS (`__Host-hcis_session`; tanpa prefiks pada pengembangan lokal).
- Flow: SPA memanggil `GET /api/auth/launcher` (same-origin, satu kali per muat halaman, maksimal tiap 5 menit). API memvalidasi sesi, membaca `accounts.identity_issuer`/`identity_subject` milik akun sesi, lalu memanggil SQ Hub `POST /internal/v1/application-access/launcher` server-to-server dengan body `{"identity":{"issuer","subject"}}` dan token `client_credentials` dari machine client yang sama dengan Application Access check (`SQ_HUB_MACHINE_CLIENT_ID`). Browser tidak pernah memanggil SQ Hub dan tidak menerima token.
- URL SQ Hub diturunkan dari `SQ_HUB_APPLICATION_ACCESS_URL` (`.../application-access/check` → `.../application-access/launcher`); `SQ_HUB_APPLICATION_LAUNCHER_URL` opsional sebagai override. Tidak ada env baru yang wajib.
- Respons: `{"applications":[{key,name,canonicalUrl}]}` (SQ Hub sendiri tidak termasuk; hanya link `https:`/`http:` yang diteruskan) atau `{"applications":null,"unavailable":true}`. `Cache-Control: no-store`. Tanpa sesi: `401 UNAUTHENTICATED`.
- Cache: per sesi HCIS (kunci = hash token sesi yang sudah disimpan, bukan token mentah) di memori proses API selama 5 menit; kegagalan disimpan 30 detik supaya SQ Hub tidak dipanggil pada setiap muat halaman. Maksimal 2.000 entri. Restart API mengosongkan cache.
- Failure: timeout 5 detik, HTTP non-2xx, respons tidak valid, URL tidak dapat diturunkan, akun tanpa identitas tersimpan, atau `AUTH_MODE=local` → `unavailable`. Web lalu menampilkan hanya tile HCIS seperti sebelumnya; daftar kosong dari SQ Hub juga menampilkan tile HCIS saja. Bila HCIS tidak ada di daftar SQ Hub, tile HCIS tetap ditampilkan dengan tanda "Di sini". Tile HCIS selalu menuju `/app`.
- Permission: tidak ada capability baru; daftar hanya navigasi. Akses ke aplikasi lain tetap diputuskan oleh aplikasi tersebut dan SQ Hub.
- Audit/log: tidak ada audit event baru (membaca daftar bukan security event). Issuer, subject, dan token tidak ditulis ke log.
- Local mode: perilaku lama (hanya tile HCIS) tetap berlaku.

## Pengikatan login ke browser dan penolakan mutasi lintas situs (SEC-05, SEC-06)

Bagian dari temuan security review `SEC-REV-2026-10-16`.

**SEC-05 — callback hanya diterima di browser yang memulai login.**

- `/auth/oidc/start` memasang satu cookie per percobaan login: nama `__Host-hcis_oidc_state_<32 hex pertama sha256(state)>` (tanpa prefiks `__Host-` bila cookie tidak Secure, yaitu di luar production), nilai `1`, `Path=/; HttpOnly; SameSite=Lax`, umur sama dengan transaksi OIDC (10 menit). Nama per state membuat beberapa tab bisa login bersamaan; prefiks `__Host-` mencegah subdomain saudara menanam cookie ini.
- `/auth/callback` meneruskan ke `OidcLoginService.complete` fungsi pemeriksa yang wajib: tanpa cookie untuk state tersebut, callback ditolak (`OIDC_CALLBACK_UNBOUND`, audit `auth.oidc.callback.invalid`) **sebelum** transaksi dipakai, sehingga browser yang sah masih bisa menyelesaikannya. URL browser hanya menerima kategori `oidc_failed`.
- Cookie state dihapus pada setiap respons callback, sukses maupun gagal.
- Kasus yang dicegah: penyerang mengirim tautan callback dari login miliknya sendiri, sehingga korban masuk ke akun penyerang (login CSRF).

**SEC-06 — mutasi lintas situs ditolak.**

- Hook `onRequest` untuk `POST`, `PUT`, `PATCH`, `DELETE` (kecuali ingress perangkat `/iclock/*`): bila browser mengirim `Sec-Fetch-Site`, hanya `same-origin` dan `none` yang diterima; `same-site` (aplikasi SQ Core lain di domain yayasan) dan `cross-site` ditolak `403 CROSS_SITE_REQUEST_REJECTED`.
- Browser lama tanpa `Sec-Fetch-Site`: `Origin` harus sama dengan origin publik HCIS (diambil dari `OIDC_REDIRECT_URI`). Pada local mode origin publik tidak dikenal, sehingga hanya `Sec-Fetch-Site` yang diperiksa.
- Klien tanpa `Sec-Fetch-Site` dan tanpa `Origin` (perangkat, token mesin, skrip) tidak membawa risiko cookie browser dan tetap diterima; route-nya tetap dijaga autentikasi masing-masing.
- Frontend tidak berubah: SPA memanggil `/api` dari origin yang sama.

## AUTH-016 — Keluar dari Akun SQ ikut menutup HCIS

**Status:** ACCEPTED (owner, 2026-12-17: "Kerjakan sekarang, jangan sampai bagian lain rusak").

Temuan (2026-12-16): pegawai keluar dari SQ Hub, akun lain masuk di browser yang sama, lalu HCIS terbuka sebagai pegawai tadi. Sesi HCIS berdiri sendiri sampai 8 jam dan tidak ada yang memberitahunya bahwa sesi Akun SQ sudah berakhir. Akun kedua tidak mendapat akses; sesi lama di browser itu yang terpakai lagi.

**Lapis 1 — pemberitahuan keluar (OpenID Connect Back-Channel Logout 1.0).**

- Saat masuk lewat Akun SQ, `auth_sessions.oidc_sid` menyimpan klaim `sid` dari ID token (migration `0202`, nullable).
- Akun SQ memanggil `POST /auth/oidc/backchannel-logout` antar-server dengan `logout_token`. Token harus ditandatangani realm (asimetris), `iss`/`aud` cocok, berumur paling lama 2 menit, membawa `jti`, `sid`, dan event back-channel logout, serta tidak membawa `nonce`. Karena itu ID token tidak bisa dipakai untuk mengeluarkan orang.
- Yang ditutup **hanya** sesi dengan `sid` yang persis sama. Perangkat lain milik orang yang sama, sesi lokal, dan sesi sebelum migration tidak disentuh. Token tanpa `sid` ditolak, tidak diperluas ke semua sesi orang itu.
- Sesi aplikasi seluler yang lahir dari sesi Akun SQ yang sama ikut tertutup; itu memang login yang sama.
- Sesi Akun SQ yang habis waktu **tidak** mengirim pemberitahuan (diuji pada Keycloak 26.7.2), jadi tidak menambah login ulang.

**Lapis 2 — orang lain masuk di browser yang sama.** Begitu callback membuktikan siapa yang masuk, sesi HCIS lama di browser itu ditutup bila milik identitas lain, sebelum pemeriksaan akses. Orang baru yang tidak punya akses HCIS karenanya tidak mewarisi sesi lama. Identitas yang sama tidak memutus tab yang sudah terbuka.

**Setelan Akun SQ (wajib, klien `hcis`).** `backchannel.logout.url` menunjuk endpoint di atas, `backchannel.logout.session.required=true`, dan **`frontchannelLogout=false`**: selama `frontchannelLogout` menyala, Keycloak 26.7.2 tidak memanggil alamat back-channel pada logout dari browser (diuji). Di Mi8 alamatnya loopback API, sehingga tidak bergantung pada tunnel.

- Audit: `auth.backchannel_logout` dan `auth.session.identity_changed`, masing-masing pada akun yang sesinya ditutup. `sid` dan token tidak ditulis ke log.
- Failure: HCIS mati atau menolak tidak menggagalkan logout di Akun SQ; sesi HCIS lalu ditutup oleh lapis 2 atau habis waktu. Kunci realm tidak terbaca: `503`. Token tidak sah: `400`.
- Batas yang diketahui: (1) logout yang jatuh tepat di sela penukaran kode dan pembuatan sesi (paling lama beberapa detik) tidak menutup sesi yang baru lahir itu; (2) sesi HCIS bisa hidup lebih lama daripada sesi Akun SQ asalnya yang habis waktu, dan logout dari sesi Akun SQ berikutnya tidak mengenal HCIS. Keduanya ditutup lapis 2 begitu orang lain masuk HCIS lewat Akun SQ, atau habis pada TTL sesi.
- Rollback: kosongkan `backchannel.logout.url` dan kembalikan `frontchannelLogout`; kolom boleh tetap ada.

Acceptance:

- AUTH-016-A: keluar dari SQ Hub membuat sesi HCIS di browser itu tidak berlaku.
- AUTH-016-B: sesi HCIS orang yang sama di perangkat lain tetap berlaku.
- AUTH-016-C: login identitas lain menutup sesi lama, termasuk bila loginnya ditolak.
- AUTH-016-D: token palsu, basi, milik klien lain, atau ID token ditolak tanpa menyentuh sesi.
- AUTH-016-E: sesi Akun SQ yang habis waktu tidak mengakhiri sesi HCIS.

## SQ-GATE — satu peramban, satu akun

**Status:** ACCEPTED. Spesifikasi lintas aplikasi: SQ-Hub `docs/specs/HUB-IMPL-025-satu-peramban-satu-akun.md` (revisi 2, 18 Desember 2026), ADR-0019 revisi 3. Rancangan sebelumnya (sidik akun di tautan peluncur, layar "Akun berbeda") dicabut dan tidak pernah sampai production.

Temuan 18 Desember 2026: cookie Keycloak hilang karena peramban ditutup, pemilik masuk sebagai akun lain, dan sesi aplikasi akun lama tetap hidup berdampingan dengan sesi SSO yang baru. AUTH-016 tidak menangkapnya, karena Keycloak tidak mengirim apa pun pada kejadian itu.

**Penanda gerbang.** `penanda = base64url(SHA-256("sq-gerbang/v1\n" + sid))` dipotong 16 karakter; `sid` adalah klaim ID token. Penanda bukan identitas: tidak menyebut siapa pun dan berganti juga ketika orang yang sama masuk lagi. Vektor ujinya dikunci di `apps/api/test/auth-gate.test.ts`.

**Cookie.** `sq_gerbang` (dibagi se-domain `sabilulquran.or.id`, tanpa `Max-Age`; namanya diatur `HCIS_GATE_COOKIE_NAME`, default `sq_gerbang`, dan nama berawalan `__Host-`/`__Secure-` ditolak saat memuat konfigurasi — staging di `hcis-staging.sabilulquran.or.id` wajib memakai nama lain agar tidak beradu dengan production), `hcis_oidc_id_token` (ID token terakhir, tanpa `Max-Age`), `hcis_gerbang_cek` (`Max-Age=120`, pengaman putaran) dan `hcis_kabar_akun` (`Max-Age=60`, bukan HttpOnly, isinya hanya `1`). **Cookie sesi HCIS menjadi cookie sesi peramban**, tanpa `Max-Age`, seperti cookie identitas Keycloak; batas idle dan batas maksimum di server tidak berubah. Di pengembangan `Domain` dan `Secure` tidak dipasang.

> Nama cookie ID token tetap `hcis_oidc_id_token` dan bukan `hcis_idt` seperti tabel §3 spesifikasi: namanya sudah dipakai sejak AUTH-012, dan mengganti nama hanya membuat sesi yang sedang berjalan kehilangan `id_token_hint`-nya tanpa manfaat apa pun. Sifatnya (tanpa `Max-Age`) mengikuti spesifikasi.

**Pemeriksaan tiap permintaan.** Satu fungsi bersama di `AuthService.getSession`, yang dilewati setiap route HCIS, jadi tidak ada route yang bisa lupa. Konteksnya dipasang satu hook `onRequest` sebelum hook bearer MOBILE-001 menulis ulang header cookie, sehingga hanya sesi yang benar-benar datang dari cookie peramban yang diukur; sesi aplikasi seluler (token pembawa), perangkat ADMS, CLI dan runner tidak punya peramban dan tidak disentuh.

Urutannya menentukan, dan dibaca dari atas:

| keadaan | hasil |
| --- | --- |
| `oidc_sid` sesi kosong (sesi sebelum rilis ini) | `401 GERBANG_PERLU_DIPERIKSA`, sesi tidak dicabut — **tanpa tenggang**, pengaman putaran pun tidak meloloskannya |
| salah satu nilai `sq_gerbang` cocok dengan penanda `oidc_sid` sesi | sesi dipakai seperti biasa |
| `hcis_gerbang_cek` ada **dan** `sq_gerbang` masih persis seperti yang tercatat di situ | sesi dipakai, dicatat `gate.recheck_suppressed` |
| `sq_gerbang` ada tetapi tidak ada yang cocok | sesi dicabut, `401 GERBANG_BERUBAH`, audit `auth.gate.session_revoked` |
| `sq_gerbang` tidak ada sama sekali | `401 GERBANG_PERLU_DIPERIKSA`, sesi tidak dicabut |

Tiga hal pada tabel itu adalah perbaikan dari review independen lintas aplikasi (18 Desember 2026):

1. **Pengaman putaran terikat pada apa yang dilihatnya.** `hcis_gerbang_cek` menyimpan nilai `sq_gerbang` pada saat perjalanan OIDC itu dimulai, bukan `1`, dan hanya berlaku selama `sq_gerbang` masih persis sama. Sebelumnya pemeriksaan "baru saja dicek" mendahului keputusan cabut, sehingga selama 120 detik sesudah setiap login, gerbang yang sudah berpindah ke akun lain tetap dijawab **200 sebagai akun lama** — persis kejadian yang owner laporkan: masuk 10:00:00, orang lain keluar-masuk 10:00:40, tab lama dijawab sebagai akun lama sampai 10:02:00. Penanda palsu yang konstan tetap disenyapkan, jadi gunanya sebagai pemecah putaran tidak hilang.
2. **Sesi tanpa `oidc_sid` selalu `recheck`.** Sesi yang tidak bisa dibuktikan milik gerbang ini tidak dipakai, bahkan di dalam jendela jeda. Tidak bisa berputar, karena satu cek diam selalu menggantinya dengan sesi ber-`sid`.
3. **Semua nilai `sq_gerbang` dibaca, bukan yang pertama.** Subdomain tetangga mana pun bisa menanam `sq_gerbang=sampah; Domain=sabilulquran.or.id; Path=/api`, yang dikirim peramban lebih dulu daripada cookie ber-`Path=/` dan tidak pernah bisa ditimpa HCIS; pembaca yang berhenti di nilai pertama akan memaksa seluruh staf menjalani perjalanan OIDC penuh tiap 120 detik, selamanya. Hal yang sama berlaku untuk `hcis_gerbang_cek`: semua nilainya dibaca, dan saksi cocok bila salah satunya cocok. Itu belum menutup seluruhnya — `sq_gerbang` adalah cookie domain induk, jadi server subdomain tetangga melihatnya, bisa menghitung saksinya sendiri, dan menanam saksi yang cocok. Penutupnya adalah awalan `__Host-` pada cookie jeda, yang sedang diangkat sebagai perubahan spesifikasi lintas aplikasi (HUB-IMPL-025 §4.3) dan sengaja belum dikerjakan di sini.

Pada `AUTH_MODE=local` tidak ada Akun SQ, jadi tidak ada gerbang dan tidak ada rute mulai untuk dituju: konteksnya tidak dipasang dan pemeriksaan tidak berjalan. Itu jalur pengembangan dan break-glass saja; production HCIS memakai `AUTH_MODE=oidc`. **Penerima back-channel logout tetap terdaftar** selama `OIDC_ISSUER` dan `OIDC_CLIENT_ID` ada, termasuk pada mode local: kalau tidak, dua jaring pengaman lepas bersamaan — sesi ber-`oidc_sid` tetap hidup, gerbang tidak memeriksanya, dan Akun SQ tidak punya cara apa pun mengakhirinya. Penerima itu memegang kredensialnya sendiri (token logout bertanda tangan) dan tidak membaca cookie, jadi ia tidak butuh apa pun dari mode oidc.

**Rute mulai dan callback.** `GET /auth/oidc/start?periksa=1` menjalankan pemeriksaan senyap: `prompt=none` dan transaksinya ditandai `silent` (`auth_oidc_transactions.silent`). `hcis_gerbang_cek` dipasang **hanya di dua tempat** yang disebut §4.3: saat pemeriksaan senyap (`periksa=1`) berangkat, dan pada setiap callback yang berhasil — pada callback isinya nilai `sq_gerbang` **sebelum** callback itu (§4.2 langkah 5). **Start biasa tidak memasangnya.** Alasannya mengikat: start tidak menyelesaikan sesi apa pun, jadi start biasa bisa menanam saksi untuk gerbang yang sudah pindah sementara baris sesi akun lama masih hidup, dan baris ketiga §4.3 kemudian meloloskan baris itu. Akibatnya B membuka HCIS, meninggalkan halaman Keycloak di tengah jalan, lalu kembali ke tab dan dilayani **200 sebagai A** — lengkap dengan izin tulis A atas data gaji, persetujuan, dan data pegawai. Rute mulai adalah GET tanpa perlindungan CSRF, jadi halaman mana pun di `*.sabilulquran.or.id` bisa memperbarui jendela itu tiap <120 detik lewat `<img src=…>`. Pemeriksaan senyap tidak bisa begitu: ia selalu berakhir dengan sesi baru yang cocok atau dengan keadaan yang tidak diloloskan saksi mana pun. Pemutus putaran tetap utuh, karena jalur `GERBANG_BERUBAH` → start biasa → callback memasang saksinya sendiri di callback. Callback menolak ID token tanpa `sid` (`OIDC_SID_MISSING`, alasan audit `SID_MISSING`) dan tidak membuat sesi. Bila pemeriksaan senyap dijawab `login_required`/`interaction_required`, sesi lokal dicabut, `sq_gerbang` dihapus, dan peramban diarahkan ke rute mulai biasa tanpa layar apa pun. Callback yang berhasil mencabut sesi lama peramban ini apa pun akunnya (audit `auth.session.replaced_by_gate`, menggantikan `auth.session.identity_changed`), lalu memasang cookie sesi, `sq_gerbang`, ID token, dan — hanya bila akunnya benar-benar berganti — `hcis_kabar_akun=1`.

**Di peramban.** `401 GERBANG_PERLU_DIPERIKSA` → `location.replace` ke rute mulai dengan `periksa=1`; 401 lainnya → rute mulai biasa. §4.4 hanya mengatur 401: jawaban non-OK selain 401 dan galat jaringan **bukan** penolakan dan tidak pernah dilempar ke Akun SQ — peramban berhenti di halaman masuk HCIS seperti sebelum SQ-GATE, karena melempar API yang sedang galat ke Akun SQ hanya memindahkan orang ke JSON mentah bila Akun SQ ikut tidak terjangkau. Tidak ada lagi layar bertombol "Masuk dengan Akun SQ" pada jalur normal; layar gagal yang sudah ada tetap muncul bila peramban kembali membawa `?authError=…`, dengan jeda pengaman sessionStorage 60 detik seperti sebelumnya. Bila `hcis_kabar_akun` ada, satu pemberitahuan ditampilkan di atas isi halaman — "Anda sekarang masuk sebagai {Nama}. Akun SQ di peramban ini berganti, jadi HCIS mengikutinya." — bisa ditutup dan hilang sendiri sesudah 8 detik. Namanya diambil **hanya** dari nama pegawai (`directoryName`); akun tanpa data pegawai mendapat kalimat umum "Akun yang dipakai di peramban ini berganti.", bukan nama pengguna, email, NIP atau NIK.

**Keluar.** Cookie sesi, `hcis_oidc_id_token` dan `sq_gerbang` dihapus bersama, lalu `end_session` Keycloak dengan `id_token_hint` seperti sebelumnya.

**Migration.** `0203_sq_gate_session_columns.sql`: `auth_sessions.oidc_username` (nullable) dan `auth_oidc_transactions.silent` (boolean, default `false`). Aditif, tanpa back-fill. Rollback tidak butuh down migration; kolomnya boleh tetap ada tidak terpakai.

## Aturan rangka aplikasi — peluncur, menu akun, dan layar tolak

Aturan: SQ-Hub `docs/design/sq-core-app-shell.md` bagian "Wajib untuk aplikasi baru" dan `docs/development/daftar-periksa-aplikasi-baru.md` (18 Desember 2026).

- Peluncur dan menu akun ada di baris kanan header **di semua keadaan layar** — saat memuat, saat ditolak, dan saat gagal — bukan hanya saat sesi sah. Peluncur tidak bergantung pada hasil pemeriksaan akses sama sekali.
- Layar tolak menyebut akun yang sedang dipakai: "Anda masuk sebagai *nama* (*nama pengguna*)", lalu cara pindah akun. **Tanpa NIP dan NIK.**
- `GET /auth/sesi` hanya membaca cookie sesi — tanpa Application Access dan tanpa permission — dan menjawab `{ displayName, username, directoryName }`, atau `401` bila tidak ada sesi. `displayName` untuk layar tolak (boleh jatuh ke bagian lokal email bila tidak ada data pegawai); `directoryName` hanya nama pegawai atau `null`, dan itulah satu-satunya yang boleh dipakai pemberitahuan §5. Pemeriksaan gerbang tetap berlaku padanya, supaya ia tidak pernah menyebut akun yang sesinya sudah digantikan. Nama pengguna diambil dari `preferred_username` ID token yang disimpan di `auth_sessions.oidc_username`.
- `apps/web/src/app-shell.test.ts` menggagalkan CI bila sebuah rangka aplikasi kehilangan peluncur atau menu akun; pengecualian ditulis eksplisit beserta alasannya di dalam berkas uji itu.

## Permission dan authorization

Account menu tidak memberikan capability baru. Menampilkan `Akun Saya` atau `Keluar` tidak mengubah role, scope, Application Access, maupun permission domain.

Logout dapat dilakukan oleh setiap principal yang memiliki sesi. Semua backend route lain tetap melakukan authorization seperti sebelumnya.

## Audit

AUTH-003 memakai audit auth yang sudah ada:

- logout tetap menghasilkan audit sesi melalui `AuthService.logout`;
- Application Access denied/unavailable dan account inactive tetap memakai event OIDC yang sudah ada;
- UI menu open/close bukan security event dan tidak perlu audit baru.

Tidak ada token, password, ID token, recovery code, authorization code, atau `logoutUrl` penuh yang ditulis ke audit/log aplikasi.

## Failure behavior

- gagal memuat auth mode tetap fail closed dan tidak menampilkan fallback password pada OIDC environment;
- kategori OIDC yang tidak dikenal selalu menjadi `oidc_failed`;
- `oidc_failed` dicoba ulang otomatis sekali per tab dalam 2 menit (AUTH-012 Rev 2); kegagalan berikutnya menampilkan tombol;
- logout failure tidak menghapus/mengarang state di frontend; user dapat mencoba ulang;
- tidak tersedianya SQ Account Center tidak boleh mengarah ke URL palsu atau halaman credential HCIS.

## Notification

Tidak ada notifikasi out-of-band untuk menu account, login failure, atau logout pada scope AUTH-003.

## Acceptance criteria

- AUTH-003-A: top-right profile pegawai membuka account menu pada desktop.
- AUTH-003-B: sidebar user card membuka account menu yang sama pada desktop.
- AUTH-003-C: mobile header memiliki jalur account/logout yang dapat digunakan tanpa sidebar.
- AUTH-003-D: `Akun Saya` tidak mengelola password/MFA/recovery di HCIS dan tidak mengarah ke URL platform yang belum tersedia.
- AUTH-003-E: `Keluar` memakai endpoint logout resmi, menghapus sesi HCIS, lalu mengikuti SQ Identity end-session pada OIDC mode tanpa redirect lokal yang menimpa flow tersebut.
- AUTH-003-F: `HCIS_ACCESS_DENIED`, `APPLICATION_ACCESS_UNAVAILABLE`, dan `ACCOUNT_INACTIVE` mendapat copy yang berbeda dari kegagalan OIDC teknis; error lainnya tetap generik.
- AUTH-003-G: browser URL/log tidak menerima token, subject, authorization code, atau detail internal sebagai bagian dari error classification.
- AUTH-003-H: existing-session, Application Access timing, issuer, dan domain authorization semantics dari `HUB-IMPL-003` tidak berubah.
- AUTH-003-I: UI account menu memiliki keyboard focus yang terlihat, `aria-expanded`/`aria-haspopup`, Escape-to-close, dan tidak mengalami horizontal overflow pada mobile.

## Dependency dan migration impact

- AUTH-003 tidak membutuhkan database migration; AUTH-012 menambah kolom nullable `auth_oidc_transactions.return_to` (`0060_oidc_transaction_return_to.sql`, aditif, rollback `DROP COLUMN IF EXISTS return_to`);
- AUTH-013 tidak membutuhkan database migration (memakai kolom `accounts.identity_issuer`/`identity_subject` yang sudah ada) dan bergantung pada endpoint SQ Hub `/internal/v1/application-access/launcher`; sebelum endpoint itu live, peluncur tetap menampilkan tile HCIS saja. Rollback: revert commit, tanpa langkah data;
- bergantung pada kontrak `/auth/logout` dan error `AuthError` yang sudah ada;
- SQ Account Center adalah dependency platform masa depan, bukan blocker logout/account menu;
- perubahan runtime harus diverifikasi pada staging OIDC sebelum merge/cutover lebih lanjut.
