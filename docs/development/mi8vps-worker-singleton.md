# OPS-MI8-SUP-002 — Satu worker, dijamin oleh kunci atomik

**Status:** ACCEPTED
**Tanggal:** 2026-12-07
**Berkaitan:** OPS-MI8-SUP-001 (worker dihentikan dengan KILL, bukan TERM), OPS-MI8-REL-001
(`mi8vps-hcis-release.md`), catatan rilis `production-release-verification-2026-12-04-3e3dace1.md`
**Lingkup:** `/data/local/mi8vps/sq-core-worker.sh`, `/data/local/mi8vps/start-services.sh`,
`scripts/mi8/release-mi8.sh`. Bukan perubahan aplikasi, bukan perubahan data.

## 1. Gejala

Sesudah rilis `hcis-4889dd05-20261203` (3 Des 2026 20:01 WIB) ada **dua** proses
`sq-core-worker.sh`: pid 23457 yang tercatat di pid file, dan pid 23426 yang tidak tercatat di mana
pun. Keduanya hidup berdampingan lebih dari sepuluh jam. Pembersihan manual pada 4 Des 06:48 WIB
menutup kejadiannya, tetapi tidak menutup penyebabnya — itulah yang dikerjakan dokumen ini.

Worker yatim itu memegang inode `sq-core-worker.sh` yang sudah terhapus, sehingga `service_pid()`
di dalamnya masih mencocokkan jalur rilis **lama**. Selama HCIS sehat tidak terasa, karena
`ensure()` memutuskan lewat probe HTTP, bukan lewat pola jalur. Bila HCIS pernah turun, kedua
worker akan meluncurkan ulang pada saat yang sama, satu di antaranya ke rilis yang sudah ditinggal.

## 2. Penyebab

Penjaga lama di `sq-core-worker.sh` adalah **baca-lalu-tulis**, dua langkah yang tidak atomik:

```sh
if [ -s "$PIDFILE" ]; then
  old=$(cat "$PIDFILE")
  ... && exit 0        # (1) baca
fi
echo $$ >"$PIDFILE"    # (2) tulis
```

Dua penyala worker berlomba melewati celah antara (1) dan (2):

| Penyala | Kapan | Apa yang dilakukannya |
|---|---|---|
| `release-mi8.sh` → `restart_worker` | tiap rilis | `kill -KILL` worker lama, `rm -f` pid file, nyalakan worker baru, `sleep 3` |
| `start-services.sh` (dari `boot-worker.sh`) | **tiap 120 detik**, selamanya | bila pid file tidak menunjuk proses hidup: `rm -f` pid file, nyalakan worker |

Jendelanya adalah 1–4 detik antara KILL dan pid file yang baru. Pada 3 Des, `start-services.sh`
kebetulan berjalan di dalam jendela itu: keduanya lulus langkah (1), keduanya menjalankan langkah
(2), dan yang menulis belakangan memiliki pid file. Yang satu lagi menjadi yatim permanen —
tak terlihat oleh pid file, tak tersentuh oleh `restart_worker` rilis berikutnya.

Peluangnya kira-kira 3/120 ≈ **2,5% per rilis**, dan jendela yang sama terbuka setiap kali worker
mati karena sebab apa pun.

## 3. Perbaikan

### 3.1 Worker menjamin dirinya tunggal (`sq-core-worker.sh`)

Blok `# BEGIN singleton` … `# END singleton`. `mkdir` adalah satu-satunya uji-dan-set atomik yang
dimiliki shell ini: ia gagal bila direktori sudah ada, jadi tepat satu proses dapat membuatnya.

- `acquire_singleton` — `mkdir "$STATE/sq-core-worker.lock"`, lalu tulis pid pemilik di dalamnya.
  Bila kunci sudah ada: pemiliknya hidup dan benar-benar worker → keluar `exit 0`; pemiliknya sudah
  tiada (KILL, crash, reboot, pid terpakai ulang) → **pecahkan kunci dengan `mv`, bukan `rm -rf`**.
  Rename adalah uji-dan-set juga: pemecah kedua gagal karena namanya sudah tidak ada. Dengan
  `rm -rf`, dua pemecah dapat saling menghapus kunci baru dan keduanya merasa memiliki.
- Kunci yang ada tetapi pid-nya belum tertulis adalah pemenang yang sedang menulis; penjaga
  **menunggu**, tidak menerobos.
- `release_singleton` — hanya melepas kunci milik sendiri. Worker yang di-KILL sengaja meninggalkan
  kuncinya; penyala berikutnya melihat pemilik yang mati lalu memecahkannya.
- `stamp_pidfile` — pid file adalah label pada kunci, bukan kuncinya. Dipasang ulang tiap putaran
  loop, sehingga `rm -f` oleh pihak lain tidak membuat worker ini tak terlihat.

### 3.2 Rilis menghentikan setiap worker, bukan hanya yang tercatat (`release-mi8.sh`)

`restart_worker` dulu hanya membaca pid file. Sekarang:

- `worker_pids()` membaca `/proc` langsung (`pgrep -f` tidak ada di perangkat ini) dan mengembalikan
  **setiap** worker hidup, termasuk yatim seperti pid 23426;
- setiap worker dihentikan dengan KILL (OPS-MI8-SUP-001: tetap KILL, tidak pernah TERM);
- kunci dibersihkan hanya setelah dipastikan tidak ada worker hidup yang memilikinya;
- sesudah penyalaan, rilis menuntut **tepat satu** worker dan pid file yang menunjuk worker itu;
  bila tidak, rilis gagal, bukan lanjut diam-diam.
- Fase `verify` mendapat pemeriksaan baru `exactly one worker`.

Pola `sq-core-worker[.]sh` dipakai pada pemindaian `/proc` supaya `grep` tidak mencocokkan
baris perintahnya sendiri.

