# Sumber approval: dari kolom atasan lama ke bagan organisasi

Status: `DRAFT` (2026-12-03). Bagian dari ORG-004 D-R8 ([`dynamic-organization-structure.md`](dynamic-organization-structure.md)). Keputusan Kepala HCM yang mendasarinya: bagan organisasi SQ Suite yang terisi adalah **satu-satunya** sumber penetapan atasan langsung dan dasar rantai approval; kolom atasan manual bukan solusi permanen dan tidak boleh menjadi input kedua setelah sebuah alur pindah ke bagan; SK tidak menjadi prasyarat baru; akun pegawai sengaja belum diaktifkan, sehingga status akun `invited`/nonaktif bukan bukti bagan kosong.

Dokumen ini mencatat tiga hal: (1) setiap alur membaca penyetuju dari mana, (2) apa yang dihitung diagnosis kesiapan, dan (3) urutan transisi yang aman. Bagian (3) belum diimplementasikan.

## 1. Peta alur

Kunci rollout ada di `apps/api/src/modules/organization/workflow-keys.ts`. Mode per unit (`LEGACY`/`SHADOW`/`STRUCTURE`) dipilih `resolveRolloutSetting` dari `organization_rollout_settings` dengan scope yang memanjat (D-R2). **Pada 2026-12-03 tabel itu kosong di production, jadi semua alur berjalan `LEGACY`.** Pada `SHADOW` pengajuan tetap memakai kolom lama; hanya `STRUCTURE` yang memakai bagan.

| Kunci | Pemanggil runtime | `LEGACY`/`SHADOW` membaca | `STRUCTURE` meminta (D-R3) | Akun organ | Celah |
|---|---|---|---|---|---|
| `leave.annual`, `leave.employee_marriage`, `leave.child_marriage`, `leave.child_circumcision`, `leave.hajj` | `leave/employee-routes.ts`, `leave/planned-leave-routes.ts` | `employees.direct_manager_employee_id` **wajib** + `organizational_units.leave_approver_employee_id` **wajib** (dibuang bila pemohon sendiri, D-R6) | `LINE_AND_UNIT` | ya, butuh `leave.governance.approve` | — |
| `leave.unpaid` | `leave/employee-routes.ts` | penyetuju unit saja; pemohon sendiri → `UNIT_APPROVER_SELF` | `UNIT_ONLY` | ya | — |
| `LOAN` | `loans/routes.ts` | atasan + penyetuju unit | `UNIT_AND_APPROVAL_SEATS`: penyetuju unit lalu kursi tetap (LOAN-002), tidak memanjat, Pembina hanya di atas ambang | ya, butuh `loans.governance.approve` | `SHADOW` juga memakai kursi |
| `OVERTIME` | `attendance/overtime-approver.ts` | atasan saja | `LINE_AND_UNIT` — rung penyetuju unit harus layak walau tidak dipakai | tidak | G1, G2 |
| `PERF` | `performance/routes.ts` via `organization/line-manager.ts` | atasan saja; tidak ketemu → disimpan tanpa penilai untuk ditugaskan HC | `LINE_AND_UNIT` (sama) | tidak | G1 |
| `TRAINING` | `training/evaluation-routes.ts` via `line-manager.ts` | sama dengan `PERF` | `LINE_AND_UNIT` | tidak | G1 |
| `REIMBURSEMENT` | `reimbursements/routes.ts` | atasan + penyetuju unit, keduanya wajib | `LINE_AND_UNIT` | tidak | — |
| `TRIP` | `trips/routes.ts` (uang muka di `trip-advances/routes.ts` memakai snapshot rantai perjalanan) | atasan + penyetuju unit | `LINE_AND_UNIT` | tidak | — |
| `WORK_ARRANGEMENT` | `attendance/work-arrangement-routes.ts` | atasan + penyetuju unit | `LINE_AND_UNIT` | tidak | — |

Tidak satu pun alur lini meminta kapabilitas khusus dari **pegawai** penyetuju; yang diminta hanya akun pegawai yang aktif. Kapabilitas hanya diminta dari akun organ (ORG-013).

### Pembaca kolom lama tanpa kunci rollout

Bagian ini tidak ikut pindah walau sebuah unit sudah `STRUCTURE`:

