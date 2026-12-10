# Garis atasan akademik (ORG-016)

Status: `DRAFT` (2026-12-10). Diimplementasikan; berlaku hanya di unit yang alur cutinya `STRUCTURE`. Production masih `LEGACY` di mana-mana (tabel rollout kosong), jadi tidak ada rantai yang berubah sampai ada baris rollout.

Guru dan tenaga pendidik punya dua atasan: atasan administratif (kepala unit, lewat `LEADER`/`SUPERVISORY_PARENT`) dan atasan akademik (koordinator kurikulum, kepala bidang akademik, dan sejenisnya). ORG-016 mencatat atasan akademik di bagan ORG-004 dan menjadikannya satu langkah persetujuan cuti.

## 1. Model

Tidak ada tabel baru. Atasan akademik adalah satu ikatan `organization_authority_bindings` berjenis `ACADEMIC_SUPERVISOR` (migration `0193`), mengikuti model jabatan yang sudah ada:

| Subjek | Arti |
|---|---|
| `NODE` | Atasan akademik semua anggota unit itu dan unit di bawahnya yang tidak punya ikatan sendiri |
| `POSITION` | Atasan akademik pemegang satu jabatan, mengalahkan ikatan unit |

Target selalu jabatan, bukan orang. Ikatan punya `effective_from`/`effective_to` dan `vacancy_policy` seperti ikatan lain, tinggal di change set, ikut validasi, publikasi, jurnal, deteksi siklus jabatan, dan penjaga tumpang-tindih per jenis ikatan. Audit memakai event yang sudah ada (`organization.authority_binding.created`/`ended`).

## 2. Resolusi

`OrganizationAuthorityResolver.resolveAcademicSupervisor` (dipakai juga di dalam `resolveLineAuthorities`):

1. Ikatan `POSITION` pada jabatan yang dipegang pemohon pada tanggal itu. Lebih dari satu → `AUTHORITY_NOT_CONFIGURED` (`CONFLICT`).
2. Bila tidak ada: ikatan `NODE` dari unit keanggotaan utama pemohon, memanjat ke unit induk sampai ketemu.
3. Tidak ada ikatan sama sekali → tidak ada langkah akademik (`bound: false`). Ini keadaan normal.
4. Jabatan target diselesaikan dengan aturan kekosongan yang sama dengan rung lain (Plt, `CLIMB_TO_PARENT`, `BLOCK`, kelayakan akun).
5. Langkah dibuang bila pemohon sendiri yang ditunjuk (`SELF`), atau bila kursi akademik ada di bawah jabatan pemohon pada ikatan unit (`SUBORDINATE`, A-4).

Urutan rantai cuti: atasan langsung → atasan akademik → penyetuju unit. Orang yang sama pada dua rung digabung menjadi satu langkah dengan dua sumber. Langkah akademik **selalu sebelum** langkah yang membawa `UNIT_APPROVER`: bila kepala unit adalah atasan langsung sekaligus penyetuju unit (bentuk sekolah yang paling umum), rantainya atasan akademik → kepala (atasan langsung + penyetuju unit), sehingga bawahan kepala tidak pernah memberi keputusan terakhir. Cuti Tanpa Gaji (`UNIT_ONLY`) mendapat atasan akademik → penyetuju unit. Sumber langkah tersimpan sebagai `ACADEMIC_SUPERVISOR` di `leave_request_approval_steps.sources` (kolom `text[]` tanpa CHECK, jadi tidak perlu migration).

Pemberitahuan oversight sesudah final dicari di atas penyetuju terakhir garis administratif. Bila langkah terakhir hanya akademik (misalnya penyetuju unit dibuang karena dia pemohon), yang dipakai tetap penyetuju administratif terakhir, sama dengan pratinjau desainer.

## 3. Layar

