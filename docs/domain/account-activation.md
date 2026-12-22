# Account Activation

**Status:** ACCEPTED  
**Specification:** AUTH-002 — Invited Account Activation

Dokumen ini menetapkan aktivasi account `EMPLOYEE` dan `FOUNDATION_BOARD` untuk MVP Human Capital Information System Yayasan Sabilul Qur'an.

## Tujuan

- Account non-Super Admin yang sudah disiapkan dapat benar-benar dipakai untuk login.
- Tidak membuka registrasi publik.
- Tidak meminta pengguna memilih role atau jenis account saat login/aktivasi.
- Token aktivasi tidak disimpan dalam bentuk plaintext.
- Aktivasi tidak mengubah role/scope yang sudah ditetapkan Super Admin.

## Model account

### EMPLOYEE

1. Super Admin menyiapkan account dari employee aktif dengan email login yang telah dikonfirmasi.
2. Account dibuat sebagai `invited`.
3. Super Admin menerbitkan link aktivasi sekali pakai.
4. Pegawai membuka link, membuat password, lalu account menjadi `active`.
5. Setelah login, principal `EMPLOYEE` masuk ke `/app`.

Employee yang sudah tidak aktif tidak boleh menyelesaikan aktivasi account baru.

### FOUNDATION_BOARD

1. Super Admin membuat account Organ Yayasan dengan email login.
2. Account dibuat sebagai `invited` tanpa employee palsu.
3. Aktivasi menggunakan alur token yang sama.
4. Setelah login, principal `FOUNDATION_BOARD` masuk ke `/board`.

Akun ini tetap read-only sesuai `AUTH-001` kecuali permission lain secara eksplisit ditetapkan pada milestone berikutnya.

## Token aktivasi

- Token adalah opaque random value dengan entropy minimal 256 bit.
- Database hanya menyimpan SHA-256 token.
- Plaintext token hanya dikembalikan pada respons penerbitan kepada Super Admin dan tidak masuk audit/log/database.
- Masa berlaku token: **24 jam**.
- Hanya satu token aktif per account. Penerbitan token baru mencabut token aktif sebelumnya.
- Token hanya dapat digunakan sekali.
- Token invalid, expired, revoked, atau consumed menghasilkan respons generik `ACTIVATION_LINK_INVALID`.
- Endpoint aktivasi menggunakan `Cache-Control: no-store`.
- Token tidak ditempatkan pada URL path/query request server. Link menggunakan fragment `#token=...`, sehingga fragment tidak dikirim ke reverse proxy/web server. Frontend mengirim token pada JSON request body ke endpoint aktivasi tetap.

Sampai adapter email resmi tersedia, UI Super Admin menampilkan link aktivasi satu kali agar dapat disampaikan melalui kanal internal yang sesuai. Sistem tidak mengklaim telah mengirim email.

## Password

- Panjang minimal 12 karakter dan maksimal 128 karakter.
- Password di-hash dengan primitive yang sama dengan autentikasi yang sudah ada (`scrypt`).
- Tidak ada aturan komposisi karakter yang memaksa pola tertentu.
- Password tidak pernah ditulis ke log, audit payload, atau notifikasi.

## Penyelesaian aktivasi

Penyelesaian harus atomik:

1. lock token + account;
2. validasi token masih aktif dan belum expired;
3. validasi account masih `invited`;
4. untuk `EMPLOYEE`, validasi employee masih `active`;
5. simpan password hash dan `password_changed_at`;
6. ubah status account menjadi `active`;
7. tandai token `consumed_at`;
8. revoke sesi lama account bila ada;
9. tulis audit event tanpa token/password.

Aktivasi tidak otomatis membuat role tambahan dan tidak mengubah reporting line.

## Aktivasi melalui Akun SQ (OIDC)

**Status:** decision note 2026-10-18 (gap fix, AUTH-002-OIDC). Login HCIS production memakai Akun SQ (Keycloak OIDC), sehingga account baru tidak pernah memiliki password lokal. Link aktivasi di atas hanya relevan untuk mode password lokal.

Masalah yang ditutup: account `FOUNDATION_BOARD` (Organ Yayasan non-pegawai, HUB-IMPL-021 Path B) dibuat `invited`, tetapi `PATCH /admin/access/accounts/:accountId/status` menolak `active` karena tidak ada `password_hash`, sedangkan login OIDC mensyaratkan status `active`. Akibatnya Organ Yayasan non-pegawai tidak pernah bisa memakai HCIS atau Ringkasan Yayasan.

Aturan:

1. Administrator dapat mengubah status account menjadi `active` bila account mempunyai **salah satu** metode masuk:
   - password lokal (aturan lama, tidak berubah); atau
   - identitas Akun SQ yang sudah dipetakan tepat pada `identity_issuer + identity_subject`, dengan issuer sama dengan `OIDC_ISSUER` yang dikonfigurasi HCIS.
2. Tanpa keduanya: `409 ACCOUNT_ACTIVATION_NOT_READY`. Pemetaan dari issuer lain atau saat `OIDC_ISSUER` tidak dikonfigurasi: `409 OIDC_ISSUER_MISMATCH`.
3. Untuk `EMPLOYEE` tanpa password, employee harus `active` (`409 EMPLOYEE_NOT_ACTIVE`), sama seperti aturan link aktivasi.
4. Authorization tidak berubah: perlu `access.manage`; target `FOUNDATION_BOARD` juga perlu `access.governance.manage` (Super Admin memilikinya); target `SUPER_ADMIN` dan diri sendiri tetap ditolak.
5. Audit tetap `account.status.updated` di `access_audit_events` dengan actor, ditambah `authenticationMethod` (`password` atau `oidc_identity`). Tidak ada issuer, subject, token, atau password di payload.
6. Email **tidak pernah** dipakai untuk mengikat identitas atau mengaktifkan account.

Pemetaan identitas tetap dilakukan operator dengan perintah `map-oidc-identity` (HUB-IMPL-003): preview, lalu `--apply`, dengan `HCIS_ALLOW_OIDC_IDENTITY_MAPPING=1`. Perintah itu memeriksa issuer terhadap `OIDC_ISSUER`, menolak identitas yang sudah dipakai account lain, dan menulis `auth.oidc.identity_mapped`. Urutan untuk Organ Yayasan non-pegawai:

1. **Akun SQ orang itu dibuat di SQ Hub → Admin → Organ Yayasan, jalur "Belum punya Akun SQ".** Di sanalah Akun SQ dibuat, surel aktivasinya dikirim lewat Keycloak, dan akses aplikasinya diberikan — satu langkah, bukan tiga. HCIS tidak membuat akun Organ Yayasan (ORGAN-ACC-001, lihat di bawah).
2. Operator memberi orang itu account HCIS. **Perintah `map` tidak pernah membuat account** — ia menjawab `ACCOUNT_NOT_FOUND` bila belum ada. Jadi ada dua keadaan:
   - **Sudah ada baris lama** (misalnya peninggalan formulir yang dicabut): `map-oidc-identity --account-id <id> --issuer … --subject …`, preview lalu `--apply`, menautkannya ke Akun SQ yang baru.
   - **Belum ada baris sama sekali**: `map-oidc-identity --create-board-account --email … --issuer … --subject …`, preview lalu `--apply`. Baris itu **lahir sudah tertaut dan berstatus `active`**, sehingga keadaan "terundang tanpa identitas" yang dibuat formulir lama tidak bisa terjadi lagi: tanpa identitas yang sah, tidak ada baris yang dibuat.
3. Status menjadi **Aktif**, dan jalannya berbeda menurut langkah 2:
   - **Baris lama yang ditautkan**: pemegang `access.governance.manage` mengubah statusnya di Admin Akses. Dua orang terlibat — operator yang menautkan, lalu pemegang izin yang mengaktifkan.
   - **Baris baru dari `--create-board-account`**: baris itu **lahir `active`**, jadi langkah ini tidak ada. Satu operator dengan akses shell dan `HCIS_ALLOW_OIDC_IDENTITY_MAPPING=1` cukup untuk melahirkan account yang sudah memberi akses. Itu disengaja — baris `invited` tanpa identitas justru keadaan mati yang hendak dihindari, dan `FOUNDATION_BOARD` tidak punya transisi `invited`→`active` saat masuk — tetapi berarti **`--subject` wajib dicocokkan sendiri ke SQ Hub sebelum `--apply`**: ia tidak pernah diperiksa, alamat surel hanya keterangan, dan login mencocokkan `iss`+`sub` saja. Salah tempel `--subject` memberi orang lain akses baca Ringkasan Yayasan.
