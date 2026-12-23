> **RETIRED / ARCHIVED — DO NOT DEPLOY — DO NOT RECREATE.** Staging references and staging commands in this document are historical evidence. The production VPS is production-only by owner decision of 2 October 2026. See the permanent-retirement runbook; historical staging instructions do not authorize deployment.

# ATT-008 — Shift Exchange Workflow

**Status:** IMPLEMENTED — DEPLOYED. Migration `0048_attendance_shift_exchange.sql` is applied in production (read-only check 2026-10-22, running release `hcis-9b8f49a7-20261019`); no shift-swap request has been made yet, so there is no real-use evidence.  
**Decision date:** 2026-09-21  
**Decision change:** 2026-12-24, keputusan owner "pindah atasan": keputusan akhir pindah dari Human Capital ke atasan langsung pemohon (migration `0205_attendance_shift_swap_supervisor.sql`)  
**Related:** ATT-003, ATT-010, APR-001

## Tujuan

Menyediakan alur Tukar Shift yang aman dan auditable tanpa mengubah histori jadwal atau raw attendance evidence.

Alur pertama:

```text
Pegawai A mengajukan tukar shift
-> Pegawai B menyetujui / menolak
-> Atasan langsung Pegawai A menyetujui / menolak
   (Human Capital hanya bila tidak ada atasan yang bisa memutus)
-> bila disetujui: publish roster version baru, Human Capital diberi tahu
-> attendance engine otomatis membaca roster terbaru
```

ATT-008 tidak memakai model vendor/tenant dan tidak mengubah payroll.

## Scope v1

V1 menukar shift **dua pegawai pada tanggal kerja yang sama**.

Alasan pembatasan tanggal sama:

- definisi pertukaran tetap jelas;
- tidak membuat perpindahan hari kerja lintas minggu secara implisit;
- roster version dapat diterbitkan atomik dalam satu minggu;
- audit lebih mudah menjelaskan siapa menerima shift siapa.

Pertukaran hari kerja berbeda dapat ditambahkan sebagai extension terpisah bila benar-benar diperlukan.

## Eligibility

Pengajuan hanya dapat dibuat bila:

- requester dan counterpart adalah pegawai aktif yang berbeda;
- keduanya berada pada organizational unit yang sama;
- work date belum melewati waktu mulai shift paling awal;
- keduanya mempunyai resolved schedule dengan state `scheduled`;
- kedua schedule mempunyai immutable `schedule_version_id`;
- schedule version kedua pegawai berbeda;
- tidak ada shift-swap aktif lain yang melibatkan salah satu pegawai pada tanggal yang sama.

Tidak ada arbitrary 24-hour cutoff pada v1. Cutoff fail-closed adalah **sebelum earliest scheduled start**.

Jika roster/jadwal berubah setelah submission sehingga snapshot tidak lagi cocok, persetujuan harus gagal dengan conflict dan request baru diperlukan.