- **Desainer bagan** (izin `organization.manage`; terbit tetap butuh `approvals.policy.manage`): tombol unit **Atasan akademik** (pilih jabatan atau "Tidak ada atasan akademik sendiri", perintah `SET_UNIT_ACADEMIC_SUPERVISOR`), dan pilihan jabatan "Atasan akademik pejabat ini adalah..." di Pengaturan lanjutan. Dialog unit menyebut atasan akademik yang berlaku sekarang, termasuk yang diwarisi dari unit di atasnya, dan menjelaskan bahwa "Tidak ada" tidak menghentikan warisan itu.
- **Diagnosis kesiapan** (D-R8): rung "Atasan akademik" muncul hanya untuk pegawai yang punya ikatan, dengan kategori yang sama seperti rung lain.
- **Antrean persetujuan**: label sumber "Atasan akademik".

## 4. Asumsi `DRAFT`

| # | Keputusan yang belum ada di dokumen | Default yang dipakai |
|---|---|---|
| A-1 | Alur mana yang memakai garis akademik | Keenam kunci cuti (`leave.annual`, nikah, nikah anak, khitan anak, haji, `leave.unpaid`). Lembur, kinerja, pelatihan, perjalanan, reimbursement, kasbon, dan pengaturan kerja tidak (`ORGANIZATION_WORKFLOW_ACADEMIC_LINE`) |
| A-2 | Sumber atasan akademik | Hanya bagan, hanya pada `STRUCTURE`. `LEGACY` tidak berubah dan tidak ada kolom manual baru, sesuai keputusan Kepala HCM bahwa bagan adalah satu-satunya sumber (`approval-source-transition.md`) |
| A-3 | Ikatan jabatan vs unit | Ikatan jabatan menang; ikatan unit diwarisi unit di bawahnya |
| A-4 | Kursi akademik melapor ke pemohon (misalnya kepala unit) | Langkah dibuang untuk ikatan unit; ikatan jabatan tetap dipakai apa adanya |
| A-5 | `SHADOW` | Membandingkan garis administratif saja; langkah akademik tidak dihitung sebagai selisih |
| A-6 | Kursi akademik kosong | Ikut `vacancy_policy` ikatan: `BLOCK` menahan pengajuan seperti rung lain; pemanjatan yang berakhir di pemohon sendiri membuang langkah |
| A-7 | Mengecualikan sub-unit (misalnya Tata Usaha) dari atasan akademik unit induk | Tidak ada ikatan "tidak ada". Pasang atasan akademik pada unit-unit akademik saja, bukan pada unit induknya. Dialog unit menjelaskan ini saat unit mewarisi |

**Batas yang diketahui (`DRAFT`, review #461):**

- Tampilan organisasi per pegawai (read model) belum menampilkan langkah akademik; yang menampilkannya diagnosis kesiapan. Sebelum unit pertama memakai garis akademik pada `STRUCTURE`, periksa pegawainya di diagnosis kesiapan.
- Pegawai yang memegang dua jabatan (definitif dan Plt) yang masing-masing punya ikatan akademik sendiri ditolak sebagai `CONFLICT`; belum ada pemilihan jabatan utama seperti pada atasan langsung. Ikatan `GOVERNANCE_APPROVER` berperilaku sama.

## 5. Rilis dan rollback

- Migration `0193_organization_academic_supervisor.sql` hanya memperluas CHECK `binding_type`; tidak membuat baris. Blok Down ada di file.
- Kode lama mengabaikan jenis ikatan yang tidak dikenalnya, jadi rollback aplikasi aman selama ikatan akademik belum dipakai di unit `STRUCTURE`. Menghapus ikatan dari change set terbit mengubah sejarah bagan: ambil backup dulu.
- Pengajuan yang sudah berjalan tidak berubah: rantai disnapshot saat submit (APR-001).

## 6. Bukti

- `apps/api/test/organization-academic-line.test.ts`: resolusi (unit, warisan, jabatan menang, gabung, tanggal berlaku, `SELF`/`SUBORDINATE`, konflik, `BLOCK`), mode `LEGACY`/`SHADOW`/`STRUCTURE`, snapshot rantai cuti, dan perintah desainer.
- `apps/api/test/org004-structure-leave-flow.postgres.test.ts` kasus ORG-016: migration menerima jenis baru, pengajuan guru melewati tiga langkah lewat route sungguhan sampai `approved`, koordinator dan pegawai di luar unit tidak mendapat langkah akademik.
- `apps/api/test/org004-approval-readiness.test.ts`: rung akademik pada diagnosis kesiapan.