4. Orang tersebut masuk dengan Akun SQ; akses aplikasi HCIS di SQ Hub tetap diperiksa saat login dan saat Ringkasan Yayasan diminta.

### ORGAN-ACC-001 — formulir "Siapkan akun Organ Yayasan" dicabut (22 Des 2026)

Formulir lama di Admin Akses memanggil `POST /admin/access/board-accounts`, yang hanya menulis satu
baris `accounts` berjenis `FOUNDATION_BOARD` berstatus `invited` — **tanpa membuat Akun SQ dan tanpa
mengirim apa pun** — lalu menjawab `201`. Peninggalan Agustus 2026, dari masa sebelum Akun SQ.

Dua kali owner terjebak. Yang kedua, 22 Desember 2026, kata-katanya: *"terus yg tadi masalah
siapkan akun organ yayasan, sekarang malah kepegawaian.ysq… Email tersebut sudah memiliki akun.
gimana sih"*. Tekanan pertama membuat baris mati, surel tidak pernah datang, dan tekanan kedua
ditolak oleh baris mati itu lewat indeks `accounts_email_lower_unique`. Pesan "Email tersebut sudah
memiliki akun" benar secara teknis dan menyesatkan secara total: akun yang dimaksud tidak bisa
dipakai siapa pun.

Sejak 22 Desember 2026:

- Rutenya menjawab `410 BOARD_ACCOUNT_FORM_WITHDRAWN` dengan pesan yang menyebut jalur SQ Hub.
  Rutenya **dipertahankan, bukan dihapus**, supaya tab lama yang masih memegang JavaScript versi
  sebelumnya mendapat penolakan yang menjelaskan, bukan `404` yang membingungkan. Izin
  `access.governance.manage` tetap diperiksa lebih dulu: `410` pun adalah keterangan.
- Di layar, tempat formulir itu berisi penjelasan singkat dan tombol ke
  `hub.sabilulquran.or.id/admin/organ`.
- Audit `board.account.prepared` tidak pernah ditulis lagi.
- Penggantinya untuk account HCIS orang Organ Yayasan non-pegawai adalah perintah operator
  `map-oidc-identity --create-board-account` (lihat langkah 2 di atas), yang menulis
  `auth.oidc.board_account_created` (ditandai `operator-cli:map-oidc-identity`). Tidak ada layar yang membuat account Organ Yayasan, dan itu
  disengaja: Akun SQ-nya dibuat di SQ Hub, dan HCIS hanya menyusul dengan pijakannya.

**Baris peninggalan formulir lama.** Baris `FOUNDATION_BOARD` yang `invited` dan tanpa identitas
tidak bisa dipakai siapa pun, dan alamatnya terkunci oleh indeks `accounts_email_lower_unique`.
Dua perlakuan, dan pilihannya ditentukan oleh apakah baris itu sudah dirujuk tabel lain:

- **Masih dirujuk** (incumbency, token, peran, sesi): jangan dihapus — tautkan dengan
  `map-oidc-identity --account-id …` setelah Akun SQ-nya dibuat di SQ Hub.
- **Nol rujukan**: boleh dihapus operator, dengan dry-run di dalam transaksi ber-`ROLLBACK` dan
  cadangan `row_to_json` baris itu lebih dulu. Catatan auditnya tetap tinggal, karena
  `access_audit_events.entity_id` bukan kolom FK.

Pada 22 Desember 2026 keduanya terjadi: baris `kepegawa…` nol rujukan dan dihapus; baris
`humancap…` dipakai 6 `organization_incumbencies` dan 1 token, jadi dipertahankan untuk ditautkan.

**Jalur SQ Hub tidak terhalang oleh baris lama di HCIS.** Pemeriksaan "email sudah dipakai" di SQ
Hub (`EMAIL_IN_USE_USE_EXISTING_STAFF`) membaca direktori identitasnya sendiri, bukan tabel
`accounts` HCIS; dan langkah `application_access`-nya menulis ke tabel SQ Hub sendiri. Jadi baris
mati di HCIS tidak pernah menghalangi pembuatan Akun SQ, pengiriman surel, maupun pemberian akses.
Satu-satunya akibatnya ada di HCIS: alamat itu tidak bisa dipakai baris `accounts` kedua, dan
pemetaan identitas nanti harus menunjuk baris lama itu (perintah `map-oidc-identity` memang
melakukannya).

Tidak dibuat dalam perubahan ini (usulan lanjutan, butuh keputusan owner): route admin teraudit untuk memetakan Akun SQ ke account `FOUNDATION_BOARD` tanpa CLI. **Saran:** buat nanti bila penambahan Organ Yayasan non-pegawai menjadi rutin; batasi ke account `invited` tanpa pemetaan, issuer harus `OIDC_ISSUER`, input `sub` eksak (bukan email), Super Admin saja, dan penggantian pemetaan tetap lewat CLI.

## AUTH-002-INVITE — Kirim aktivasi Akun SQ dari Admin Akses (mode OIDC)

**Status:** ACCEPTED 2026-11-04 (permintaan Kepala HC: "ketika buat link aktivasi pegawai kirim ke WA dan emailnya"). Pasangan di SQ Hub: `HUB-IMPL-024` (`docs/specs/HUB-IMPL-024-hcis-staff-activation-invite.md` di repository SQ Hub).

Di production HCIS memakai Akun SQ (`AUTH_MODE=oidc`), sehingga link aktivasi lokal di atas tidak membuat pegawai bisa masuk. AUTH-002-INVITE menggantinya, **hanya di mode OIDC dan hanya untuk account `EMPLOYEE`**, dengan satu tombol **Kirim aktivasi** di Administrasi → Account & Akses. Mode lokal (development) tetap memakai alur lama; account `FOUNDATION_BOARD` di mode OIDC diaktifkan lewat pemetaan Akun SQ (lihat "AUTH-002 — penutupan").

### Keputusan desain

- Kata sandi Akun SQ hanya dibuat di halaman Akun SQ (Keycloak) melalui link yang dibuat dan dikirim **oleh Keycloak sendiri** ke email pegawai (tindakan `VERIFY_EMAIL` + `UPDATE_PASSWORD`, berlaku 12 jam, alur HUB-IMPL-013 yang sudah aktif). HCIS dan SQ Hub tidak pernah memegang link itu, token, atau kata sandi.
- WhatsApp (Kirim SQ) membawa pemberitahuan **tanpa rahasia**: akun sudah disiapkan, email Akun SQ dikirim ke alamat tersamar, alamat HCIS untuk masuk, dan petunjuk menghubungi HC bila email tidak datang. Pesan undangan ini tidak membawa link pembuat kata sandi. Link itu ada pada jalur tersendiri: AUTH-003-WA di bawah, tautan Akun SQ yang sejak 22 Desember 2026 dikirim HCIS sendiri lewat WhatsApp. (`DRAFT` lama yang menanyakan apakah jalur itu boleh ada sudah dijawab owner 2026-12-18.)
- Pemetaan identitas HCIS ↔ Akun SQ memakai `issuer + sub` persis yang dikembalikan SQ Hub untuk **employee id HCIS yang sama** (`hcis:employee:<uuid>`, atribut `hcisEmployeeId` di Keycloak). Email tidak pernah dipakai untuk mengikat identitas.

### Aktor, izin, prasyarat

- Aktor: pemegang `access.manage` (Kepala HC / Super Admin), dengan pemeriksaan target yang sama dengan alur lain (`assertAccountManagementTarget`: bukan diri sendiri, bukan `SUPER_ADMIN`).
- Prasyarat: `AUTH_MODE=oidc`; account `EMPLOYEE` berstatus `invited`; employee `active`; email employee terisi (Akun SQ wajib punya email); account belum dipetakan ke identitas lain.
- Input: `POST /admin/access/accounts/:accountId/activation-invitation` tanpa body. Kontak tidak pernah diterima dari browser; SQ Hub membaca email dari HCIS (HCIS-ID-001), dan nomor WhatsApp dibaca dari `employees.phone`.