**Di luar pengelolaan HCIS (EMP-005 S2B §8.7; keputusan owner D-20, 23 November 2026).**
Data pegawai yang ditandai di luar pengelolaan HCIS — staf BUMY dan Pengurus Yayasan — hanya dapat dibaca. Ia
**tidak dapat mengajukan tukar shift**: pengajuan baru dijawab `409 EMPLOYEE_OUTSIDE_HCIS_READ_ONLY`, "Data
Anda di luar pengelolaan HCIS, jadi pengajuan baru tidak dapat dibuat. Riwayat Anda tetap terbaca. Hubungi
Human Capital bila ini keliru." — pesannya menyebut apa yang masih berjalan dan langkah berikutnya, dan tidak
pernah mengatakan akunnya tidak aktif. Sebelum 23 November 2026 ia memang sudah tertolak di sini, lewat syarat
`MANAGED` pada kedua pihak di `currentSameUnitEmployees`, tetapi dengan kode dan pesan yang keliru ("Salah
satu pegawai sudah tidak aktif"). Ia juga tidak pernah dipilih sebagai approver. Yang tetap jalan: seluruh
pembacaan, riwayat sebelum penandaan, dan pembatalan pengajuan yang sudah berjalan. Aturan ini mulanya hanya
ditetapkan untuk cuti (S2B-b, 11 November 2026); keputusan owner D-20 pada 23 November 2026 memperluasnya ke
seluruh layanan mandiri, termasuk modul ini. Rinciannya, termasuk yang masih `DRAFT`, ada di
`employment-administration-package1.md` §8.7.

## Counterpart consent

Counterpart yang disnapshot saat submission adalah satu-satunya pegawai yang boleh menerima/menolak tahap counterpart.

State:

```text
awaiting_counterpart
  -> awaiting_supervisor
  -> awaiting_hc              (jalur cadangan)
  -> rejected_by_counterpart
  -> cancelled
```

Requester dapat membatalkan selama request masih `awaiting_counterpart`, `awaiting_supervisor`, atau `awaiting_hc`.

## Supervisor decision

Atasan langsung **pemohon** ditetapkan dari bagan organisasi terbit pada tanggal kerja, saat pengajuan
dibuat, lalu disimpan di `supervisor_employee_id` dan `approver_snapshot` (APR-001). Perubahan bagan
sesudahnya tidak memindahkan pengajuan yang sudah berjalan.

```text
awaiting_supervisor
  -> approved
  -> rejected_by_supervisor
  -> cancelled
```

- Hanya atasan yang tersimpan yang melihat dan memutus; orang lain menerima `404`. Tidak perlu izin admin.
- Penolakan wajib beralasan, minimal 5 karakter, sama dengan antrean lain di halaman Persetujuan.
- Setelah disetujui, pemegang `attendance.shift_swap.manage` di unit pemohon (atau tingkat organisasi bila
  tidak ada) menerima pemberitahuan dalam aplikasi. Tidak ada WhatsApp atau surel.
- HC tidak bisa memutus pengajuan `awaiting_supervisor` (`409 SHIFT_SWAP_AWAITING_SUPERVISOR`).
- Bila atasan berhalangan, pemohon membatalkan lalu mengajukan ulang. Tidak ada pengalihan oleh HC.

Asumsi `DRAFT` (2026-12-24):

- **S-1** Yang memutus adalah atasan pemohon saja, bukan atasan kedua pegawai. Keduanya wajib satu unit.
- **S-2** Sumbernya langsung bagan organisasi, bukan kunci rollout `OVERTIME` dan bukan kolom lama
  `direct_manager_employee_id`. Tukar shift belum pernah punya atasan di kolom lama, jadi tidak ada jawaban
  lama untuk dibandingkan.
- **S-3** Jalur cadangan ke HC dipakai bila bagan tidak menunjuk atasan, akun atasannya belum aktif,
  atasannya adalah rekan tukar itu sendiri, atau kursinya dipegang akun organ yayasan. Alasannya disimpan di
  `approver_snapshot.fallbackReason` dan ditampilkan di layar HC. Akun atasan diperiksa lagi saat rekan
  menyetujui; bila sudah tidak aktif, pengajuan ke HC. Alasan itu tidak ditampilkan kepada pegawai.
  Pemberitahuannya hanya ke petugas HC tingkat organisasi, karena hanya mereka yang bisa memutus.
- **S-4** Tidak ada yang memutus tukar shiftnya sendiri, termasuk petugas HC yang menjadi pemohon atau
  rekan (`403 SHIFT_SWAP_OWN_DECISION`); petugas HC lain yang memutuskan.
- **S-5** Pengingat pagi (`approval.pending_digest`) belum memuat tukar shift; atasan menerima satu
  pemberitahuan dalam aplikasi saat gilirannya tiba.

## HC decision (jalur cadangan)

Setelah counterpart menerima dan tidak ada atasan yang bisa memutus:

```text
awaiting_hc
  -> approved
  -> rejected_by_hc
  -> cancelled
```

Keputusan HC membutuhkan permission:

```text
attendance.shift_swap.manage
```

Permission diberikan kepada role Human Capital yang sudah mempunyai domain attendance organization-wide. Backend tetap authoritative.

Sampai 24 Desember 2026 seluruh keputusan akhir berada di Human Capital. Keputusan atasan dan HC memakai
pemeriksaan yang sama; satu pengajuan disetujui oleh tepat satu dari keduanya.

## Snapshot rule

Saat submission, request menyimpan:

- requester employee;
- counterpart employee;
- work date;
- requester schedule template/version;
- counterpart schedule template/version;
- roster id yang menghasilkan schedule masing-masing bila ada;
- scheduled start/end masing-masing;
- note requester;
- atasan yang memutus dan cara ia ditetapkan.

Snapshot tidak mengikuti perubahan jadwal secara dinamis.

Pada persetujuan akhir, current schedule kedua pegawai diverifikasi ulang. Bila schedule version sekarang berbeda dari snapshot, approval fail-closed dengan stale-schedule conflict.

## Roster application

Approval tidak mengedit roster lama.

HCIS:

1. lock request;
2. lock week secara advisory;
3. pastikan tidak ada DRAFT roster pada week yang sama;
4. load latest published roster version;
5. create published roster version baru;
6. copy seluruh entries latest published bila ada;
7. set requester pada work date ke schedule version counterpart;
8. set counterpart pada work date ke schedule version requester;
9. simpan `published_roster_id` pada request;
10. commit request + roster + audit atomically;
11. recompute canonical result untuk kedua pegawai/date.

Jika draft roster manual sedang ada, approval berhenti dengan conflict. Sistem tidak boleh diam-diam menimpa draft HC.

## Conflict and concurrency

Request creation mengambil advisory lock per employee/date dalam urutan stabil.

Active statuses:

- `awaiting_counterpart`;
- `awaiting_supervisor`;
- `awaiting_hc`.

Satu employee/date tidak boleh berada di dua active shift-swap sekaligus.

Persetujuan akhir juga memvalidasi ulang:

- request masih `awaiting_supervisor` (atasan) atau `awaiting_hc` (HC);
- counterpart sudah accepted;
- earliest shift belum mulai;
- requester/counterpart schedule version masih sama dengan snapshot;
- tidak ada DRAFT roster week tersebut.

Double decision menghasilkan state conflict, bukan dua roster publication.

## Audit

Append-only events:

- `submitted`;
- `counterpart_accepted`;
- `counterpart_rejected`;
- `supervisor_approved`;
- `supervisor_rejected`;
- `hc_approved`;
- `hc_rejected`;
- `cancelled`.

Access audit juga mencatat submission, counterpart decision, keputusan atasan atau HC, dan published roster id.

Tidak ada event yang dihapus atau ditulis ulang.

## Employee UX

Route:

```text
/app/attendance/shift-swap
```

Employee dapat:

- memilih tanggal;
- melihat shift dirinya;
- melihat kandidat satu unit yang eligible beserta shift;
- mengajukan;
- melihat request keluar;
- melihat request masuk;
- accept/reject bila menjadi counterpart;
- cancel request sendiri yang masih aktif.

## Supervisor UX

Antrean Tukar Shift di `/app/approvals` (Persetujuan), bersama cuti dan antrean lain. Pengajuan yang batas
waktunya sudah lewat tidak ditampilkan karena tidak bisa diputus lagi.

## HC UX

Route:

```text
/admin/attendance/schedules/swaps
```

Sejak ATT-011-1 layar ini ada di Waktu & Kehadiran → Jadwal → Tukar shift; route lama `/admin/attendance/workforce/shift-swaps` dialihkan ke sana.

HC dapat:

- filter waiting/history;
- melihat requester, counterpart, work date, shift snapshot, note;
- approve/reject request `awaiting_hc`;
- melihat published roster version/id hasil approval.

## API

Employee:

- `GET /attendance/shift-swaps/candidates?workDate=YYYY-MM-DD`
- `GET /attendance/shift-swaps/me?status=...`
- `POST /attendance/shift-swaps`
- `POST /attendance/shift-swaps/:id/counterpart-decision`
- `POST /attendance/shift-swaps/:id/cancel`
- `GET /attendance/shift-swaps/approvals?page=...`
- `POST /attendance/shift-swaps/:id/supervisor-decision`

Admin:

- `GET /admin/attendance/shift-swaps?status=...`
- `POST /admin/attendance/shift-swaps/:id/decision`

## Non-goals

- cross-unit swap;
- different-date/day-off exchange;
- automatic expiry job;
- payroll mutation;
- attendance evidence mutation;
- face recognition;
- notification delivery adapter.

## Acceptance criteria

- ATT-008-A: requester hanya melihat kandidat active same-unit yang eligible.
- ATT-008-B: submission snapshot menyimpan immutable schedule version kedua pihak.
- ATT-008-C: counterpart yang tepat dapat accept/reject; pihak lain forbidden.
- ATT-008-D: requester dapat cancel hanya sebelum terminal state.
- ATT-008-E: hanya atasan yang tersimpan yang memutus `awaiting_supervisor`; HC memutus `awaiting_hc` saja, dengan `attendance.shift_swap.manage`.
- ATT-008-F: approval membuat published roster version baru tanpa mutasi roster historis.
- ATT-008-G: requester menerima counterpart schedule version dan counterpart menerima requester schedule version pada tanggal yang sama.
- ATT-008-H: active request conflict per employee/date fail-closed.
- ATT-008-I: stale schedule atau existing draft roster membuat approval conflict.
- ATT-008-J: approval recompute canonical attendance result kedua pegawai.
- ATT-008-K: employee/admin UI hanya menampilkan aksi yang valid untuk state/actor.
- ATT-008-L: audit/events append-only dan keputusan ganda tidak menghasilkan dua publication.
- ATT-008-M: migration, typecheck, lint, tests, build, dan staging compose PASS sebelum merge.
