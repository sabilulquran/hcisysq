# Verifikasi rilis production — `hcis-776177f0-20261222`

Spesifikasi: ORGAN-ACC-001. PR [#515](https://github.com/sabilulquran/hcisysq/pull/515), merge `776177f0`.
Jalur: OPS-MI8-REL-001. Tanggal: 22 Desember 2026.

## Isi rilis

Formulir "Siapkan akun Organ Yayasan" di Admin Akses dicabut; rutenya menjawab `410
BOARD_ACCOUNT_FORM_WITHDRAWN`. Penggantinya untuk account HCIS orang Organ Yayasan non-pegawai
adalah `map-oidc-identity --create-board-account`, yang melahirkan baris sudah tertaut dan aktif.

## Gate

| Gate | Hasil |
|---|---|
| CI PR #515 | pass 6m31s |
| API vitest (CI) | 4051 lulus / 329 berkas |
| web vitest (CI) | 1076 lulus / 135 berkas |
| `org010-board-governance.postgres.test.ts` | **41 uji** terhadap PostgreSQL sungguhan (sebelumnya 39) |
| Review independen | **dua putaran**, keduanya menemukan cacat nyata; lihat komentar PR |

## Rilis

- Bundle sha256 `f4202cdeda983ce06b8b3b7fa29a4689386f90235fbe987704fef5184361fc62`, 176 migration.
- Dry-run: `preflight OK`, target `origin/main`, `release_lock=free`, **pending migrations: none**.
- `candidate_gate=PASS` (7 pemeriksaan kandidat).
- Cutover 13:48:35 WIB = **06:48 UTC**, jauh dari jam 19 UTC (jam backup, OPS-MI8-BAK-001).
- `running_release=hcis-776177f0-20261222 after ~20s`; **11 pemeriksaan verify PASS**; tanpa rollback;
  `release_lock=released`.

## Bukti dari server

- `readlink /srv/hcis/current` → `releases/hcis-776177f0-20261222`.
- `apps/api/dist/.../admin-account-activation-routes.js` memuat `BOARD_ACCOUNT_FORM_WITHDRAWN`.
- `apps/api/dist/.../oidc-identity-mapping.js` memuat `createBoardAccount`.
- **Terbukti disajikan, bukan sekadar terpasang:** `https://hcis.sabilulquran.or.id/` menunjuk
  `assets/index-C6pqEVIs.js`, dan berkas itu diambil lewat URL publik memuat teks "Belum punya
  Akun SQ". `/login` → 200, `/api/health` → 200.

## Perubahan data production yang menyertainya

Baris `accounts` FOUNDATION_BOARD peninggalan formulir lama:

| baris | keadaan | tindakan |
|---|---|---|
| `kepegawa…` (`74adf2c5…`) | `invited`, tanpa identitas, **nol rujukan** | **dihapus** setelah dry-run ber-`ROLLBACK` dan cadangan `row_to_json` di `~/backups/organ-acc-001/` (0600) |
| `humancap…` (`f6aa9556…`) | `invited`, tanpa identitas, **6 `organization_incumbencies` + 1 token** | **tidak dihapus** — ditautkan nanti lewat `map-oidc-identity` |
| `yayasans…` (`e7be2a33…`) | `active`, tanpa identitas, 2 sesi lama | tidak disentuh |
| `samijaya…` | `active`, tertaut | tidak disentuh |

Rollback penghapusan: `INSERT` kembali dari JSON cadangan. Catatan auditnya tetap ada, karena
`access_audit_events.entity_id` bukan kolom FK.

Dry-run itulah yang menangkap bahwa baris `humancap…` bukan baris mati — rencana semula akan
menghapusnya.

## Yang belum diuji

Pembuatan anggota Organ ujung-ke-ujung lewat UI SQ Hub. Rutenya menuntut sesi admin manusia, dan
agent tidak pernah mengetik kata sandi. Yang dibuktikan sebagai gantinya: ketiga alamat tidak ada
di antara 434 pengguna Keycloak production, dan jalur SQ Hub tidak membaca tabel `accounts` HCIS.
