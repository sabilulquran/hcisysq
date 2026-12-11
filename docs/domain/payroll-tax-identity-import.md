# Pemuatan Massal Identitas Pajak (PAY-005 / PAY-003 §7.4)

**Status:** ACCEPTED untuk implementasi (butir bertanda `DRAFT` adalah default keputusan agent, menunggu konfirmasi process owner)
**Specification:** PAY-005-TAXID
**Induk:** PAY-003 v1 `docs/domain/payroll-calculation-v1.md` §7.4 dan §8, PAY-005 `docs/domain/payroll-readiness.md`
**Related:** PAY-003-MIG `docs/domain/payroll-initial-data-load.md`
**Evidence:** `apps/api/src/modules/payroll/tax-identity.ts`, `apps/api/src/modules/payroll/tax-identity-import.ts`, `apps/api/src/modules/payroll/pph21-annual-routes.ts`

Pemeriksaan kesiapan data payroll (PAY-005) memberi peringatan `TAX_IDENTITY_MISSING` untuk setiap pegawai aktif yang NIK-nya belum tercatat: bukti potong 1721-A1 dan rekap e-Bupot membutuhkannya. Mengisi satu per satu lewat layar pegawai tidak sepadan untuk pemuatan pertama satu roster penuh, sehingga dokumen ini mengatur pemuatan massal lewat CLI.

Dokumen ini **tidak** memuat NIK, NPWP, atau nama pegawai mana pun. Nilai hanya ada di berkas masukan yang disiapkan di luar repository dan dihapus setelah dipakai.

## 1. Cakupan

Termasuk: pengisian kolom `nik_sealed`/`nik_last4` dan `npwp_sealed`/`npwp_last4` pada `payroll_tax_identities` untuk pegawai berstatus `active`.

Di luar cakupan: mengubah status pegawai, mengisi tanggal berhenti, membuat profil kompensasi, dan mengoreksi status PTKP. Semua itu milik HC lewat layarnya masing-masing.

## 2. Jalur resmi, satu penulis

Penulisan identitas pajak hanya punya satu implementasi: fungsi penyegelan di `tax-identity.ts`. Dua pemanggil memakainya:

| Pemanggil | Untuk |
|---|---|
| `PUT /payroll/employees/:employeeId/tax-identity` | Satu pegawai, dari layar HC. |
| `payroll:tax-identity-import` (CLI) | Satu roster, pemuatan pertama atau koreksi massal. |

Keduanya menjalankan aturan yang sama: validasi bentuk nomor (`taxNumberProblem`), normalisasi titik dan strip (`normalizeTaxNumber`), penyegelan AES-256-GCM yang terikat ke `employee_id` dan nama kolomnya (`sealTaxIdentity`), penandaan perubahan atas data sendiri, dan audit event `payroll.tax_identity.updated`. **Menulis `nik_sealed` dengan SQL mentah tidak pernah sah**: nilainya tidak tersegel, tidak terikat ke pegawainya, dan tidak teraudit.

## 3. Aktor, permission, dan prasyarat

| Aktor | Peran |
|---|---|
| Operator (dijalankan agent/owner di server) | Menyiapkan berkas masukan di luar repository, menjalankan dry-run, lalu `--apply`, lalu menghapus berkasnya. |
| Akun pelaku (`--actor-account`) | Akun HCIS yang tercatat pada kolom `updated_by_account_id` dan pada setiap audit event. Wajib. |

Akun pelaku harus aktif dan memegang `payroll.profiles.manage`, permission yang sama dengan route.

**Data sendiri: dicatat, bukan ditolak** (keputusan owner 11 Desember 2026, asumsi `DRAFT`). Baris yang menunjuk pegawai milik akun pelaku diberi peringatan `SELF_EDIT`, dimuat seperti baris lain, dan audit event-nya membawa `self_edit: true`. Sebelumnya baris itu ditolak. Alasan perubahannya: NIK hanya menamai orangnya ke kantor pajak dan tidak mengubah angka apa pun, sementara satu-satunya akun pemegang `payroll.profiles.manage` jadi tidak bisa mencatat NIK-nya sendiri dan tidak ada orang lain yang bisa — penjagaan yang menghalangi pekerjaan tanpa melindungi uangnya. Profil kompensasi menyusul dengan perlakuan yang sama pada hari yang sama, atas keputusan owner. Yang **tetap menolak** adalah pencatatan input periode untuk diri sendiri (`PAYROLL_OWN_RECORD` di `routes.ts` dan penyaringan di `attendance-inputs.ts`): input masuk ke satu run dan langsung menggerakkan uang, sedangkan profil bertanggal, tersimpan di riwayat, dan perubahannya terlihat di audit event.

`AUTH_ENCRYPTION_KEY` wajib ada di environment: tanpa kunci itu nomor tidak dapat disegel dan CLI berhenti sebelum menyentuh basis data.