### Alur dan transisi

1. HCIS mengunci account, memeriksa prasyarat dan batas kirim ulang, lalu mencatat percobaan (`pending`) dan commit. Tidak ada transaksi atau kunci yang ditahan selama SQ Hub bekerja.
2. HCIS memanggil SQ Hub `POST /internal/v1/staff-activation/invite` dengan machine client HCIS: `{ employeeNumber, requestedBy: { accountId } }`. SQ Hub memverifikasi employee ke HCIS, membuat atau memakai kembali Akun SQ (username = NIP), mengirim email Keycloak bila kata sandi belum dibuat, dan memberi akses aplikasi `hcis` bila belum ada catatan akses.
3. HCIS menolak jawaban yang issuer-nya bukan `OIDC_ISSUER` atau employee id-nya bukan employee account ini. Lalu, dalam transaksi baru, HCIS mengunci dan memeriksa ulang account (masih `invited`, employee masih sama dan aktif), memetakan `issuer + sub` ke account (aturan `map-oidc-identity`: identitas yang sudah dipakai account lain ditolak, pemetaan berbeda tidak ditimpa) dan menandai percobaan `issued` di `account_activation_invitations`. Kegagalan menandainya `failed` dengan kodenya. Status account **tetap `invited`**.
4. Setelah commit, HCIS mengirim WhatsApp lewat Kirim SQ bila email terkirim atau kata sandi sudah ada, dan akses `hcis` di SQ Hub tidak dicabut. `WHATSAPP_RECIPIENT_MODE=allowlist` tetap berlaku: NIP di luar `WHATSAPP_ALLOWLIST` tidak dikirimi (`not_allowlisted`). Adapter `log` hanya mencatat (`dry_run`).
5. Saat pegawai pertama kali masuk HCIS dengan Akun SQ yang dipetakan, dan akses aplikasi `hcis` di SQ Hub diizinkan, account `invited` dengan undangan `issued` yang belum selesai/dicabut untuk identitas yang sama dan dikirim **dalam 14 hari terakhir** (`DRAFT`) otomatis menjadi `active` (employee harus masih `active`). Undangan ditandai selesai. Lewat 14 hari, HC mengirim ulang.

### Hasil per kanal (ditampilkan ke HC, kontak tersamar)

| Kanal | Nilai | Arti |
| --- | --- | --- |
| Email | `sent` | Keycloak menerima permintaan kirim email Akun SQ |
| Email | `not_needed` | Akun SQ sudah punya kata sandi; tidak ada email |
| Email | `failed` | Email gagal dikirim (atau akun Admin Platform, H-10); WhatsApp tidak dikirim |
| WhatsApp | `sent` / `dry_run` | Diterima Kirim SQ / adapter `log` |
| WhatsApp | `no_phone` | Nomor HP employee kosong atau bukan nomor Indonesia yang valid |
| WhatsApp | `not_allowlisted` | Mode uji: NIP tidak ada di `WHATSAPP_ALLOWLIST` |
| WhatsApp | `failed` / `skipped` | Kirim SQ menolak/gagal / tidak dikirim karena email gagal atau akses `hcis` dicabut |

Akses `hcis` di SQ Hub: `granted`, `already_active`, atau `revoked`. Bila `revoked`, SQ Hub **tidak** memberi akses ulang (pencabutan adalah keputusan Admin Platform), dan HC diberi tahu.

### Batas dan kegagalan

- Batas kirim (`DRAFT`): minimal 10 menit antar pengiriman untuk satu account dan maksimal 5 pengiriman per 24 jam → `429 ACTIVATION_INVITE_RATE_LIMITED`. Setiap percobaan yang sampai ke SQ Hub dihitung, termasuk yang gagal sesudahnya, karena email Keycloak mungkin sudah terkirim.
- Email employee kosong → `409 EMPLOYEE_EMAIL_MISSING` sebelum SQ Hub dipanggil; tidak ada WhatsApp karena Akun SQ belum dapat dibuat (`DRAFT`, lihat keputusan desain).
- Tidak di mode OIDC → `409 ACTIVATION_INVITE_UNAVAILABLE`. Bukan `EMPLOYEE` → `409 ACTIVATION_INVITE_EMPLOYEE_ONLY`. Bukan `invited` → `409 ACCOUNT_NOT_INVITED`. Employee tidak aktif → `409 EMPLOYEE_NOT_ACTIVE`.
- Penolakan SQ Hub diteruskan sebagai `409` dengan kode yang menjelaskan (`AKUN_SQ_CONFLICT`, `AKUN_SQ_DISABLED`, `HCIS_EMPLOYEE_NOT_FOUND`, …); SQ Hub tidak tersedia → `503 SQ_HUB_UNAVAILABLE`. Tidak ada pemetaan, undangan, atau WhatsApp bila langkah SQ Hub gagal.
- Pemetaan yang bentrok (`IDENTITY_ALREADY_ASSIGNED`, `REPLACE_REQUIRED`) → `409`, tanpa WhatsApp.
- Link email Keycloak yang lebih lama tetap berlaku sampai 12 jamnya habis (perilaku Keycloak); batas kirim membatasi jumlahnya.
- Setiap perubahan status account oleh administrator **mencabut** undangan yang belum selesai, `active` termasuk, sehingga login berikutnya tidak mengaktifkan account yang sudah diputuskan lain. `completed_at` hanya terisi ketika pegawainya benar-benar masuk: menandai aktivasi buatan tangan sebagai "selesai" membuat layar melaporkan login yang tidak pernah terjadi, justru ketika emailnya gagal. Kedua kolom sama-sama mengeluarkan baris itu dari kueri aktivasi-saat-login, jadi penjagaannya tidak berubah.
- Akun SQ Organ Yayasan dengan email yang sama tidak dihubungkan lewat jalur ini (`409 ORGAN_IDENTITY_LINK_REQUIRES_ADMIN`); Admin Platform melakukannya di SQ Hub.
- Batas yang diterima (`DRAFT`): email tujuan adalah email pegawai di HCIS. Administrator yang dapat mengubah kontak pegawai sekaligus mengirim aktivasi dapat mengarahkan email Keycloak. Mitigasi: pesan WhatsApp menyebut alamat tersamar, dan setiap pengiriman diaudit di HCIS dan SQ Hub.
- Link aktivasi lokal (`POST /admin/access/accounts/:accountId/activation`) untuk account `EMPLOYEE` di mode OIDC ditolak `409 ACTIVATION_USES_INVITATION`, karena kata sandi lokal tidak dipakai untuk masuk.

### Audit dan privasi

- `access_audit_events`: `account.activation.invitation.issued` (payload: `invitationId`, `emailStatus`, `whatsappStatus`, `hubAccess`), `account.activation.invitation.whatsapp` (payload: `invitationId`, `whatsappStatus` akhir) dan `account.activation.invitation.failed` (payload: `code`). Tanpa email, nomor, NIP, issuer, subject, atau token.
- `auth_audit_events`: `auth.oidc.identity_mapped` (pemetaan, sama dengan CLI) dan `auth.activation.invitation_completed` saat login pertama mengaktifkan account.
- Log WhatsApp hanya nomor tersamar dan `ref` `auth:activation-invitation:<id>`.
- `GET /admin/access` menambah `activationMethod` (`link` | `invitation`) dan, per account, `latestInvitation` (waktu, status kanal, selesai/dicabut) tanpa kontak.

### Konfigurasi

Tidak ada variabel baru yang wajib. HCIS memakai machine client SQ Hub yang sudah ada (`SQ_HUB_MACHINE_CLIENT_ID/SECRET`) dan alamat `<origin SQ_HUB_APPLICATION_ACCESS_URL>/internal/v1/staff-activation/invite`; `SQ_HUB_STAFF_ACTIVATION_URL` hanya untuk menimpa alamat itu. Di SQ Hub, client tersebut harus tercantum di `STAFF_ACTIVATION_ALLOWED_CLIENTS` (HUB-IMPL-024). WhatsApp memakai `WHATSAPP_ADAPTER`, `WHATSAPP_RECIPIENT_MODE`, `WHATSAPP_ALLOWLIST`, dan `KIRIM_DEVICE_HCIS` yang sama dengan CAL-001.

