# Sumber approval: dari kolom atasan lama ke bagan organisasi

Status: `DRAFT` (2026-12-03). Bagian dari ORG-004 D-R8 ([`dynamic-organization-structure.md`](dynamic-organization-structure.md)). Keputusan Kepala HCM yang mendasarinya: bagan organisasi SQ Suite yang terisi adalah **satu-satunya** sumber penetapan atasan langsung dan dasar rantai approval; kolom atasan manual bukan solusi permanen dan tidak boleh menjadi input kedua setelah sebuah alur pindah ke bagan; SK tidak menjadi prasyarat baru; akun pegawai sengaja belum diaktifkan, sehingga status akun `invited`/nonaktif bukan bukti bagan kosong.

Dokumen ini mencatat tiga hal: (1) setiap alur membaca penyetuju dari mana, (2) apa yang dihitung diagnosis kesiapan, dan (3) urutan transisi yang aman. Bagian (3) diimplementasikan di kode sebagai D-R9–D-R11 (2026-12-04, `DRAFT`); tidak ada yang berubah di production selama tabel rollout kosong.

## 1. Peta alur

Kunci rollout ada di `apps/api/src/modules/organization/workflow-keys.ts`. Mode per unit (`LEGACY`/`SHADOW`/`STRUCTURE`) dipilih `resolveRolloutSetting` dari `organization_rollout_settings` dengan scope yang memanjat (D-R2). **Pada 2026-12-03 tabel itu kosong di production, jadi semua alur berjalan `LEGACY`.** Pada `SHADOW` pengajuan tetap memakai kolom lama; hanya `STRUCTURE` yang memakai bagan.

| Kunci | Pemanggil runtime | `LEGACY`/`SHADOW` membaca | `STRUCTURE` meminta (D-R3) | Akun organ | Celah |
|---|---|---|---|---|---|
| `leave.annual`, `leave.employee_marriage`, `leave.child_marriage`, `leave.child_circumcision`, `leave.hajj` | `leave/employee-routes.ts`, `leave/planned-leave-routes.ts` | `employees.direct_manager_employee_id` **wajib** + `organizational_units.leave_approver_employee_id` **wajib** (dibuang bila pemohon sendiri, D-R6) | `LINE_AND_UNIT` | ya, butuh `leave.governance.approve` | — |
| `leave.unpaid` | `leave/employee-routes.ts` | penyetuju unit saja; pemohon sendiri → `UNIT_APPROVER_SELF` | `UNIT_ONLY` | ya | — |
| `LOAN` | `loans/routes.ts` | atasan + penyetuju unit | `UNIT_AND_APPROVAL_SEATS`: penyetuju unit lalu kursi tetap (LOAN-002), tidak memanjat, Pembina hanya di atas ambang | ya, butuh `loans.governance.approve` | `SHADOW` juga memakai kursi |
| `OVERTIME` | `attendance/overtime-approver.ts`; daftar bawahan dan perintah lembur di `attendance/workforce-routes.ts` (D-R10) | atasan saja | `LINE_ONLY` (D-R9) | tidak | — |
| `PERF` | `performance/routes.ts` via `organization/line-manager.ts` | atasan saja; tidak ketemu → disimpan tanpa penilai untuk ditugaskan HC | `LINE_ONLY` (D-R9) | tidak | — |
| `TRAINING` | `training/evaluation-routes.ts` via `line-manager.ts` | sama dengan `PERF` | `LINE_ONLY` (D-R9) | tidak | — |
| `REIMBURSEMENT` | `reimbursements/routes.ts` | atasan + penyetuju unit, keduanya wajib | `LINE_AND_UNIT` | tidak | — |
| `TRIP` | `trips/routes.ts` (uang muka di `trip-advances/routes.ts` memakai snapshot rantai perjalanan) | atasan + penyetuju unit | `LINE_AND_UNIT` | tidak | — |
| `WORK_ARRANGEMENT` | `attendance/work-arrangement-routes.ts` | atasan + penyetuju unit | `LINE_AND_UNIT` | tidak | — |

**ORG-016 (`DRAFT`):** pada `STRUCTURE`, keenam kunci `leave.*` juga membaca ikatan `ACADEMIC_SUPERVISOR` dari bagan dan menambah langkah atasan akademik sesudah atasan langsung (sebelum penyetuju unit). `LEGACY` tidak punya padanannya dan tidak berubah; `SHADOW` membandingkan garis administratif saja. Rinciannya di [`academic-supervisor-line.md`](academic-supervisor-line.md).

