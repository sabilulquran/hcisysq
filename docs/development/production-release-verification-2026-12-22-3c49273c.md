# Verifikasi rilis production — `hcis-3c49273c-20261222`

Spesifikasi jalur rilis: OPS-MI8-REL-001 (`docs/development/mi8vps-hcis-release.md`).
Isi rilis: **UX-NAV-001** — penjagaan sidebar dan bilah navigasi bawah, serta pengisian slot bilah
bawah administrasi untuk akun berizin sempit (`docs/design/navigasi-hcis.md`).

## Ringkas

| Hal | Nilai |
| --- | --- |
| Rilis sebelumnya | `hcis-edbde132-20261221` |
| Rilis baru | `hcis-3c49273c-20261222` |
| Commit merge | `3c49273c` (PR #507, squash) |
| Cutover | 22 Des 2026 **09:08:01 WIB = 02:08 UTC** |
| Migration | **nol** (`pending migrations: none` pada preflight, `migrate` no-op) |
| Gate kandidat | **7/7 PASS** |
| Verifikasi | **11/11 PASS** |
| Rollback | tidak dijalankan |
| Kunci rilis | diambil dan **dilepas** (`release_lock=released`) |
| Jam backup (19 UTC) | tidak disentuh |

Bundel: `hcis-3c49273c-20261222.tar.gz`,
sha256 `1e2c04769f2b4eef774706c62c22902d660b043e199f1ba2ab5d8eb352880980`, 175 migration di dalam
bundel (seluruhnya sudah terpasang). Gate TRIP-002: uang saku dinas tetap mati di perangkat dan
tidak ada uang muka yang tertinggal.

## Bukti bahwa perubahannya benar-benar **disajikan**

Entry asset berpindah ke `/assets/index-yqeNzRcp.js`, dan berkas yang diambil dari jalur publik
**identik** dengan berkas di direktori rilis:

| | sha256 (24 karakter pertama) |
| --- | --- |
| `/srv/hcis/releases/hcis-3c49273c-20261222/apps/web/dist/assets/index-yqeNzRcp.js` | `6b145301c62e0be964d181f5` |
| `https://hcis.sabilulquran.or.id/assets/index-yqeNzRcp.js` (2.546.507 byte, HTTP 200) | `6b145301c62e0be964d181f5` |

Tanda navigasi ada di dalam berkas publik itu: "Navigasi mobile administrator" (1), "Navigasi
mobile pegawai" (1), "Navigasi Administrator HCIS" (1), `safe-area-inset-bottom` (2), "Lainnya"
(9), dan label pengisi slot bilah administrasi ("Kasbon", "Kesiapan"). `GET /login` menjawab 200,
`GET /api/health` menjawab `{"status":"ok"}`.

## Urutan yang dijalankan

`release-mi8.sh all` dry-run lebih dulu (bersih, tanpa perubahan production), lalu
`--apply --confirm RELEASE_3c49273c`:

preflight → upload → backup → migrate-dryrun (no-op) → migrate (no-op) → candidate → cutover →
verify.

Gate kandidat `hcis-3c49273c-20261222` pada :3391/:3291 — PASS api `/health`, api `/ready`,
web `/` status, web `/` no-store, web `/login`, entry asset immutable, missing asset 404.

Cutover: `sq-core-launch.sh` 4 baris dan `sq-core-worker.sh` 2 baris berpindah ke rilis baru,
`current -> releases/hcis-3c49273c-20261222`, worker lama (pid 29588) berhenti dan yang baru
(pid 9760) hidup, `hcis` dan `hcis-web` dimulai ulang. Rilis baru terbaca sehat setelah ~112 detik.

Verifikasi 11/11: release API, release web, api `/health`, api `/ready`, web `/` no-store, symlink
`current`, worker hidup, tepat satu worker, serta `/api/health`, `/login`, dan 404 aset dari jalur
publik.

## Yang diperiksa sendiri sebelum rilis

Di 375 px dan lebar laptop, terang dan gelap: bilah bawah lima slot di ruang administrasi dan ruang
pegawai, lembar "Lainnya" memuat sisanya, sidebar ikon di `md` dan berlabel di `lg`. Tanpa gulir
mendatar (376/376). Isi terakhir `/app/attendance` berakhir di 684 px sementara bilah mulai 731 px,
jadi tidak ada yang tertutup. Akun berizin sempit (dokumen, surat, slip gaji) mendapat empat tab
berisi — sebelum perubahan ini hanya "Ringkasan" dan "Lainnya".