### Rollback

Kode dapat dikembalikan ke rilis sebelumnya; tabel `account_activation_invitations` (migration `0138`) boleh tetap ada. Account yang sudah dipetakan tetap dapat diatur dengan `map-oidc-identity --clear` bila perlu.

## AUTH-002 — penutupan: pemulihan kata sandi dan link lokal di mode Akun SQ

**Status:** ACCEPTED 2026-11-11 (penutupan AUTH-002). Production memakai `AUTH_MODE=oidc`; seluruh kata sandi pegawai dan Organ Yayasan berada di Akun SQ (Keycloak realm `sq-staff`), bukan di HCIS.

### Pemulihan kata sandi (password recovery)

- HCIS **tidak** membangun reset kata sandi sendiri. Pemulihan kata sandi adalah tautan **"Lupa kata sandi?"** di halaman masuk Akun SQ, yang mengirim email reset milik Keycloak ke email akun. HCIS dan SQ Hub tidak pernah memegang link atau token reset.
- Bukti read-only 2026-11-11 (tanpa mengirim email ke pegawai): realm `sq-staff` `resetPasswordAllowed = true`; konfigurasi SMTP realm lengkap (host `mail.sabilulquran.or.id`, port 465, SSL, autentikasi aktif, kredensial terisi); server SMTP dapat dijangkau dari Mi8VPS dengan sertifikat TLS yang valid untuk nama host tersebut; halaman masuk Akun SQ untuk client `hcis` menampilkan tautan "Lupa kata sandi?" (`login-actions/reset-credentials`). Satu-satunya email reset yang tercatat di event store Keycloak (2026-09-09) terkirim; log Keycloak sejak 2026-10-05 tidak memuat satu pun kegagalan pengiriman email (`SEND_RESET_PASSWORD_ERROR`, `EmailException`).
- Penyelesaian pertama setelah aktivasi tetap lewat email aktivasi Akun SQ (AUTH-002-INVITE untuk pegawai, HUB-IMPL-021 untuk Organ Yayasan non-pegawai).

### Link aktivasi lokal ditutup di mode Akun SQ

Di `AUTH_MODE=oidc` tidak ada yang dapat masuk HCIS dengan kata sandi lokal (`POST /auth/login` sudah menolak), sehingga link kata sandi lokal hanya menyesatkan:

| Titik | Perilaku di mode `oidc` | Mode `local` (development) |
|---|---|---|
| `POST /admin/access/accounts/:accountId/activation` | `409 ACTIVATION_USES_INVITATION` untuk `EMPLOYEE` (sudah sejak AUTH-002-INVITE), `409 ACTIVATION_USES_AKUN_SQ` untuk jenis account lain | tidak berubah |
| `POST /auth/activation/preview`, `POST /auth/activation/complete` | `409 ACTIVATION_USES_AKUN_SQ` sebelum token dibaca; tidak ada query database | tidak berubah |
| Administrasi → Akun & Akses | tombol **Buat tautan aktivasi** tidak tampil untuk akun apa pun; form Organ Yayasan **dicabut** (ORGAN-ACC-001); di tempatnya ada tautan ke SQ Hub → Admin → Organ Yayasan (§Aktivasi melalui Akun SQ) | tidak berubah |
| Administrasi → Pegawai → detail pegawai, kartu **Akun & akses** | tombol **Buat tautan aktivasi** tidak tampil; sebagai gantinya satu kalimat yang mengarahkan ke Akun & Akses. Tombol **Siapkan akun & tautan aktivasi** menjadi **Siapkan akun**: ia membuat akunnya lalu berhenti, tidak meminta tautan yang pasti ditolak | tidak berubah |
| Halaman `/activate` | menampilkan "Aktivasi memakai Akun SQ" dengan tombol **Masuk dengan Akun SQ** dan petunjuk "Lupa kata sandi?"; tidak ada form kata sandi | tidak berubah |

Token lokal yang pernah diterbitkan tetap tersimpan sampai kedaluwarsa tetapi tidak dapat dipakai. Rollback: kembalikan kode; tidak ada perubahan database.

Baris detail pegawai ditambahkan **2026-12-21**. Aturannya sudah berlaku sejak AUTH-002-INVITE, tetapi hanya layar Akun & Akses yang mengikutinya; layar detail pegawai masih menawarkan tombol lama, yang di production selalu berakhir pada `409 ACTIVATION_USES_INVITATION`. Pada **Siapkan akun & tautan aktivasi** akibatnya lebih jauh dari sekadar penolakan: permintaan tautan itu berdiri **sebelum** pemuatan ulang halaman, sehingga akun yang sudah terlanjur dibuat tidak pernah muncul di layar dan tampak seolah pembuatannya gagal. Modenya kini ikut dikirim pada `GET /admin/employees/:employeeId` sebagai `activationMethod`, ungkapan yang sama dengan yang sudah dipakai daftar akun. Selama modenya **belum diketahui** — bidangnya kosong, dan halaman ini dirender sebelum jawabannya tiba karena tidak ada layar tunggu — layar berperilaku seperti mode Akun SQ. Salah ke arah itu hanya menyembunyikan tombol development sekejap; salah ke arah sebaliknya mengembalikan tombol yang di production tidak pernah bisa berhasil, beserta janji "berlaku 24 jam" yang tidak dimiliki tautan mana pun.

## AUTH-003-WA — tautan aktivasi yang HC kirim lewat WhatsApp

Status: **ACCEPTED** 2026-12-18. Pasangannya di SQ Hub: HUB-IMPL-027.

### Mengapa

Empat undangan aktivasi 17–18 Desember 2026 tercatat terkirim (`email_status=sent`; baris
`admin_event_entity` Keycloak `execute-actions-email` tanpa `error`) tetapi surelnya tidak sampai ke
kotak masuk pegawai. Rantainya putus **setelah** server surel menerima pesannya, bukan di HCIS dan
bukan di Keycloak. Tanpa jalur lain, pegawai itu tidak punya cara membuat kata sandi.

Keputusan owner 2026-12-18: *"ya ga masalah sih aktivasi hcis tapi linknya pake akun SQ untuk
awal"*. Tombolnya tetap di panel HC di HCIS; tautan yang dibuka pegawai adalah tautan Akun SQ.

### Pengiriman otomatis (keputusan owner 2026-12-22)

Kata-kata owner: *"yg wa aktivasi kenapa dibuat copas manual ngga otomatis"*. Sejak 22 Desember
2026 tombolnya **mengirim sendiri** lewat Kirim SQ ke nomor WhatsApp pegawai. Salin-tempel tinggal
sebagai jalan cadangan ketika pengiriman tidak terjadi.

**Kiriman otomatis lebih aman daripada salin-tempel, bukan sekadar lebih enak.** Tautan itu
kredensial: ia membuat kata sandi Akun SQ siapa pun yang memegangnya. Pada alur salin-tempel ia
melewati layar HC, papan klip, dan jendela WhatsApp Web — tiga tempat yang tidak satu pun bisa
dijamin HCIS, dan tiga tempat tambahan tempat ia bisa tertinggal. Pada alur otomatis tidak ada
manusia yang pernah memegangnya: HCIS menerimanya dari Akun SQ, menyerahkannya ke Kirim, dan
melupakannya. Karena itu jawaban rutenya **tidak memuat tautan sama sekali** ketika pengiriman
berhasil.

Yang tetap benar dan harus dikatakan: teks pesannya — beserta tautannya — tersimpan di penyimpanan
pesan Kirim SQ selama Kirim menyimpannya. Itu satu tempat di luar Akun SQ tempat tautan hidup
beristirahat, dan ia konsekuensi wajar dari keputusan owner, bukan sesuatu yang bisa dihindari
sambil tetap mengirim otomatis. Yang hilang adalah tiga tempat yang sebelumnya ada dan tidak satu
pun bisa dijamin HCIS.