### 3.3 Runner tidak lagi menghapus pid file (`start-services.sh`)

Lihat `mi8vps-worker-singleton.patch`. Dua perubahan: cari juga **proses** worker yang hidup, bukan
hanya pid file; dan jangan pernah `rm -f` pid file. Berkas ini hanya ada di perangkat — ia mengurus
seluruh SQ Suite, bukan HCIS saja — sehingga patch-nya disimpan di repositori ini sebagai catatan,
mengikuti pola `mi8vps-sq-core-production-backup.patch`.

Perlu dicatat: perbaikan 3.1 saja sudah menutup race. 3.2 dan 3.3 adalah lapis kedua dan ketiga,
yang menghilangkan jendela 15 detik ketika pid file hilang dan membuat kegagalan terlihat.

## 4. Bukti uji

`scripts/mi8/test-worker-singleton.sh` mengambil hanya blok singleton dan menjalankannya di
direktori buang: tidak menyentuh kunci, pid file, log, atau layanan yang sebenarnya. Pelomba di
dalam uji adalah salinan blok yang diberi nama `sq-core-worker.sh`, supaya
`/proc/<pid>/cmdline`-nya benar-benar cocok dengan yang dicari penjaga — racenya nyata, bukan
model.

Dijalankan di perangkat dengan `/system/bin/sh` (mksh) di `/data/local/tmp/sing-test`, dihapus
sesudahnya. `sh -n` lulus dan **19/19 kasus lulus**:

| Kasus | Yang dibuktikan |
|---|---|
| kunci bebas diambil, pid pemilik tercatat | jalur normal |
| kunci milik worker hidup ditolak, pid pemiliknya tidak diubah | tidak ada worker kedua |
| kunci dengan pemilik yang sudah tiada dipecahkan lalu diambil | aman sesudah KILL dan crash |
| kunci dengan pid yang kini milik proses lain dipecahkan | aman sesudah reboot / pid terpakai ulang |
| kunci tanpa pid ditunggu (11 detik), tidak diterobos | pemenang yang sedang menulis tidak dirampok |
| pelepasan hanya oleh pemiliknya | tidak melepas kunci orang lain |
| pid file dipasang ulang sesudah dihapus | tahan terhadap `rm -f` `start-services.sh` |
| **delapan penyalaan serentak → satu worker**, pid file menunjuk worker itu | race aslinya |
| **pemegang di-KILL lalu dua penyala berlomba → satu pengganti**, pemegang kunci = pemenang, kunci bebas saat ia keluar | skenario rilis 3 Des persis |

## 5. Pemasangan di perangkat

Worker dan runner hanya hidup di perangkat; `release-mi8.sh` dipakai operator langsung dari
repositori. Urutannya, dengan backup lebih dulu dan jalur balik yang jelas:

1. `cp -p /data/local/mi8vps/sq-core-worker.sh /data/local/mi8vps/sq-core-worker.sh.pre-ops-mi8-sup-002`
   dan hal yang sama untuk `start-services.sh`.
2. Terapkan blok singleton ke skrip worker **yang sedang berjalan di perangkat**, bukan dengan
   menyalin `scripts/mi8/sq-core-worker.sh` apa adanya. Salinan di repositori adalah kandidat uji
   dan sudah menyimpang dari produksi (lihat §6).
3. `/system/bin/sh -n` pada kedua berkas.
4. Hentikan setiap worker hidup dengan KILL, bersihkan kunci, nyalakan satu worker, lalu buktikan:
   tepat satu proses worker, pid file menunjuk proses itu, kunci dimiliki pid itu, dan HCIS tetap
   `200` di `:3301/health`, `:3201/`, serta `/api/health` publik.
5. Balik arah bila gagal: kembalikan kedua berkas `.pre-ops-mi8-sup-002`, KILL worker, nyalakan
   ulang.

Perubahan ini tidak menyentuh database dan tidak memerlukan migrasi, sehingga tidak ada backup
database yang wajib; tetapi tetap tidak dijalankan pada jam 19 UTC (jam backup).

## 6. Temuan sampingan: salinan repositori sudah menyimpang dari produksi

`scripts/mi8/sq-core-worker.sh` diimpor dulu sebagai salinan verbatim produksi, lalu dipakai sebagai
kandidat untuk OPS-MI8-KC-001 bagian B. Hari ini keduanya berbeda di dua arah:

- **Produksi lebih maju** pada inventaris layanan: `karir`, `karir-web`, `spmb`, `spmb-web`,
  `keluarga`, `keluarga-web`, `kirim-wa`, pemeriksaan D-DRIFT-1, dan jalur rilis Keycloak/Hub/Aset
  yang sekarang — tidak satu pun ada di salinan repositori.
- **Repositori lebih maju** pada `ensure`: blok `# BEGIN ensure` dengan `fail_limit`/`start_grace`
  (OPS-MI8-KC-001 bagian B, 14/14 lulus) **tidak ada di produksi**. Produksi masih memakai aturan
  `next_start` yang lama, yang dulu menghentikan Keycloak sesudah lonjakan jam dinding.

Akibatnya: menyalin berkas repositori ke perangkat akan **menghapus pengawasan empat aplikasi**.
Karena itu §5 langkah 2 menuntut penerapan per blok. Dua pekerjaan lanjutan yang belum dikerjakan
dan belum dijadwalkan:

1. impor ulang skrip produksi ke repositori supaya kandidatnya jujur, dengan blok-blok tetap
   ditandai agar `test-worker-ensure.sh` dan `test-worker-singleton.sh` tetap jalan;
2. putuskan apakah OPS-MI8-KC-001 bagian B jadi diterapkan ke produksi atau ditutup sebagai batal.
