# Verifikasi rilis production — `hcis-f41e02e3-20261222`

Spesifikasi jalur rilis: OPS-MI8-REL-001 (`docs/development/mi8vps-hcis-release.md`).
Isi rilis: **UX-NAV-001** lanjutan — lebar sidebar HCIS diselaraskan ke 248 px, lebar yang
ditetapkan syarat 3 `docs/design/sq-core-app-shell.md` di repository `SQ-Hub`
(`docs/design/navigasi-hcis.md`).

## Ringkas

| Hal | Nilai |
| --- | --- |
| Rilis sebelumnya | `hcis-3c49273c-20261222` |
| Rilis baru | `hcis-f41e02e3-20261222` |
| Commit merge | `f41e02e3` (PR #509, squash) |
| Cutover | 22 Des 2026 **09:45:09 WIB = 02:45 UTC** |
| Migration | **nol** (`pending migrations: none` pada preflight, `migrate` no-op) |
| Gate kandidat | **7/7 PASS** |
| Verifikasi | **11/11 PASS** |
| Rollback | tidak dijalankan |
| Kunci rilis | diambil dan **dilepas** (`release_lock=released`) |
| Jam backup (19 UTC) | tidak disentuh |

Bundel: `hcis-f41e02e3-20261222.tar.gz`,
sha256 `9b1fb639d4a52c25f0774bc1be40b34a6aea102bf4f95f45df989cdaa88def95`, 175 migration di dalam
bundel (seluruhnya sudah terpasang). Gate TRIP-002: uang saku dinas tetap mati di perangkat.

## Bukti bahwa perubahannya benar-benar **disajikan**

Dua berkas berpindah, dan keduanya yang diambil dari jalur publik **identik** dengan berkas di
direktori rilis:

| | sha256 (24 karakter pertama) |
| --- | --- |
| `…/hcis-f41e02e3-20261222/apps/web/dist/assets/index-BytPbu57.js` | `1acc30a01361c00632514f77` |
| `https://hcis.sabilulquran.or.id/assets/index-BytPbu57.js` | `1acc30a01361c00632514f77` |
| `…/hcis-f41e02e3-20261222/apps/web/dist/assets/index-DvfzK7s5.css` | `1a31205ee1d4f9f28a541370` |
| `https://hcis.sabilulquran.or.id/assets/index-DvfzK7s5.css` | `1a31205ee1d4f9f28a541370` |

CSS publik itu memuat `--spacing-sidebar:15.5rem` (248 px), dan berkas JS publik memuat
`lg:leading-snug` — nama menu panjang turun ke baris kedua, bukan dipotong.

## Yang diperiksa sendiri sebelum rilis

Diukur di peramban pada 1280 px: lebar sidebar **247,995 px**, nama menu terpotong **5 → 0**,
tanpa gulir mendatar (1265/1265). Juga pada 900 px (rel ikon 56 px) dan 375 px (bilah lima slot),
terang dan gelap.

Uji penjaga dibuktikan merah dulu: `--spacing-sidebar` dikembalikan ke `17rem` →
`app-shell.test.ts > memakai lebar sidebar yang ditetapkan untuk seluruh SQ Suite` gagal dengan
pesan yang menyebut syarat 3; dikembalikan → hijau.