Dan satu batas yang tidak boleh dilunakkan: **"diserahkan ke Kirim" bukan "sampai ke pegawai"**.
Kirim menjawab HTTP 202 (masuk antrean), bukan konfirmasi pengiriman; nomor yang tidak terdaftar di
WhatsApp atau perangkat Kirim yang sedang mati membuat pesannya terbuang saat `kedaluwarsa`, tanpa
memberi tahu siapa pun. Karena itu nilai pada jawabannya adalah `handed_to_kirim`, bukan `sent`,
dan layar mengatakannya apa adanya — aturan yang sama persis dengan "diterima server surat" vs
"sampai ke kotak masuk" pada jalur surel.

Batas yang tidak berubah: **satu pegawai per tekanan tombol.** Tidak ada tombol "kirim ke semua",
dan tidak ada jalan di kode ini yang mengirim ke lebih dari satu orang sekaligus — larangan owner
atas kiriman massal tetap berlaku seluruhnya.

### Apa yang HCIS lakukan, dan apa yang tidak

HCIS **meminta** satu tautan ke SQ Hub lalu **mengirimkannya** lewat Kirim. HCIS tidak menyimpan
tokennya, tidak membuat laman kata sandi, dan tidak menulis apa pun ke Keycloak — ADR-0006 R-1
menaruh `manage-users` pada principal SQ Hub, bukan HCIS.

| Titik | Perilaku |
|---|---|
| `POST /admin/access/accounts/:accountId/activation-link` | izin `access.manage`; hanya `EMPLOYEE` berstatus Disiapkan, pegawai aktif, NIP terisi, **nomor WhatsApp terisi**, dan `identity_subject` sudah ada (Kirim aktivasi sudah pernah dijalankan). Menjawab `{delivery, expiresAt, expiresInHours, maskedPhone}` dengan `delivery` salah satu dari `handed_to_kirim` atau `manual`; `url`, `message`, `reason`, dan `reasonCode` **hanya** pada `manual`. |
| Pengiriman WhatsApp | **otomatis lewat Kirim SQ**, satu pegawai per tekanan tombol. `ref` `auth003:<accountId>:activation-link`; kunci idempoten diturunkan dari tautannya, sehingga percobaan ulang atas tautan yang sama tidak menggandakan pesan sedangkan tautan baru selalu terkirim. |
| Jalan cadangan | `delivery: "manual"` dengan `reasonCode` `WHATSAPP_DRY_RUN` (adapter `log`), `WHATSAPP_NOT_ALLOWLISTED`, `WHATSAPP_REJECTED`, atau `WHATSAPP_UNAVAILABLE`. Barulah tautan dan pesannya dikembalikan, bersama kalimat yang mengatakan pegawai **belum menerima apa pun**. Adapter `log` tidak pernah disebut "terkirim". |
| Isi pesan | **satu pesan saja, dan ia tidak menyuruh membuka email.** Tautannya sudah ada di pesan itu; baris terakhirnya justru membatalkan pesan undangan yang mungkin lebih dulu sampai ("bila Anda pernah menerima pesan yang menyuruh membuka email …, abaikan saja"). |
| Panel Akun & Akses | tombol **Buat tautan aktivasi (untuk WhatsApp)** berdiri **di samping** Kirim aktivasi, bukan menggantikannya. Hasilnya muncul sebagai dialog di tengah layar (§Dialog hasil). |
| Audit | `account.activation.link.issued` — siapa, untuk akun mana, nomor tersamar, kapan kedaluwarsa, dan `delivery` (`handed_to_kirim`/`manual`) beserta `reasonCode`-nya. Pencatatan `delivery` itu berjalan sesudah pengiriman dan galatnya **sengaja ditelan**: menjawab 500 atas pesan yang sudah berangkat akan membuat HC menekan tombol lagi, dan tekanan kedua menggugurkan tautan yang baru saja diterima pegawai. Tidak pernah tautannya, tidak pernah tokennya, tidak pernah nomor utuhnya. |

Angka jam di pesan berasal dari `expiresInHours` jawaban SQ Hub, bukan angka yang diketik di HCIS,
jadi teksnya tidak bisa menjanjikan masa berlaku yang berbeda dari tautannya.

Aturan yang sudah owner tetapkan tetap berlaku seutuhnya: tautan yang dipakai lewat WhatsApp
menandai WhatsApp terverifikasi, dan begitu satu tautan dipakai, tautan lain untuk orang yang sama
kedaluwarsa. Keduanya dijalankan Akun SQ (HUB-IMPL-027), bukan HCIS.

### Daftar penerima WhatsApp (HUB-IMPL-027)

Diperiksa di production 22 Desember 2026: `WHATSAPP_RECIPIENT_MODE=all`, sehingga
`whatsappAllowlist()` menjawab `null` dan **tidak seorang pun tertahan** — tiga entri yang masih
tertinggal di `WHATSAPP_ALLOWLIST` tidak berpengaruh apa pun. Pembatasan NIP percobaan tidak lagi
berlaku, jadi tidak ada yang perlu dibuka. Kodenya tetap menghormati mode `allowlist` bila kelak
dinyalakan lagi: NIP di luar daftar menjadi `WHATSAPP_NOT_ALLOWLISTED`, bukan diam-diam gagal.

### Dialog hasil (keputusan owner 2026-12-22)

Kata-kata owner: *"kalau di desktop masih munculnya di atas, bukan pop up"*. Hasil "Kirim aktivasi"
dan "Buat tautan" dulu berdiri sebagai kotak di puncak halaman; pada daftar akun yang panjang HC
sudah menggulir jauh ke bawah saat menekan tombolnya, tidak melihat apa-apa, dan menyimpulkan
tombolnya tidak berbuat apa-apa.

Sekarang keduanya muncul sebagai dialog di tengah layar (di bawah 640 px merapat ke bawah layar,
seperti dialog lain di HCIS), berisi: berhasil atau gagal, ke mana dikirim dengan alamat atau nomor
tersamar, dan langkah berikutnya. Menutupnya mengembalikan fokus ke tombol yang membukanya, yaitu
baris pegawai itu. Pada jalur cadangan, kotak salin ada **di dalam** dialog itu — bukan lagi di
puncak halaman.

### Jalur `password_hash` lama: tetap tertutup

Jalur aktivasi lokal HCIS **tidak dihidupkan kembali**. Ia tetap ditolak persis seperti sebelumnya
(§Link aktivasi lokal ditutup di mode Akun SQ): `POST /auth/login` menjawab `LOCAL_AUTH_DISABLED`,
`POST /admin/access/accounts/:accountId/activation` menolak dengan `ACTIVATION_USES_INVITATION`
untuk pegawai, dan `/auth/activation/*` menolak sebelum token dibaca. Kolom `accounts.password_hash`
tidak ditulis oleh jalur mana pun di mode `oidc` kecuali *break-glass* yang memang disengaja.
Pilihan ini (menutup, bukan menghapus) diambil karena mode `local` masih dipakai untuk pengembangan
dan uji; menghapus kodenya akan mematikan mode itu tanpa alasan.

### Verifikasi kontak di panel HC

Status verifikasi WhatsApp dan surel dipegang Akun SQ. Panel membacanya sekali per halaman lewat
`POST /internal/v1/staff-activation/contact-status`. Bila SQ Hub tidak terjangkau, penandanya
**tidak ditampilkan** — bukan ditampilkan sebagai "belum terverifikasi", karena penanda keliru akan
mengirim HC mengejar masalah yang tidak ada.

### Asumsi DRAFT

1. Verifikasi nomor WhatsApp hanya terjadi lewat tautan aktivasi ini; penggantian nomor tetap lewat HC.
2. Pegawai yang aktif lewat WhatsApp mengurus lupa kata sandi lewat HC sampai ia memverifikasi surelnya dari laman Akun SQ.
3. Penanda di panel berbunyi "terverifikasi" / "belum terverifikasi", bukan istilah teknis Keycloak.

### Temuan email Keycloak (kegagalan 2026-10-17)