| Pembaca | Membaca | Akibat bila unit sudah `STRUCTURE` |
|---|---|---|
| `attendance/workforce-routes.ts` `isOvertimeSupervisor` dan `/attendance/team-overtime/subordinates` | bawahan = `direct_manager_employee_id = saya` | daftar bawahan untuk perintah lembur tetap dari kolom lama (G2) |
| `leave/special-leave-routes.ts` | atasan lama untuk notifikasi cuti khusus | notifikasi ke orang yang bisa berbeda dari bagan (G3) |
| `leave/postponement-routes.ts` | konteks lama saat resolusi ulang penundaan | perlu dicek ulang sebelum `STRUCTURE` dinyalakan untuk cuti (G3) |
| `board/aggregates.ts` (metrik `without_direct_manager`) | kolom lama | angka Portal Organ menghitung kolom, bukan bagan (G3) |
| `employment/admin-routes.ts`, `leave/admin-routes.ts` | tampilan; Konfigurasi Cuti sudah membawa `approvalSource` per pegawai (D-R6) | hanya tampilan |
| `organization/seed-from-legacy.ts`, `employees/application/manager-assignment-chart.ts` | pembantu satu arah lama → bagan dan bagan → saran kolom | bukan pembaca approval |

### Celah yang tercatat

- **G1.** `OVERTIME`, `PERF`, dan `TRAINING` hanya memakai atasan langsung, tetapi pada `STRUCTURE` meminta `LINE_AND_UNIT`, jadi pengajuan ditolak bila penyetuju unit belum layak walaupun rung itu tidak dipakai. Belum diubah: mengubah requirement adalah keputusan perilaku runtime (lihat §4).
- **G2.** Daftar bawahan lembur membaca kolom lama di semua mode.
- **G3.** Notifikasi cuti khusus, penundaan cuti, dan metrik Portal Organ masih membaca kolom lama.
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

## 3. Urutan transisi (`DRAFT`, belum diimplementasikan)

1. **Selama `LEGACY`** kolom atasan manual tetap ditulis dan dibaca, tetapi diberi label sebagai data lama dengan daftar alur yang masih membacanya untuk pegawai itu.
2. **Pindah per alur dan per unit** lewat saklar rollout (D-R7), dimulai `SHADOW` lalu `STRUCTURE`, hanya setelah diagnosis alur itu menunjukkan `READY` untuk unit tersebut. Mode campuran per alur/unit adalah keadaan normal selama transisi.
3. **Begitu semua alur yang membaca kolom lama untuk seorang pegawai sudah `STRUCTURE`**, tulis manual ke kolom itu (`PATCH /admin/employees/:employeeId/manager`, `POST /admin/employees/manager-assignments/apply`, `PATCH /admin/leave/units/:unitId/approver`) ditolak `409` dengan kode yang menyebut alasannya, dan layarnya diganti tampilan atasan dari bagan. Pembaca tanpa kunci (G2, G3) dihitung sebagai "masih membaca kolom lama" sampai masing-masing dipindahkan.
4. **Pengajuan yang sudah berjalan tidak berubah**: rantai disnapshot saat submit (APR-001), jadi mengganti mode tidak mengubah penyetuju pengajuan lama.
5. **Jalan kembali**: mengakhiri baris rollout (D-R4) mengembalikan unit ke `LEGACY`; kolom lama tidak dihapus sampai alur terakhir stabil di `STRUCTURE`, sehingga kembali tidak memerlukan pengisian ulang.

Langkah 3 menyentuh izin dan audit, jadi wajib satu putaran review independen sebelum merge.

## 4. Keputusan yang masih milik HCM

| Pertanyaan | Default yang dipakai sementara (`DRAFT`) |
|---|---|
| Kapan akun atasan yang ditunjuk bagan diaktifkan | tidak ada yang diaktifkan; diagnosis hanya menghitung |
| Apakah `OVERTIME`/`PERF`/`TRAINING` pada `STRUCTURE` cukup atasan langsung (G1) | tidak diubah; tercatat sebagai celah |
| Pembaca tanpa kunci (G2, G3): ikut kunci `OVERTIME`/`leave.annual` atau tetap kolom lama | tetap kolom lama, dihitung menghalangi penghentian tulis manual |
| Unit pilot pertama untuk `SHADOW`/`STRUCTURE` | belum dipilih |