Tidak satu pun alur lini meminta kapabilitas khusus dari **pegawai** penyetuju; yang diminta hanya akun pegawai yang aktif. Kapabilitas hanya diminta dari akun organ (ORG-013).

### Pembaca kolom lama tanpa kunci rollout

D-R10 (`DRAFT`, 2026-12-04) memasangkan setiap pembaca ini pada satu kunci yang sudah ada, lewat `organization/structure-line.ts`. Pegawai yang mode kunci itu `STRUCTURE` dibaca dari bagan dengan resolver dan validator runtime (rantai `LINE_ONLY`, termasuk pintas tata kelola); pegawai `LEGACY`/`SHADOW` tetap dari kolom lama. Tanpa baris `STRUCTURE` untuk kunci itu tidak ada resolusi bagan sama sekali.

| Pembaca | Dipasangkan pada | `LEGACY`/`SHADOW` | `STRUCTURE` |
|---|---|---|---|
| `attendance/workforce-routes.ts` `isOvertimeSupervisor`, `/attendance/team-overtime/subordinates`, perintah lembur | `OVERTIME` | kolom lama | bawahan menurut bagan; atasan lama tidak lagi melihat pegawai itu sebagai bawahan. Pengajuan yang sudah dirutekan ke atasan lama tetap dapat ia putus (snapshot-on-submit) |
| `leave/special-leave-routes.ts` notifikasi atasan cuti khusus | `leave.annual` (`DRAFT`) | kolom lama | atasan menurut bagan; peristiwa `submitted` mencatat `lineNotification.source`. Bagan tidak menunjuk siapa pun → tidak ada penerima, tanpa jatuh ke kolom lama |
| `leave/postponement-routes.ts` | — | bukan celah: penggantian memakai `insertAnnualRequest`/`buildAnnualPreview` → `resolveLeaveAuthorities` yang sudah sadar rollout | sama |
| `board/aggregates.ts` metrik atasan langsung | `leave.annual` (`DRAFT`) | kolom lama | dihitung dari bagan untuk pegawai `STRUCTURE` |
| `employment/admin-routes.ts`, `leave/admin-routes.ts` | tampilan; Konfigurasi Cuti sudah membawa `approvalSource` per pegawai (D-R6) | hanya tampilan |
| `organization/seed-from-legacy.ts`, `employees/application/manager-assignment-chart.ts` | pembantu satu arah lama → bagan dan bagan → saran kolom | bukan pembaca approval |

### Celah yang tercatat

- **G1 — ditutup oleh D-R9.** `OVERTIME`, `PERF`, dan `TRAINING` hanya memakai rung atasan langsung (atau penyetuju tata kelola); rung penyetuju unit dari `LINE_AND_UNIT` tidak pernah dibaca pemanggilnya, tetapi tetap divalidasi sehingga pengajuan ditolak bila kursi unit kosong, dan `SHADOW` mencatat selisih jumlah otoritas. Requirement baru `LINE_ONLY` menghapus validasi yang tidak dipakai itu. Tidak ada tahap persetujuan yang bertambah atau berkurang; perbandingan `SHADOW` untuk tiga alur ini juga tidak lagi menimbang kolom penyetuju unit.
- **G2 — ditutup oleh D-R10** (dipasangkan pada `OVERTIME`).
- **G3 — ditutup oleh D-R10** (notifikasi cuti khusus dan metrik pada `leave.annual`, `DRAFT`); penundaan cuti ternyata bukan celah.
- **G4.** Kursi akun organ yang belum layak masih memanjat sesuai kebijakan kekosongan (ORG-013-1), berbeda dari kursi pegawai (D-R5). Diagnosis menampilkannya sebagai "melewati kursi berpejabat", bukan menyembunyikannya.

## 2. Diagnosis kesiapan (D-R8, diimplementasikan)

`GET /admin/organization/approval-readiness` (izin `organization.manage`, baca saja, `Cache-Control: no-store`, paginasi ENG-LIST-001) menjalankan resolver ORG-004 yang sama dengan runtime untuk setiap pegawai aktif dan satu kunci alur, pada tanggal berlaku tertentu. Untuk setiap langkah rantai ia mengembalikan **calon dari bagan** (nama, jabatan, unit, jenis penjabat termasuk Plt, tanggal berlaku) terpisah dari **status akun calon**, terpisah dari **mode sumber approval** unit itu, dan terpisah dari **apakah kolom lama cukup** untuk alur itu.

Kategori per langkah:

| Kategori | Arti | Yang memperbaiki |
|---|---|---|
| `NO_PLACEMENT` | pegawai tidak punya unit/penempatan di bagan terbit | penempatan di bagan |
| `CHAIN_NOT_MAPPED` | aturan bertentangan (keanggotaan ganda, ikatan ganda, siklus), kursi persetujuan kasbon belum dipetakan, atau penyetuju unit adalah pemohon pada `UNIT_ONLY` | pemetaan/perbaikan bagan |
| `SEAT_EMPTY` | kursi atau ikatan pemimpin/penyetuju kosong dan kebijakan kekosongan tidak menolong | isi kursi, tunjuk Plt, atau lengkapi ikatan |
| `CANDIDATE_ACCOUNT_NOT_ACTIVE` | bagan menunjuk orang, tetapi akun HCIS-nya belum aktif (`invited`, nonaktif, atau belum ada) | aktivasi akun — **bagan tidak perlu diubah** |
| `CANDIDATE_CAPABILITY_MISSING` | bagan menunjuk akun yang aktif tetapi belum memegang izin yang diminta (akun organ) | peran akun |
| `READY` | rantai dari bagan lengkap | — |

Pembeda `CHAIN_NOT_MAPPED` dan `SEAT_EMPTY` untuk `AUTHORITY_NOT_CONFIGURED` dibaca dari `details.configuration` (`CONFLICT` untuk konfigurasi ganda/tak terbedakan, `MISSING` untuk yang kosong), yang dipasang resolver pada setiap lemparannya; kalimat pesan tidak dibaca. Lemparan tanpa tanda dihitung `CHAIN_NOT_MAPPED`, dan sebuah uji memastikan tidak ada lemparan di resolver yang lupa tanda itu.

Hitungan disajikan dua kali dan tidak pernah dijumlahkan silang:

- **`byPrimaryCategory`** — setiap pegawai dihitung sekali menurut masalah paling dasar (urutan di atas); jumlahnya sama dengan pegawai aktif.
- **`withAnyRungInCategory`** — pegawai yang punya setidaknya satu langkah dalam kategori itu; tumpang tindih.
- `candidatesAwaitingAccount` — jumlah **orang** berbeda yang ditunjuk bagan tetapi akunnya belum aktif.
- `byMode`, `readyUnderCurrentSource`, `legacyBlockers` — keadaan sumber yang berlaku hari ini.

Tab Kesiapan ringkasan bagan juga dipisah: `unresolvedManager` kini hanya pegawai yang atasannya **belum ditunjuk bagan**; pegawai yang atasannya ditunjuk tetapi belum bisa menyetujui dihitung terpisah di `managerCandidateNotReady` (`accountNotActive`, `capabilityMissing`) dan dapat disaring dengan `issue=CANDIDATE_NOT_READY`. Label tunggal "atasan belum bisa ditentukan" tidak dipakai lagi di daftar itu.

## 3. Urutan transisi (`DRAFT`, diimplementasikan di kode 2026-12-04)