## 4. Berkas masukan

```json
{
  "source": "Spreadsheet Payroll 2025/2026 tab PPh21 (November 2026)",
  "rows": [
    { "rowId": "NIK-001", "employeeId": "<uuid pegawai>", "nik": "3209...", "npwp": "01.234..." }
  ]
}
```

- `source` masuk ke audit event sebagai asal nomor. Isinya nama sumber, bukan nilai.
- `employeeId` adalah UUID `employees.id`. Pencocokan nama dilakukan operator **sebelum** berkas dibuat, bukan oleh CLI: CLI tidak menebak orang.
- `nik` dan `npwp` boleh ditulis dengan titik atau strip. Tidak dikirim = kolom dibiarkan; `null` atau string kosong = kolom dikosongkan.

## 5. Rencana, penolakan, dan peringatan

Dry-run adalah default dan berjalan dalam transaksi `READ ONLY`. `--apply` adalah satu transaksi: seluruh baris masuk, atau tidak satu pun.

| Kode galat | Arti |
|---|---|
| `INVALID` | Baris tidak sesuai bentuk (mis. `employeeId` bukan UUID, atau tidak ada NIK maupun NPWP). |
| `DUPLICATE_ROW` | Dua baris menunjuk pegawai yang sama. |
| `EMPLOYEE_NOT_FOUND` | Tidak ada pegawai dengan UUID itu. |
| `EMPLOYEE_REMOVED` | Pegawai sudah dihapus lunak (`removed_at` terisi). Barisnya ditolak walaupun `status`-nya masih `active`: pegawai itu di luar populasi payroll, jadi menyegel NIK-nya tidak akan pernah menghapus temuan kesiapan. |
| `EMPLOYEE_NOT_ACTIVE` | Pegawai tidak berstatus `active`. Pemuatan ini hanya untuk pegawai aktif. |
| `INVALID_NIK` | Bukan 16 digit angka. |
| `INVALID_NPWP` | Bukan 15 atau 16 digit angka. |
| `VALUE_SHARED` | Satu nomor yang sama muncul pada dua pegawai berbeda dalam satu berkas. Pemeriksaan ini **hanya berlaku di dalam satu berkas**: nomor yang sudah tersegel di basis data tidak ikut dibandingkan, karena nilai tersegel tidak dapat dicari (AAD-nya mengikat ke pegawai dan kolomnya). Dua pemuatan terpisah karena itu masih bisa memasang nomor yang sama pada dua orang. |

| Kode peringatan | Arti |
|---|---|
| `ALREADY_SET` | Kolomnya sudah terisi. Tanpa `--overwrite` baris itu dilewati: empat digit terakhir tidak membuktikan nomornya sama, jadi koreksi diserahkan ke HC. |
| `CLEARS_VALUE` | Baris mengosongkan kolom. |
| `SELF_EDIT` | Barisnya menunjuk pegawai milik akun pelaku. Dimuat seperti baris lain; audit event-nya membawa `self_edit: true`. |

Galat pada satu baris menolak seluruh `--apply`; peringatan tidak.

### 5.1 Kerahasiaan laporan (`DRAFT`)

Laporan CLI boleh dicetak, disalin ke catatan rilis, dan dilampirkan ke PR apa adanya, karena isinya hanya `rowId`, `employeeId`, kode hasil, dan **empat digit terakhir** sebuah nomor. Tidak ada NIK, NPWP, atau nama di dalamnya, juga tidak di dalam pesan galat. Galat basis data dicetak sebagai kode SQLSTATE saja, karena `detail`-nya dapat mengutip satu baris utuh.

## 6. Cara menjalankan

```
npm --workspace @hcis/api run payroll:tax-identity-import -- \
  --file /path/nik.json --actor-account <uuid>            # dry-run
npm --workspace @hcis/api run payroll:tax-identity-import -- \
  --file /path/nik.json --actor-account <uuid> --apply    # menulis
```

Tambahkan `--overwrite` hanya untuk koreksi yang memang diminta HC.

Pemakaian di production mengikuti gate teknis `docs/development/mi8vps-hcis-release.md`: backup basis data sebelum menulis, dry-run bersih dulu, lalu `--apply`, lalu periksa ulang layar Kesiapan Data Payroll. Berkas masukan tidak pernah disimpan di repository dan dihapus dari server setelah run.

## 7. Setelah pemuatan

Peringatan `TAX_IDENTITY_MISSING` hilang untuk pegawai yang NIK-nya terisi. Pegawai yang namanya tidak cocok persis dengan sumber tidak ikut dimuat: daftar usulan pasangannya diserahkan ke owner, dan baru dimuat setelah dikonfirmasi. Menebak pasangan nama tidak pernah sah — satu NIK pada orang yang salah lebih mahal daripada satu peringatan yang tersisa.
