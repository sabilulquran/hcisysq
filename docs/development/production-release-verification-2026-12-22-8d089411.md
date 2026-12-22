# Verifikasi rilis production — `hcis-8d089411-20261222`

OPS-MI8-REL-001. Isi: **AUTH-MON-001**, izin baca sendiri untuk pantauan aktivasi dan tempatnya di
menu Kepala HC (PR #511, merge `8d089411`).

## Ringkas

| | |
| --- | --- |
| Rilis | `hcis-8d089411-20261222` |
| Sebelumnya | `hcis-f41e02e3-20261222` |
| Commit | `8d089411177a4eec3d0131d6eea7aa05c25dfecf` (= `origin/main` saat rilis) |
| Bundle | sha256 `be8255e470e2cd7966e99808fee4db4bea86bf31ed7f200b37555663425c91e1`, 176 migrasi |
| Cutover | **11:17:23 WIB = 04:17 UTC**, 22 Des 2026 (jauh dari jam 19 UTC) |
| Verify selesai | 11:18:29 WIB |
| Migrasi | **1 pending**: `0204_activation_monitor_read.sql` |
| Rollback | tidak diperlukan; tidak ada satu pun check gagal |

## Gate teknis yang dijalankan

1. **Dry-run lebih dulu**, bersih: `preflight OK`, bundle cocok dengan `origin/main`, satu migrasi
   pending yang kompatibel mundur dengan rilis yang sedang berjalan.
2. **Backup database sebelum migrasi**: `pg_dump -Fc sqcore_hcis` ke
   `/srv/hcis/backups/pre-release`, diperiksa dengan `pg_restore --list` dan sha256-nya.
3. **Migrasi diuji pada salinan scratch** hasil restore backup itu, bukan pada database hidup.
4. **Gate kandidat lolos**, lalu cutover.
5. **Verify sesudah cutover — semua PASS**: `api release`, `web release`, `api /health`,
   `api /ready`, `web / no-store`, `current symlink`, `worker alive`, `exactly one worker`,
   `public /api/health`, `public /login`, `public /assets/does-not-exist.js`.
6. Lock rilis dilepas (`release_lock=released`), proses keluar dengan kode 0.

Salinan launcher dan worker sebelum perubahan disimpan sebagai `*.pre-hcis-8d089411-20261222`.

## Bukti dari server, bukan dari repository

```
readlink /srv/hcis/current        -> releases/hcis-8d089411-20261222
cwd proses hcis-web               -> /srv/hcis/releases/hcis-8d089411-20261222/apps/web/dist
running_release                   -> hcis-8d089411-20261222 (setelah ~22 detik)
```

Isi database production (lewat Termux, read-only):

```
schema_migrations (2 teratas)     -> 0204_activation_monitor_read.sql
                                     0203_sq_gate_session_columns.sql
permissions                       -> activation.monitor.read
role_permissions                  -> human_capital_admin, human_capital_lead
```

Tepat dua peran, sesuai migrasi. Tidak ada penugasan akun yang dibuat oleh rilis ini.

## Yang berubah bagi pengguna

- **Kepala Human Capital** kini melihat layar **Pantauan aktivasi** dan lencana "baru aktif",
  tanpa memegang `access.manage`. Tombol pengiriman aktivasi tidak muncul untuknya.
- **Administrator HC** tidak kehilangan apa pun; ia memegang kunci baru dan `access.manage`.
- **Akun break-glass Super Admin** tidak berubah: kuncinya ada di `ADMIN_PERMISSIONS`.
- **Pantauan aktivasi** menjadi butir menu tersendiri di kelompok Sistem.

## Yang belum dibuktikan

Belum ada akun Kepala HC yang benar-benar membuka layar ini setelah rilis. "Sudah dirilis" bukan
"sudah pernah dipakai" (OPS-CLOSE-001). Pembuktian itu menunggu login Kepala HC sendiri.

## Catatan rollback yang khusus untuk rilis ini

Bila **build** kelak dikembalikan ke rilis sebelumnya sementara migrasi 0204 tetap terpasang,
pemberian dan pencabutan peran `human_capital_admin` dan `human_capital_lead` berhenti bekerja
tanpa tanda apa pun — build lama menolak peran yang membawa izin di luar daftar yang dikenalnya.
Jalankan dua `DELETE` pada `-- Down:` migrasi itu segera setelah build dikembalikan.