1. **Selama `LEGACY`** kolom atasan manual tetap ditulis dan dibaca. Detail pegawai (`managerSource.legacyReadBy`) dan Konfigurasi Cuti (`legacyManagerReadBy`, `approverReadBy`) menyebut alur yang masih membacanya; pada mode campuran layar detail pegawai menyebut atasan Cuti Tahunan menurut bagan di samping data lama.
2. **Pindah per alur dan per unit** lewat saklar rollout (D-R7), dimulai `SHADOW` lalu `STRUCTURE`, hanya setelah diagnosis alur itu menunjukkan `READY` untuk unit tersebut. Mode campuran per alur/unit adalah keadaan normal selama transisi.
3. **Begitu semua alur yang membaca kolom lama untuk seorang pegawai sudah `STRUCTURE`** (D-R11, `organization/legacy-manager-guard.ts`), tulis manual ke kolom itu ditolak:
   - `PATCH /admin/employees/:employeeId/manager` dan baris berkas `POST /admin/employees/manager-assignments/{preview,apply}` → `LEGACY_MANAGER_SUPERSEDED` (`409` pada jalur satuan; baris `refused` pada berkas, sehingga penerapan menolak berkas seperti penolakan baris lain). Pada berkas, baris yang hanya mengulang nilai yang tersimpan dilaporkan `unchanged`, bukan `refused`, karena penerapan berkas tidak menulis atau mengaudit baris `unchanged`; dengan begitu unggah ulang seluruh daftar tetap bisa diterapkan (review #438). Jalur satuan tetap menolak, karena ia menulis dan mengaudit nilai yang sama sekalipun;
   - `PATCH /admin/leave/units/:unitId/approver` → `409 LEGACY_UNIT_APPROVER_SUPERSEDED`, hanya bila unit itu punya pegawai aktif yang dikelola HCIS dan tidak satu pun dari mereka masih membaca kolom penyetuju unit. Unit tanpa pegawai aktif tidak dijaga.

   "Alur yang membaca" diturunkan dari `WORKFLOW_APPROVAL_PROFILES` (kolom atasan: semua kecuali `leave.unpaid` — termasuk `LOAN`, karena `LEGACY` menambahkan atasan langsung pada rantai kasbon; kolom penyetuju unit: alur yang memakainya), sehingga alur baru otomatis ikut menahan penjagaan. Pembaca tanpa kunci sudah termasuk lewat pemasangan D-R10. Mengosongkan juga ditolak: kolom lama adalah jalur kembali. Tanggal penilaian: hari ini (Asia/Jakarta). Layar detail pegawai menyembunyikan form ubah atasan dan menampilkan "Dari bagan organisasi: …"; Konfigurasi Cuti menampilkan penyetuju unit yang tergantikan sebagai teks, bukan pilihan. Audit `employee.manager.updated` dan `leave.unit_approver.changed` tetap ditulis pada setiap penulisan yang diizinkan; penolakan tidak menulis apa pun.
4. **Pengajuan yang sudah berjalan tidak berubah**: rantai disnapshot saat submit (APR-001), jadi mengganti mode tidak mengubah penyetuju pengajuan lama.
5. **Jalan kembali**: mengakhiri baris rollout (D-R4) mengembalikan unit ke `LEGACY`; kolom lama tidak dihapus atau dikosongkan, sehingga kembali tidak memerlukan pengisian ulang dan penjagaan langkah 3 otomatis terangkat (diuji di `org004-legacy-manager-guard.postgres.test.ts`).

Langkah 3 menyentuh izin dan audit, jadi wajib satu putaran review independen sebelum merge.

**Batas yang diketahui (`DRAFT`, review #438), berlaku baru setelah ada baris `STRUCTURE`:**

- *Tanggal penilaian.* Penjagaan langkah 3 menilai hari ini, sedangkan sebagian pembaca me-resolve pada tanggal lain: Lembur pada tanggal kerja (sampai 7 hari ke belakang) dan Penilaian Kinerja pada `min(hari ini, akhir periode siklus)`. Pada hari-hari pertama sesudah sebuah alur pindah ke `STRUCTURE`, atau bila baris `STRUCTURE` punya `effective_to` di masa depan, pembaca itu dapat masih membaca kolom lama yang sudah dikunci. Akibatnya bukan persetujuan tanpa penyetuju — Lembur menolak dan Penilaian Kinerja menyerahkan penilai ke HC — melainkan nilai lama yang tidak bisa dikoreksi sampai baris rollout diakhiri (langkah 5). Sebelum pilot: perluas penilaian ke `hari ini − 7` dan akhir periode siklus PERF yang masih terbuka, dan biarkan penulisan terbuka selama ada baris `STRUCTURE` dengan `effective_to` terisi.
- *Biaya pada `STRUCTURE`.* Daftar bawahan Lembur dan metrik Portal Organ me-resolve setiap pegawai aktif per permintaan (`structure-line.ts` `lineReportsOf`, `board/aggregates.ts`). Tidak berpengaruh selama `LEGACY`; sebelum pilot, persempit kandidat ke pegawai di bawah jabatan sang atasan atau cache per snapshot.

## 4. Keputusan yang masih milik HCM

| Pertanyaan | Default yang dipakai sementara (`DRAFT`) |
|---|---|
| Kapan akun atasan yang ditunjuk bagan diaktifkan | tidak ada yang diaktifkan; diagnosis hanya menghitung |
| Notifikasi atasan cuti khusus dan metrik atasan Portal Organ mengikuti kunci `leave.annual`, atau butuh kunci sendiri | ikut `leave.annual` (D-R10) |
| Saat bagan belum menunjuk atasan pada `STRUCTURE`, notifikasi cuti khusus dikirim ke siapa | tidak ada penerima; tidak jatuh ke kolom lama |
| Penjagaan D-R11 juga melarang **mengosongkan** kolom lama | ya, dilarang (kolom adalah jalur kembali) |
| Kursi akun organ yang belum layak tetap memanjat (G4) | tidak diubah; menunggu jawaban Kepala HCM |
| Unit pilot pertama untuk `SHADOW`/`STRUCTURE` | belum dipilih |

`OVERTIME`/`PERF`/`TRAINING` cukup atasan langsung (G1) tidak lagi menjadi pertanyaan: pemanggilnya memang tidak pernah membaca rung penyetuju unit, jadi D-R9 hanya menghapus validasi yang tidak dipakai.