Kegagalan `staff_identity.password_initialization` pada 2026-10-17 00:15 WIB (uji HUB-IMPL-013) dan `organ_identity.activation_email` pada 2026-10-18 00:08 WIB **bukan kegagalan SMTP**: log Keycloak pada kedua waktu itu tidak memuat percobaan kirim maupun galat email. Penyebabnya, realm `sq-staff` tidak memiliki konfigurasi *user profile* sendiri, sehingga Keycloak 26 memakai bawaan *unmanaged attributes disabled* dan **membuang** atribut `hcisEmployeeId` yang dikirim SQ Hub saat membuat Akun SQ (2026-11-11: 0 pengguna `sq-staff` memiliki atribut itu). SQ Hub mensyaratkan atribut itu sebelum meminta email aktivasi (`IDENTITY_ACTION_NOT_PENDING`), jadi Keycloak tidak pernah diminta mengirim. Untuk Organ Yayasan, penanda `sqProvisionedFor` terbuang dengan cara yang sama (sudah dikoreksi SQ Hub 2026-10-18).

Dampak lanjutan: **AUTH-002-INVITE ("Kirim aktivasi") tidak dapat berhasil di production** sampai atribut itu tersimpan. Gerbangnya ada di SQ Hub, bukan di HCIS: `provisionVerified` menolak identitas yang sudah ada tetapi tidak membawa employee id (`EMPLOYEE_IDENTITY_CONFLICT`), dan `sendPasswordInitialization` menolak meminta email tanpa employee id (`IDENTITY_ACTION_NOT_PENDING`). Dua percobaan pada 2026-11-04 gagal di tahap pembuatan identitas; penjelasan paling mungkin adalah identitas uji 2026-10-17 dengan username yang sama tanpa `hcisEmployeeId` (`DISCOVERY`: log SQ Hub hari itu sudah terotasi).

Perbaikan (butuh kredensial admin Keycloak, jadi dikerjakan owner/operator, bukan agent):

1. Deklarasikan atribut `hcisEmployeeId` pada user profile realm `sq-staff` dengan izin lihat/ubah **hanya admin** (tidak tampil dan tidak dapat diubah pengguna di konsol akun).
2. Deklarasi tidak mengisi pengguna lama. Setiap identitas staf yang sudah dibuat SQ Hub (per 2026-11-11: 1 identitas, uji 2026-10-17; 3 pengguna non-layanan di realm) harus ditautkan ulang ke employee id-nya lewat Admin Center SQ Hub, atau identitas uji dihapus, sebelum aktivasi berikutnya dikirim.
3. Konfigurasi SMTP tidak perlu diubah.

## MFA

- `SUPER_ADMIN` tetap wajib MFA.
- `EMPLOYEE` dan `FOUNDATION_BOARD` pada MVP dapat login dengan password setelah aktivasi tanpa MFA.
- Kewajiban MFA untuk role sensitif non-Super Admin harus menjadi keputusan keamanan terpisah; tidak diinferensikan diam-diam dari role.

## API MVP

Admin, wajib principal `SUPER_ADMIN`:

- `POST /admin/access/employee-accounts`
- `POST /admin/access/board-accounts` — **dicabut 22 Des 2026**, selalu `410` (ORGAN-ACC-001)
- `POST /admin/access/accounts/:accountId/activation`

Public capability route:

- `POST /auth/activation/preview` dengan body `{ token }`
- `POST /auth/activation/complete` dengan body `{ token, password }`

Respons penerbitan admin berisi `activationPath` berbentuk `/activate#token=...` dan `expiresAt`. Frontend membentuk absolute URL dari origin saat ini; backend tidak menyimpan hostname production.

## UX

Di detail pegawai/account:

- `Siapkan akun & tautan aktivasi`
- setelah akun disiapkan: `Buat tautan aktivasi`
- setelah token dibuat: tampilkan tautan + tombol salin
- jelaskan masa berlaku 24 jam
- jangan tampilkan token kembali setelah halaman direload; Super Admin dapat membuat token baru jika diperlukan.

Di halaman aktivasi:

1. frontend mengambil token dari URL fragment lalu segera menghapus fragment dari address bar setelah token dibaca;
2. validasi link melalui endpoint preview dengan token pada request body;
3. tampilkan email tujuan secara tersamarkan dan jenis akses dalam bahasa pengguna;
4. pengguna membuat dan mengonfirmasi password;
5. setelah sukses arahkan ke halaman login;
6. setelah login backend menentukan `/app` atau `/board`.

## Route lintas principal

Pengguna yang sudah login tetapi membuka area principal lain tidak di-redirect diam-diam ke dashboard miliknya. UI menampilkan halaman **404 / Halaman tidak tersedia**. Backend tetap menjadi sumber otoritatif authorization.

## Audit minimum

- `employee.account.prepared`
- `board.account.prepared` — tidak pernah ditulis lagi sejak ORGAN-ACC-001 (22 Des 2026)
- `account.activation.issued`
- `auth.activation.completed`
- perubahan status account yang sudah ada tetap diaudit.

Audit tidak boleh memuat token aktivasi, password, password hash, TOTP secret, atau recovery code.

## Acceptance criteria

- Account `EMPLOYEE` invited dapat diaktivasi dan login ke `/app`.
- Account `FOUNDATION_BOARD` invited dapat diaktivasi dan login ke `/board`.
- Account invited tanpa password tetapi dengan identitas Akun SQ terpetakan (issuer = `OIDC_ISSUER`) dapat diaktifkan oleh administrator yang berwenang; tanpa pemetaan tetap ditolak `ACCOUNT_ACTIVATION_NOT_READY`.
- Token hanya sekali pakai, hashed at rest, dan expire 24 jam.
- Token tidak muncul pada server request URL/access log normal.
- Reissue mencabut token lama.
- Employee nonaktif tidak dapat menyelesaikan aktivasi.
- Super Admin tetap wajib MFA.
- Tidak ada registrasi publik atau pilihan role pada login.
- Cross-principal route menampilkan 404, bukan silent redirect.
- Di mode `oidc`, link kata sandi lokal tidak dapat diterbitkan maupun dipakai untuk jenis account apa pun, dan UI tidak menawarkannya (penutupan AUTH-002).
- Pemulihan kata sandi tersedia lewat "Lupa kata sandi?" di Akun SQ; HCIS tidak menyimpan kata sandi.

## AUTH-003-WA lanjutan — riwayat kiriman surel di panel HC

Status: `DRAFT` 2026-12-19. Pasangannya di SQ Hub: HUB-IMPL-028.

### Mengapa

Pertanyaan yang tersisa dari kasus 17–18 Desember 2026 adalah "kenapa surelnya tidak sampai", dan
sampai sekarang jawabannya hanya ada di cPanel → Email → Track Delivery, yang tidak bisa dibuka dari
aplikasi dan hanya owner yang punya aksesnya. HUB-IMPL-028 memberi Akun SQ catatan kirimannya
sendiri; bagian HCIS-nya adalah menampilkan catatan itu di tempat HC bekerja.

### Rutenya

`GET /admin/access/accounts/:accountId/mail-deliveries`, izin `access.manage`. HCIS **tidak
menyimpan apa pun** dari ini: ia meneruskan catatan milik Akun SQ lewat
`POST /internal/v1/staff-activation/mail-deliveries`, dan isinya sudah tersamar di sana — alamat
disamarkan, tautan dan tokennya tidak pernah ikut.

Tiga keadaan menjawab `200` dengan daftar kosong, bukan galat, supaya panelnya tetap bisa dibuka:
akun yang belum punya Akun SQ (`mode: none`), HCIS yang tidak tersambung ke Akun SQ dan Akun SQ
yang tidak menjawab (keduanya `mode: unavailable`, dan yang kedua ditulis ke log server supaya
salah konfigurasi tidak diam selamanya).

**ENG-LIST-001:** sepuluh kiriman terbaru per akun, tanpa paging. Pengecualian yang disengaja —
ini pembacaan diagnostik satu akun yang dibuka atas permintaan, bukan daftar yang bertumbuh, dan
sepuluh sudah melewati batas pengiriman aktivasi mana pun yang masuk akal.

### Yang dibaca HC

Tombol **Riwayat kiriman surel** pada baris akun pegawai, dibuka per akun saat diminta. Kalimatnya
sengaja jujur tentang batasnya:

| Keadaan | Kalimatnya |
|---|---|
| `keycloak` + diserahkan | "Diserahkan ke Akun SQ untuk dikirim. Akun SQ tidak menyimpan balasan server surat, jadi sampai atau tidaknya tidak terlihat dari sini." |
| `smtp` + diterima | "Server surat menerima surel ini (250). Diterima server bukan berarti sudah dibaca pegawai; bisa jadi masuk folder spam." |
| `smtp` + ditolak | "Server surat menolak surel ini (550). Alamatnya perlu diperiksa, lalu kirim ulang." |
| `smtp` + gagal | "Pengiriman tidak berhasil. Coba kirim ulang; bila terus gagal, server suratnya yang bermasalah." |

Balasan server suratnya ditampilkan apa adanya di baris kedua, untuk yang mau membacanya.

### Catatan

Selama `AKUN_MAIL_MODE` di SQ Hub masih `keycloak` (bawaannya), yang tercatat hanya penyerahan ke
Akun SQ. Balasan server surat baru tersimpan setelah pengirimannya dipindahkan ke SQ Hub, dan itu
satu perubahan env yang disengaja di sisi SQ Hub, bukan di HCIS.

## AUTH-003-WA lanjutan — umpan balik tombolnya terlihat (UI-TOAST-001)

Temuan dari pemakaian nyata, 20 Desember 2026. Tombol "Buat tautan aktivasi (untuk WhatsApp)"
bekerja, tetapi hasilnya diumumkan sebagai spanduk di puncak halaman, sementara pemakainya sudah
menggulir jauh ke bawah di daftar pegawai. Ia tidak melihat apa pun terjadi dan nyaris menekan
tombolnya berkali-kali — dan tiap tekanan menggugurkan tautan sebelumnya.

Yang diubah:

1. Ketiga pesan alur ini — tautan dibuat, pesan disalin, dan galatnya — tampil sebagai toast
   melayang di sudut layar, mengikuti UI-TOAST-001 (`docs/design/ui-guidelines.md`). Begitu pula
   seluruh pemberitahuan lain di halaman Akun & Akses, karena spanduk puncak halaman di sana
   dihapus seluruhnya; tidak ada dua pola berdampingan.
2. Kegagalan papan klip kini kabar **galat**, bukan kabar berhasil: pemakai memang harus menyalin
   sendiri, dan galat tidak hilang sendiri sebelum ia sempat melakukannya.
3. Kotak "Tautan aktivasi — tampil sekali di sesi ini" menggulirkan dirinya ke dalam pandangan dan
   mengambil fokus setiap kali tautan baru dibuat, termasuk pada tekanan kedua untuk pegawai yang
   sama. Kotaknya `tabindex="-1"`: bisa diberi fokus, tanpa menambah perhentian tab.
4. Kotak ringkasan hasil tombol "Kirim aktivasi" berdiri di tempat yang sama dan menderita cacat
   yang sama, jadi ia disorot dengan cara yang sama — termasuk ketika pengiriman kedua berakhir
   dengan hasil yang sama persis.

Perilakunya tidak berubah sedikit pun di sisi server: tautan, masa berlaku, penggugurannya, dan
batas "satu per satu ke nomor pegawai itu sendiri" tetap seperti di AUTH-003-WA.


## AUTH-MON-001 — Pantauan aktivasi dan pemberitahuan "baru aktif"

Status: ACCEPTED untuk bentuk daftarnya; dua angka di dalamnya `DRAFT` (lihat §Asumsi).
Permintaan owner 21 Desember 2026: *"terus bisa ngga ada daftar yang sudah dikirimi aktivasi terus
statusnya gimana biar bisa dipantau. terus kalau udah ada yg berhasil aktiv dari hcis admin hcis
muncul notifnya"*.

### Mengapa

Sebelum ini, "siapa yang masih menggantung, dan sudah berapa lama" hanya bisa dijawab dengan
membuka **Akun & Akses** dan menelusuri akun satu per satu. Pada 21 Desember 2026 production
memuat 73 pegawai aktif berakun; 66 di antaranya belum pernah dikirimi apa pun sejak akunnya
dibuat 25 Agustus 2026, yaitu 118 hari. Tidak ada layar yang menampilkan angka itu.

### Satu layar: `/admin/access/aktivasi`

Izin: `activation.monitor.read` (lihat §Siapa yang boleh melihatnya di bawah). Sampai 22 Des 2026 layar ini dijaga `access.manage`, sama dengan Akun & Akses.

**Angka ringkas** di puncak layar: sudah aktif, menunggu dibuka, kedaluwarsa, belum pernah
dikirimi. Angka-angka ini selalu menghitung **seluruh** pegawai aktif berakun, bukan hasil
pencarian dan bukan satu halaman: pertanyaannya "berapa yang menggantung", bukan "berapa yang
kebetulan tampak".

**Keadaan tiap akun** ditentukan dari gabungan tiga sumber, bukan dari kolom status saja:

| Keadaan | Ditentukan oleh |
| --- | --- |
| `active` | `accounts.status = 'active'` |
| `blocked` | `accounts.status` `suspended` atau `inactive` |
| `never_sent` | tidak ada undangan `issued` dan tidak ada tautan WhatsApp |
| `waiting` | undangan yang **belum digugurkan** dan lebih muda dari `INVITATION_VALID_DAYS` (14), **atau** tautan WhatsApp yang masa berlakunya belum lewat |
| `expired` | ada kiriman, tetapi semuanya sudah lewat |

Tautan WhatsApp yang masih hidup menghidupkan kembali akun yang undangannya sudah kedaluwarsa:
yang menentukan bukan kiriman mana yang ada, melainkan apakah ada yang benar-benar masih bisa
dibuka pegawainya. Karena itu pula `revoked_at` ikut diperiksa: menggugurkan undangan (yang
terjadi setiap kali status akun berubah, `closeOpenInvitations`) tidak mengubah `state`-nya,
sedangkan `activateInvitedAccountOnSignIn` menolaknya — undangan seperti itu tetap menjawab "kapan
terakhir dikirim" tetapi tidak boleh membuat akun tampak masih menunggu. Dengan alasan yang sama,
kalimat baris hanya menyebut tanggal berlakunya tautan WhatsApp bila tanggal itu **belum lewat**:
sebuah akun bisa menunggu karena undangannya sementara tautannya sudah lama mati.

**Waktu aktif** diambil dari peristiwa `auth.activation.invitation_completed` dan
`auth.activation.completed` di `auth_audit_events`, bukan dari `accounts.updated_at` (yang bergerak
pada perubahan apa pun) dan bukan dari peristiwa login (yang akan mengarang tanggal "baru aktif"
untuk orang yang sudah lama memakai HCIS). Akun yang aktif sebelum pencatatan ini ada memang tidak
punya peristiwanya; layarnya mengatakan "tidak tercatat" alih-alih menebak. Karena itu tidak ada
kolom `accounts.activated_at` baru dan tidak ada migration dalam perubahan ini.

**Urutan bawaan:** yang paling lama menggantung di atas. Akun yang belum pernah dikirimi apa pun
diurutkan dari umur akunnya, sehingga ia tidak jatuh ke dasar daftar hanya karena tidak punya
waktu kiriman.

**Saringan bawaan:** `needs_action` (`never_sent`, `waiting`, `expired`). Tersedia juga
`recently_active` dan `all`. Saringan yang tidak dikenal ditolak `400`, bukan diam-diam
menampilkan semuanya.

**Paginasi** mengikuti ENG-LIST-001: `page`/`pageSize` bawaan 25 maksimum 100 dengan `total`,
disaring dan dipotong di SQL. Pencarian nama/NIP memperlakukan `%` dan `_` yang diketik admin
sebagai huruf biasa.

**Tindakan dari tiap baris:** *Kirim aktivasi* dan *Buat tautan WhatsApp baru*, memakai endpoint
yang sudah ada (`POST /admin/access/accounts/:accountId/activation-invitation` dan
`…/activation-link`). Umpan baliknya toast (UI-TOAST-001).

### Yang tidak ditampilkan dan tidak disimpan

Tautan aktivasinya sendiri adalah kredensial. HCIS tidak pernah menyimpannya, dan daftar ini tidak
pernah menampilkannya — yang tersimpan di `access_audit_events` hanya kapan tautan dibuat dan
kapan ia mati. Nomor WhatsApp juga tidak ada di daftar ini. Pembuatan tautan tetap dilakukan dari
**Akun & Akses**, yang menampilkannya satu kali beserta pesan siap salin; daftar ini hanya
memicunya dan mengarahkan HC ke sana.

### Pemberitahuan "baru aktif"

`GET /admin/access/activation-monitor/badge` mengembalikan jumlah akun pegawai yang aktif dalam
`RECENTLY_ACTIVE_DAYS` terakhir beserta waktu aktivasi terbarunya. Kelompok menu **Sistem** di
panel admin menampilkan lencana `"N baru aktif"` selama aktivasi terbaru belum dilihat.

Lencana padam ketika HC benar-benar **melihat siapa** yang aktif, yaitu pada saringan "Baru aktif"
atau "Semua" — bukan sekadar membuka halaman, yang bawaannya justru menyembunyikan yang sudah
aktif. Penandanya waktu aktivasi terakhir yang dilihat, disimpan di `localStorage`
(`hcis.aktivasi.baru-aktif-dilihat`), sehingga aktivasi berikutnya menyalakannya lagi dan tiap
admin punya "sudah dilihat"-nya sendiri.

Tidak memakai `in_app_notifications` (NOTIF-004): tabel itu `CHECK`-nya hanya mengizinkan `href`
`/app/%` dan kategori `attendance|payslip|system`, sehingga satu baris per aktivasi untuk layar
admin menuntut migration yang melonggarkan `CHECK` pada kolom yang dipakai seluruh notifikasi
pegawai. Lencana yang dihitung dari peristiwa aktivasi memberi jawaban yang sama tanpa menyentuh
jalur itu. Bila kelak HC menginginkan riwayat pemberitahuan yang bisa ditandai terbaca lintas
perangkat, itulah saatnya migration tersebut dipertimbangkan.

Tidak mengirim WhatsApp ke HC: aktivasi datang berombongan, dan keputusan owner adalah pengiriman
WhatsApp dilakukan owner sendiri satu per satu dari panel.

### Siapa yang boleh melihatnya — `activation.monitor.read` (22 Des 2026)

Keputusan owner, kata-katanya: **"untuk kepala hcm aja"**, dijawab ketika ia menanyakan pantauan
aktivasi dan pemberitahuan pegawai yang baru aktif.

Semula kedua rute dan layarnya dijaga `access.manage`. Izin itu hanya dipegang
`human_capital_admin`, sehingga Kepala Human Capital — yang justru dimaksud keputusan itu — tidak
bisa melihat apa pun. Memberinya `access.manage` akan sekaligus membuka pengiriman aktivasi,
pembuatan tautan WhatsApp, dan pengelolaan akses: jauh lebih luas daripada yang diminta.

Karena itu pantauan ini punya kunci bacanya sendiri, **`activation.monitor.read`** (migrasi 0204):

| Peran | Memegang | Yang ia lihat |
| --- | --- | --- |
| `human_capital_admin` (Administrator HC) | `activation.monitor.read` + `access.manage` | daftar, lencana, **dan** tombol kirim aktivasi / tautan WhatsApp |
| `human_capital_lead` (Kepala Human Capital) | `activation.monitor.read` | daftar dan lencana; tombol pengiriman tidak muncul |
| `human_capital` (Staf HC) | — | tidak ada akses |
| Super Admin break-glass (`SUPER_ADMIN`) | lewat `ADMIN_PERMISSIONS` | sama dengan Administrator HC; **tidak berubah** oleh keputusan ini |

Kuncinya **masuk** `ADMIN_PERMISSIONS`, dan itu disengaja. Daftar itu adalah kemampuan API
administrasi yang terjangkau kompatibilitas Super Admin lama. Akun break-glass sudah melihat
pantauan ini sejak rilis 21 Des lewat `access.manage`; menaruh kunci baru di luar daftar itu akan
mencabutnya darinya diam-diam, padahal yang diminta keputusan owner adalah menambah Kepala HC,
bukan menyempitkan siapa pun. Keanggotaan di sana tidak memberikan apa pun kepada peran mana pun —
pemberian ke peran hanya lewat migrasi 0204.

Satu kunci, bukan "salah satu dari dua". Manifest AUTH-011 tidak bisa menyatakan dua kunci yang
di-OR, dan matriks per-persona di `auth011-postgres.integration` benar menolak rute yang lebih
longgar daripada yang ditulis manifesnya.

Namanya sengaja **bukan** `access.*`. Awalan itu berarti pengurusan identitas, akun, dan peran:
AUTH-015 melarang izin ber-awalan `access.` mengikuti jabatan, sehingga `access.activation.read` —
nama yang semula dipakai — diam-diam mencabut kemampuan `human_capital_lead` mengikuti kursi.
Uji `auth011-postgres.integration` yang menangkapnya.

Ia juga **masuk** `HCIS_PERMISSIONS` di `role-assignment.ts`: peran yang membawa satu izin
di luar daftar itu ditolak seluruhnya, jadi tanpa baris itu kedua peran yang memegangnya berhenti
bisa diberikan sama sekali. Rutenya memeriksa satu kunci saja — administrator HC ikut diberi kunci baca itu agar
aturannya tidak menjadi dua kunci yang di-OR.

`canManage` pada jawaban daftar memberi tahu layar apakah pembacanya boleh bertindak. Itu hanya
supaya layarnya jujur: yang menolak tetap rutenya sendiri, yang menjawab 403 pada setiap
pengiriman dari akun tanpa `access.manage`.

**Pantauan aktivasi menjadi butir navigasi tersendiri** di kelompok Sistem, dan lencana "baru
aktif" menempel pada butir itu. Sebelumnya lencana menempel pada kelompok yang memuat Akun &
Akses — tempat yang tidak pernah terlihat oleh Kepala HC, karena ia tidak memegang `access.manage`
dan butir itu tidak tampil untuknya sama sekali.

#### Apa yang ikut terlihat

Dikatakan apa adanya: lewat rute ini Kepala HC memperoleh **nama, NIP, dan unit seluruh pegawai
aktif yang berakun**, padahal ia tidak memegang `employees.read.all` dan rute ini tidak menyaring
apa pun selain paginasi. Itu konsekuensi wajar dari keputusan owner — daftar "siapa yang masih
menggantung" memang daftar pegawai — tetapi perlu tertulis, bukan tersirat. Yang **tidak** ikut:
tautan aktivasi, token, kata sandi, dan isi kiriman surel; tidak satu pun pernah ditampilkan atau
disimpan di layar ini (lihat §Yang tidak ditampilkan dan tidak disimpan).

### Asumsi `DRAFT`

- Tafsiran atas "untuk kepala hcm aja": Administrator HC **tetap** melihat pantauan ini, karena
  dialah yang mengirim aktivasi dan daftar ini adalah daftar pekerjaannya. Yang ditambahkan
  keputusan itu adalah Kepala HC, bukan penggantian. Staf HC biasa tidak diberi apa pun.
- `RECENTLY_ACTIVE_DAYS = 7` — berapa lama sebuah aktivasi disebut "baru". Belum ada keputusan
  owner; tujuh hari dipilih agar aktivasi yang terjadi pada akhir pekan masih terlihat pada hari
  kerja berikutnya.
- Angka ringkas menghitung seluruh populasi, bukan hasil pencarian. Bila kelak HC ingin angka yang
  ikut menyempit saat mencari, itu perubahan perilaku yang harus ditulis di sini lebih dulu.

### Bukti

`apps/api/test/activation-monitor.postgres.test.ts` menjalankan route ini pada skema sungguhan,
termasuk pembaca yang hanya memegang `activation.monitor.read` dan pembaca yang tidak memegang
apa-apa, dan `apps/web/src/lib/activationMonitor.test.ts` menguji kalimat keadaan, jalur terakhir,
lama menggantung, dan aturan lencana. Uji jalur layar, butir navigasi, lencana, dan tab
ponselnya ada di berkas yang sama (`apps/web/src/lib/activationMonitor.test.ts`), diuji lewat
`permittedGroups` dan `adminMobileItems` dengan sesi sintetis — bukan dengan membaca kerangka admin
sebagai teks, yang akan tetap hijau walau butirnya diletakkan di kelompok yang tidak pernah
terlihat.
